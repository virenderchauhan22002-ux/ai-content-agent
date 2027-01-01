const {
    RuntimeProvider,
    validateRuntimeProviderResult
} = require("./runtime-provider");

class MockRuntimeProvider extends RuntimeProvider {
    constructor() {
        super();
        this.runtimes = new Map();
    }

    async provision({ projectId } = {}) {
        if (!projectId || typeof projectId !== "string") {
            throw new TypeError("A valid projectId is required.");
        }

        const existing = this.runtimes.get(projectId);

        if (existing && existing.status !== "stopped" && existing.status !== "failed") {
            return { ...existing };
        }

        const runtime = {
            status: "provisioning",
            serviceId: null,
            deploymentUrl: null,
            healthCheck: false
        };

        this.runtimes.set(projectId, runtime);
        return validateRuntimeProviderResult({ ...runtime });
    }

    async deploy({ projectId } = {}) {
        const runtime = this.runtimes.get(projectId);

        if (!runtime || runtime.status !== "provisioning") {
            throw new Error("Runtime must be provisioned before deployment.");
        }

        runtime.status = "deploying";
        return validateRuntimeProviderResult({ ...runtime });
    }

    async getStatus({ projectId } = {}) {
        const runtime = this.runtimes.get(projectId);

        if (!runtime) {
            throw new Error("Runtime not found.");
        }

        return validateRuntimeProviderResult({ ...runtime });
    }

    async stop({ projectId } = {}) {
        const runtime = this.runtimes.get(projectId);

        if (!runtime) {
            throw new Error("Runtime not found.");
        }

        runtime.status = "stopped";
        runtime.serviceId = null;
        runtime.deploymentUrl = null;
        runtime.healthCheck = false;

        return validateRuntimeProviderResult({ ...runtime });
    }
}

module.exports = { MockRuntimeProvider };
