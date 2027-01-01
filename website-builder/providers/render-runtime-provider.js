const path = require("node:path");
const {
    CustomerProjectSecurityService
} = require("../services/customer/project-security-service");

const DEFAULT_HEALTH_TIMEOUT_MS = 10000;

function unwrapService(response) {
    return response?.service || response?.data?.service || response?.data || response;
}

function getServiceUrl(service) {
    const value =
        service?.serviceDetails?.url ||
        service?.url ||
        service?.service?.url;

    if (typeof value !== "string") return null;

    try {
        const url = new URL(value);
        return url.protocol === "https:" ? url.toString() : null;
    } catch {
        return null;
    }
}

function getLatestDeploy(response) {
    if (Array.isArray(response)) {
        const first = response[0];
        return first?.deploy || first || null;
    }

    if (Array.isArray(response?.items)) {
        const first = response.items[0];
        return first?.deploy || first || null;
    }

    if (Array.isArray(response?.data)) {
        const first = response.data[0];
        return first?.deploy || first || null;
    }

    return null;
}

function normalizeDeployStatus(deploy) {
    return String(
        deploy?.status ||
        deploy?.deployStatus ||
        ""
    ).toLowerCase();
}

function isFailedDeploy(status) {
    return [
        "build_failed",
        "deploy_failed",
        "update_failed",
        "pre_deploy_failed",
        "failed"
    ].includes(status);
}

function isLiveDeploy(status) {
    return [
        "live",
        "deployed"
    ].includes(status);
}

function isPendingDeploy(status) {
    return [
        "created",
        "queued",
        "pre_deploy_in_progress",
        "build_in_progress",
        "update_in_progress",
        "deploy_in_progress"
    ].includes(status);
}

function isSuspended(service) {
    return Boolean(
        service?.suspendedAt ||
        service?.suspended === true ||
        String(service?.suspended || "").toLowerCase() === "suspended" ||
        String(service?.serviceDetails?.suspended || "").toLowerCase() === "suspended"
    );
}

class RenderRuntimeProvider {
    constructor({
        renderClient,
        db,
        githubSyncService,
        securityService,
        customerApiBaseUrl = process.env.AICA_CUSTOMER_API_BASE_URL,
        renderOwnerId = process.env.RENDER_OWNER_ID,
        fetchImpl = globalThis.fetch,
        healthCheckTimeoutMs = DEFAULT_HEALTH_TIMEOUT_MS
    } = {}) {
        if (!renderClient || typeof renderClient.createService !== "function") {
            throw new TypeError("A valid Render API client is required.");
        }

        if (
            typeof renderClient.getService !== "function" ||
            typeof renderClient.triggerDeploy !== "function" ||
            typeof renderClient.suspendService !== "function" ||
            typeof renderClient.request !== "function"
        ) {
            throw new TypeError("Render API client is missing required methods.");
        }

        if (!db || typeof db.collection !== "function") {
            throw new TypeError("A valid Firestore database is required.");
        }

        if (
            !githubSyncService ||
            typeof githubSyncService.syncProject !== "function"
        ) {
            throw new TypeError("A valid GitHub sync service is required.");
        }

        if (typeof fetchImpl !== "function") {
            throw new TypeError("A valid fetch implementation is required.");
        }

        if (
            !Number.isInteger(healthCheckTimeoutMs) ||
            healthCheckTimeoutMs < 1000 ||
            healthCheckTimeoutMs > 60000
        ) {
            throw new TypeError("Invalid health-check timeout.");
        }

        this.renderClient = renderClient;
        this.db = db;
        this.githubSyncService = githubSyncService;
        this.securityService = securityService ||
            new CustomerProjectSecurityService({ db });

        if (
            typeof this.securityService.provisionProjectKey !== "function" ||
            typeof this.securityService.rotateProjectKey !== "function"
        ) {
            throw new TypeError("A valid customer project security service is required.");
        }

        if (
            customerApiBaseUrl !== undefined &&
            customerApiBaseUrl !== null
        ) {
            let parsedApiUrl;

            try {
                parsedApiUrl = new URL(customerApiBaseUrl);
            } catch {
                throw new TypeError("Invalid customer API base URL.");
            }

            if (
                parsedApiUrl.protocol !== "https:" ||
                parsedApiUrl.username ||
                parsedApiUrl.password ||
                parsedApiUrl.search ||
                parsedApiUrl.hash
            ) {
                throw new TypeError("Customer API base URL must be a valid HTTPS URL.");
            }

            this.customerApiBaseUrl = parsedApiUrl.origin;
        } else {
            this.customerApiBaseUrl = null;
        }
        this.renderOwnerId = renderOwnerId;
        this.fetchImpl = fetchImpl;
        this.healthCheckTimeoutMs = healthCheckTimeoutMs;
    }

    async getOwnedProject(projectId, ownerUid) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId)
        ) {
            throw new Error("Invalid project ID.");
        }

        if (typeof ownerUid !== "string" || !ownerUid.trim()) {
            throw new Error("A valid project owner is required.");
        }

        const snapshot = await this.db
            .collection("websiteBuilderProjects")
            .doc(projectId)
            .get();

        if (!snapshot.exists) {
            throw new Error("Project not found.");
        }

        const project = snapshot.data() || {};

        if (project.ownerUid !== ownerUid) {
            throw new Error("Project access denied.");
        }

        const mapping = project.github;

        if (
            !mapping ||
            mapping.status !== "ready" ||
            typeof mapping.owner !== "string" ||
            typeof mapping.repository !== "string" ||
            typeof mapping.repositoryId !== "number" ||
            !Number.isSafeInteger(mapping.repositoryId) ||
            mapping.repositoryId <= 0
        ) {
            throw new Error(
                "A verified, ready GitHub repository is required before deployment."
            );
        }

        return { project, mapping };
    }

    async getRuntimeRecord(projectId, ownerUid) {
        const snapshot = await this.db
            .collection("websiteBuilderRuntimes")
            .doc(projectId)
            .get();

        if (!snapshot.exists) {
            throw new Error("Project runtime record not found.");
        }

        const runtime = snapshot.data() || {};

        if (
            runtime.projectId !== projectId ||
            runtime.ownerUid !== ownerUid
        ) {
            throw new Error("Runtime access denied.");
        }

        return runtime;
    }

    async saveServiceId(projectId, ownerUid, serviceId, serviceType = "static_site") {
        const ref = this.db
            .collection("websiteBuilderRuntimes")
            .doc(projectId);

        await this.db.runTransaction(async transaction => {
            const snapshot = await transaction.get(ref);

            if (!snapshot.exists) {
                throw new Error("Runtime record not found.");
            }

            const current = snapshot.data() || {};

            if (
                current.projectId !== projectId ||
                current.ownerUid !== ownerUid
            ) {
                throw new Error("Runtime access denied.");
            }

            if (current.serviceId && current.serviceId !== serviceId) {
                throw new Error("A different Render service is already assigned.");
            }

            if (!["static_site", "web_service"].includes(serviceType)) {
                throw new Error("Unsupported Render service type.");
            }

            if (current.serviceType && current.serviceType !== serviceType) {
                throw new Error("A different Render service type is already assigned.");
            }

            transaction.update(ref, {
                serviceId,
                serviceType,
                updatedAt: new Date().toISOString()
            });
        });
    }

    async markSiteKeyConfigured(projectId, ownerUid) {
        const ref = this.db.collection("websiteBuilderRuntimes")
            .doc(projectId);

        await this.db.runTransaction(async transaction => {
            const snapshot = await transaction.get(ref);

            if (!snapshot.exists) {
                throw new Error("Runtime record not found.");
            }

            const runtime = snapshot.data() || {};

            if (runtime.ownerUid !== ownerUid) {
                throw new Error("Project access denied.");
            }

            if (runtime.serviceType !== "web_service" || !runtime.serviceId) {
                throw new Error("A full-stack Render service is required.");
            }

            transaction.update(ref, {
                siteKeyConfigured: true,
                updatedAt: new Date().toISOString()
            });
        });
    }

    async configureCustomerSiteCredentials({
        projectId,
        ownerUid,
        serviceId,
        runtime
    } = {}) {
        if (
            typeof serviceId !== "string" ||
            !serviceId.trim()
        ) {
            throw new Error("A valid Render service ID is required.");
        }

        const currentRuntime = await this.getRuntimeRecord(
            projectId,
            ownerUid
        );

        if (
            currentRuntime.serviceType !== "web_service" ||
            currentRuntime.serviceId !== serviceId
        ) {
            throw new Error(
                "Render service does not match the project's assigned runtime."
            );
        }

        if (currentRuntime.siteKeyConfigured === true) {
            return { configured: true };
        }

        if (
            typeof this.renderClient.setEnvironmentVariable !== "function"
        ) {
            throw new Error("Render environment variable updates are unavailable.");
        }

        let credentials;

        try {
            credentials = await this.securityService.rotateProjectKey({
                projectId,
                ownerUid
            });
        } catch (error) {
            if (error?.message !== "No project key exists to rotate.") {
                throw error;
            }

            credentials = await this.securityService.provisionProjectKey({
                projectId,
                ownerUid
            });
        }

        await this.renderClient.setEnvironmentVariable(
            serviceId,
            "AICA_PROJECT_ID",
            projectId
        );

        await this.renderClient.setEnvironmentVariable(
            serviceId,
            "AICA_CUSTOMER_API_BASE_URL",
            this.customerApiBaseUrl
        );

        await this.renderClient.setEnvironmentVariable(
            serviceId,
            "AICA_SITE_API_KEY",
            credentials.apiKey
        );

        await this.markSiteKeyConfigured(projectId, ownerUid);

        return {
            configured: true,
            keyVersion: credentials.keyVersion
        };
    }

    async collectAndSync(projectId, ownerUid, mapping, runtimeType = "static_site") {
        const collected = await this.githubSyncService.collectProjectFiles(
            projectId,
            ownerUid
        );

        if (!["static_site", "web_service"].includes(runtimeType)) {
            throw new Error("Unsupported Render runtime type.");
        }

        const validator = runtimeType === "web_service"
            ? this.validateFullStackProject.bind(this)
            : this.validateStaticProject.bind(this);

        const serviceName = validator(
            collected.projectName,
            collected.files
        );

        const synced = await this.githubSyncService.syncCollectedProject({
            projectId,
            ownerUid,
            repositoryOwner: mapping.owner,
            repositoryName: mapping.repository,
            branch: mapping.defaultBranch || "main",
            collected
        });

        return {
            ...synced,
            serviceName
        };
    }

    validateStaticProject(projectName, files) {
        if (!Array.isArray(files) || files.length === 0) {
            throw new Error("No saved website files are available.");
        }

        if (!files.some(file => file.path === "index.html")) {
            throw new Error("A root index.html file is required.");
        }

        const packageFile = files.find(file => file.path === "package.json");

        if (packageFile) {
            let packageData;

            try {
                packageData = JSON.parse(packageFile.content);
            } catch {
                throw new Error("Project package.json contains invalid JSON.");
            }

            const scripts = packageData.scripts || {};

            if (scripts.start || scripts.build) {
                throw new Error(
                    "This project requires build/runtime configuration. " +
                    "Automatic static deployment is not supported for it yet."
                );
            }

            const dependencies = {
                ...(packageData.dependencies || {}),
                ...(packageData.devDependencies || {})
            };

            if (
                dependencies.express ||
                dependencies.fastify ||
                dependencies.nest ||
                dependencies.next ||
                dependencies.nuxt ||
                dependencies.koa
            ) {
                throw new Error(
                    "A backend or framework runtime was detected. " +
                    "Configure its actual build and start commands before deployment."
                );
            }
        }

        const backendPatterns = [
            /^server\.(js|cjs|mjs)$/i,
            /^app\.(js|cjs|mjs)$/i,
            /^api\//i,
            /^backend\//i,
            /^functions\//i
        ];

        const backendFile = files.find(file =>
            backendPatterns.some(pattern => pattern.test(file.path))
        );

        if (backendFile) {
            throw new Error(
                `Backend file detected (${backendFile.path}). ` +
                "A web-service start command and backend configuration are required."
            );
        }

        const safeName = String(projectName || "website")
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 35) || "website";

        return safeName;
    }

    validateFullStackProject(projectName, files) {
        if (!Array.isArray(files) || files.length === 0) {
            throw new Error("No saved website files are available.");
        }

        const packageFile = files.find(file => file.path === "package.json");

        if (!packageFile || typeof packageFile.content !== "string") {
            throw new Error("Full-stack projects require a root package.json.");
        }

        let packageData;

        try {
            packageData = JSON.parse(packageFile.content);
        } catch {
            throw new Error("Project package.json contains invalid JSON.");
        }

        const dependencies = {
            ...(packageData.dependencies || {}),
            ...(packageData.devDependencies || {})
        };

        if (!dependencies.express) {
            throw new Error("Full-stack projects require the Express dependency.");
        }

        const startScript = packageData.scripts?.start;

        if (typeof startScript !== "string" || !startScript.trim()) {
            throw new Error("Full-stack projects require a start script.");
        }

        const match = startScript.trim().match(
            /^node\s+\.?\/?(server|app|index)\.(js|cjs|mjs)$/
        );

        if (!match) {
            throw new Error(
                "Unsupported start script. Use node server.js, node app.js, or node index.js."
            );
        }

        const entryFile = `${match[1]}.${match[2]}`;

        if (!files.some(file => file.path === entryFile)) {
            throw new Error(`The configured server entry file (${entryFile}) is missing.`);
        }

        const safeName = String(projectName || "website")
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 35) || "website";

        return safeName;
    }
    async provision({
        projectId,
        ownerUid,
        idempotencyKey,
        runtimeType = "static_site"
    } = {}) {
        if (!["static_site", "web_service"].includes(runtimeType)) {
            throw new Error("Unsupported Render runtime type.");
        }

        if (
            runtimeType === "web_service" &&
            !this.customerApiBaseUrl
        ) {
            throw new Error("AICA_CUSTOMER_API_BASE_URL is required for full-stack provisioning.");
        }
        if (!this.renderOwnerId) {
            throw new Error("RENDER_OWNER_ID is not configured.");
        }

        const { project, mapping } = await this.getOwnedProject(
            projectId,
            ownerUid
        );

        const runtime = await this.getRuntimeRecord(projectId, ownerUid);

        if (runtime.serviceId) {
            const existing = unwrapService(
                await this.renderClient.getService(runtime.serviceId)
            );

            if (!existing?.id || existing.id !== runtime.serviceId) {
                throw new Error("Existing Render service could not be verified.");
            }

            const savedType = runtime.serviceType || "static_site";

            if (savedType !== runtimeType) {
                throw new Error("The project already has a different Render runtime type assigned.");
            }

            if (runtimeType === "web_service") {
                await this.configureCustomerSiteCredentials({
                    projectId,
                    ownerUid,
                    serviceId: runtime.serviceId,
                    runtime
                });
            }

            return {
                status: "provisioning",
                serviceId: runtime.serviceId,
                serviceType: savedType
            };
        }

        const synced = await this.collectAndSync(
            projectId,
            ownerUid,
            mapping,
            runtimeType
        );

        const serviceName = synced.serviceName;

        const repoUrl =
            `https://github.com/${mapping.owner}/${mapping.repository}`;

        const serviceConfiguration = runtimeType === "web_service"
            ? {
                type: "web_service",
                name: `aica-${serviceName}-${projectId.replace(/-/g, "").slice(0, 6)}`,
                ownerId: this.renderOwnerId,
                repo: repoUrl,
                branch: mapping.defaultBranch || "main",
                autoDeploy: "no",
                runtime: "node",
                buildCommand: "npm install",
                startCommand: "npm start"
            }
            : {
                type: "static_site",
                name: `aica-${serviceName}-${projectId.replace(/-/g, "").slice(0, 6)}`,
                ownerId: this.renderOwnerId,
                repo: repoUrl,
                branch: mapping.defaultBranch || "main",
                autoDeploy: "no",
                buildCommand: "",
                publishPath: "."
            };

        const createdResponse = await this.renderClient.createService(
            serviceConfiguration
        );

        const created = unwrapService(createdResponse);
        const serviceId = created?.id;

        if (
            typeof serviceId !== "string" ||
            !/^[a-zA-Z0-9_-]+$/.test(serviceId)
        ) {
            throw new Error(
                "Render did not return a valid service ID. Provisioning cannot be confirmed."
            );
        }

        await this.saveServiceId(projectId, ownerUid, serviceId, runtimeType);

        if (runtimeType === "web_service") {
            await this.configureCustomerSiteCredentials({
                projectId,
                ownerUid,
                serviceId,
                runtime
            });
        }

        return {
            status: "provisioning",
            serviceId,
            serviceType: runtimeType,
            operationId: idempotencyKey || null
        };
    }

    async deploy({ projectId, ownerUid } = {}) {
        const { mapping } = await this.getOwnedProject(projectId, ownerUid);
        const runtime = await this.getRuntimeRecord(projectId, ownerUid);

        if (!runtime.serviceId) {
            throw new Error("Provision the Render service before deployment.");
        }

        const runtimeType = runtime.serviceType || "static_site";

        if (!["static_site", "web_service"].includes(runtimeType)) {
            throw new Error("Unsupported Render runtime type.");
        }

        if (
            runtimeType === "web_service" &&
            runtime.siteKeyConfigured !== true
        ) {
            throw new Error(
                "Configure customer website credentials before deployment."
            );
        }

        await this.collectAndSync(
            projectId,
            ownerUid,
            mapping,
            runtimeType
        );

        await this.renderClient.triggerDeploy(runtime.serviceId, {});

        return {
            status: "deploying",
            serviceId: runtime.serviceId
        };
    }

    async getStatus({ projectId, ownerUid } = {}) {
        await this.getOwnedProject(projectId, ownerUid);

        const runtime = await this.getRuntimeRecord(projectId, ownerUid);

        if (!runtime.serviceId) {
            return { status: "provisioning" };
        }

        const service = unwrapService(
            await this.renderClient.getService(runtime.serviceId)
        );

        if (!service || service.id !== runtime.serviceId) {
            throw new Error("Render service could not be verified.");
        }

        if (isSuspended(service)) {
            return { status: "stopped" };
        }

        const deployResponse = await this.renderClient.request(
            "GET",
            `/services/${encodeURIComponent(runtime.serviceId)}/deploys`,
            { query: { limit: 1 } }
        );

        const deploy = getLatestDeploy(deployResponse);
        const deployStatus = normalizeDeployStatus(deploy);

        if (isFailedDeploy(deployStatus)) {
            return {
                status: "failed",
                error: String(
                    deploy?.status || "Render deployment failed."
                ).slice(0, 300)
            };
        }

        if (!isLiveDeploy(deployStatus)) {
            if (isPendingDeploy(deployStatus) || !deployStatus) {
                return { status: "deploying" };
            }

            return { status: "deploying" };
        }

        const deploymentUrl = getServiceUrl(service);

        if (!deploymentUrl) {
            return { status: "deploying" };
        }

        const controller = new AbortController();
        const timeout = setTimeout(
            () => controller.abort(),
            this.healthCheckTimeoutMs
        );

        try {
            const response = await this.fetchImpl(deploymentUrl, {
                method: "GET",
                redirect: "manual",
                signal: controller.signal
            });

            if (
                response.status < 200 ||
                response.status >= 400
            ) {
                return { status: "deploying" };
            }
        } catch {
            return { status: "deploying" };
        } finally {
            clearTimeout(timeout);
        }

        return {
            status: "running",
            serviceId: runtime.serviceId,
            deploymentUrl,
            healthCheck: true
        };
    }

    async stop({ projectId, ownerUid } = {}) {
        await this.getOwnedProject(projectId, ownerUid);

        const runtime = await this.getRuntimeRecord(projectId, ownerUid);

        if (!runtime.serviceId) {
            throw new Error("No Render service is assigned to this project.");
        }

        await this.renderClient.suspendService(runtime.serviceId);

        const service = unwrapService(
            await this.renderClient.getService(runtime.serviceId)
        );

        if (!service || service.id !== runtime.serviceId || !isSuspended(service)) {
            throw new Error(
                "Render accepted the suspend request but has not confirmed the stopped state."
            );
        }

        return { status: "stopped" };
    }
}

module.exports = {
    RenderRuntimeProvider,
    DEFAULT_HEALTH_TIMEOUT_MS
};

