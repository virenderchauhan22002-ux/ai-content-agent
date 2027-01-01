const path = require("node:path");

const MAX_TEXT_FILES = 20;
const MAX_TEXT_FILE_CHARS = 90000;
const MAX_TOTAL_TEXT_CHARS = 600000;

const MAX_ASSETS = 20;
const MAX_ASSET_BYTES = 350 * 1024;
const MAX_TOTAL_ASSET_BYTES = 2 * 1024 * 1024;

const MIME_BY_EXTENSION = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2"
};

class FirestoreGitHubSyncService {
    constructor({ db, repositoryService } = {}) {
        if (!db || typeof db.collection !== "function") {
            throw new TypeError("A valid Firestore database is required.");
        }

        if (!repositoryService || typeof repositoryService.commitFiles !== "function") {
            throw new TypeError("A valid GitHub repository service is required.");
        }

        this.db = db;
        this.repositoryService = repositoryService;
    }

    async collectProjectFiles(projectId, ownerUid) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId)
        ) {
            throw new Error("Invalid project ID.");
        }

        if (typeof ownerUid !== "string" || !ownerUid.trim()) {
            throw new Error("A valid project owner is required.");
        }

        const projectRef = this.db.collection("websiteBuilderProjects").doc(projectId);
        const projectSnapshot = await projectRef.get();

        if (!projectSnapshot.exists) {
            throw new Error("Project not found.");
        }

        const project = projectSnapshot.data() || {};

        if (project.ownerUid !== ownerUid) {
            throw new Error("Project access denied.");
        }

        const [fileSnapshot, assetSnapshot] = await Promise.all([
            projectRef.collection("files").get(),
            projectRef.collection("assets").get()
        ]);

        if (fileSnapshot.size > MAX_TEXT_FILES) {
            throw new Error("Project exceeds the maximum of 20 text files.");
        }

        const files = [];
        const seenPaths = new Set();
        let totalTextChars = 0;
        let totalAssetBytes = 0;

        for (const doc of fileSnapshot.docs) {
            const data = doc.data() || {};
            const filePath = data.path;
            const content = data.content;

            if (
                typeof filePath !== "string" ||
                !filePath ||
                filePath.length > 240 ||
                filePath.startsWith("/") ||
                filePath.includes("\\") ||
                filePath.includes("\0") ||
                /^[a-zA-Z]:/.test(filePath)
            ) {
                throw new Error("Saved project contains an unsafe file path.");
            }

            const segments = filePath.split("/");

            if (segments.some(segment =>
                !segment ||
                segment === "." ||
                segment === ".." ||
                segment.startsWith(".") ||
                segment.length > 100
            )) {
                throw new Error(`Unsafe saved file path: ${filePath}`);
            }

            if (
                /(^|\/)(node_modules|\.git|\.env)(\/|$)/i.test(filePath)
            ) {
                throw new Error(`Unsupported saved file path: ${filePath}`);
            }

            if (isSensitiveProjectFile(filePath, content)) {
                throw new Error(`Sensitive file blocked from GitHub sync: ${filePath}`);
            }

            if (
                typeof content !== "string" ||
                !content.trim() ||
                content.length > MAX_TEXT_FILE_CHARS
            ) {
                throw new Error(`Invalid or oversized saved text file: ${filePath}`);
            }

            totalTextChars += content.length;

            if (totalTextChars > MAX_TOTAL_TEXT_CHARS) {
                throw new Error("Project text files exceed the 600000 character limit.");
            }

            const normalizedPath = filePath.toLowerCase();

            if (seenPaths.has(normalizedPath)) {
                throw new Error(`Duplicate saved file path: ${filePath}`);
            }

            seenPaths.add(normalizedPath);
            files.push({ path: filePath, content });
        }

        if (!seenPaths.has("index.html")) {
            throw new Error("Project is missing its root index.html file.");
        }

        if (assetSnapshot.size > MAX_ASSETS) {
            throw new Error("Project exceeds the maximum of 20 assets.");
        }

        for (const doc of assetSnapshot.docs) {
            const data = doc.data() || {};
            const name = data.name;

            if (
                typeof name !== "string" ||
                !name ||
                name.length > 180 ||
                name !== path.posix.basename(name) ||
                name === "." ||
                name === ".." ||
                name.includes("\\") ||
                name.includes("\0")
            ) {
                throw new Error("Saved project contains an unsafe asset name.");
            }

            const assetPath = `assets/${name}`;
            const normalizedPath = assetPath.toLowerCase();
            const extension = path.extname(name).toLowerCase();
            const expectedMime = MIME_BY_EXTENSION[extension];

            if (!expectedMime || data.mimeType !== expectedMime) {
                throw new Error(`Unsupported or invalid asset type: ${name}`);
            }

            if (seenPaths.has(normalizedPath)) {
                throw new Error(`Duplicate project file path: ${assetPath}`);
            }

            const encoded = data.contentBase64;

            if (
                typeof encoded !== "string" ||
                !encoded ||
                !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)
            ) {
                throw new Error(`Invalid Base64 asset content: ${name}`);
            }

            const buffer = Buffer.from(encoded, "base64");
            const declaredSize = Number(data.size);

            if (
                !buffer.length ||
                buffer.length !== declaredSize ||
                buffer.length > MAX_ASSET_BYTES ||
                buffer.toString("base64") !== encoded
            ) {
                throw new Error(`Asset integrity validation failed: ${name}`);
            }

            if (isSensitiveProjectFile(assetPath, buffer)) {
                throw new Error(`Sensitive asset blocked from GitHub sync: ${assetPath}`);
            }

            totalAssetBytes += buffer.length;

            if (totalAssetBytes > MAX_TOTAL_ASSET_BYTES) {
                throw new Error("Project assets exceed the 2 MB total limit.");
            }

            seenPaths.add(normalizedPath);
            files.push({
                path: assetPath,
                content: buffer
            });
        }

        return {
            projectId,
            ownerUid,
            projectName: String(project.name || "Website project"),
            files
        };
    }

    async syncCollectedProject({
        projectId,
        ownerUid,
        repositoryOwner,
        repositoryName,
        branch = "main",
        collected
    } = {}) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId) ||
            typeof ownerUid !== "string" ||
            !ownerUid.trim() ||
            !collected ||
            collected.projectId !== projectId ||
            collected.ownerUid !== ownerUid ||
            !Array.isArray(collected.files)
        ) {
            throw new Error("Invalid collected project files.");
        }

        if (collected.files.length > MAX_TEXT_FILES + MAX_ASSETS) {
            throw new Error("Project exceeds the maximum number of files and assets.");
        }

        const seenCommitPaths = new Set();
        let totalCommitTextChars = 0;
        let totalCommitAssetBytes = 0;
        let textFileCount = 0;
        let assetCount = 0;
        let hasRootIndex = false;

        for (const file of collected.files) {
            if (!file || typeof file !== "object" || Array.isArray(file)) {
                throw new Error("Invalid file supplied for GitHub sync.");
            }

            const filePath = file.path;
            const fileContent = file.content;

            if (
                typeof filePath !== "string" ||
                !filePath ||
                filePath.length > 240 ||
                filePath.startsWith("/") ||
                filePath.includes("\\") ||
                filePath.includes("\0") ||
                /^[a-zA-Z]:/.test(filePath)
            ) {
                throw new Error("Unsafe file path supplied for GitHub sync.");
            }

            const segments = filePath.split("/");
            if (segments.some(segment =>
                !segment ||
                segment === "." ||
                segment === ".." ||
                segment.startsWith(".") ||
                segment.length > 100
            )) {
                throw new Error(`Unsafe file path: ${filePath}`);
            }

            if (/(^|\/)(node_modules|\.git|\.env)(\/|$)/i.test(filePath)) {
                throw new Error(`Unsupported file path: ${filePath}`);
            }

            if (isSensitiveProjectFile(filePath, fileContent)) {
                throw new Error(`Sensitive file blocked from GitHub sync: ${filePath}`);
            }

            const normalizedPath = filePath.toLowerCase();
            if (seenCommitPaths.has(normalizedPath)) {
                throw new Error(`Duplicate file path: ${filePath}`);
            }
            seenCommitPaths.add(normalizedPath);

            if (filePath === "index.html") {
                hasRootIndex = true;
            }

            if (Buffer.isBuffer(fileContent)) {
                assetCount++;
                if (
                    !filePath.startsWith("assets/") ||
                    !MIME_BY_EXTENSION[path.extname(filePath).toLowerCase()] ||
                    fileContent.length === 0 ||
                    fileContent.length > MAX_ASSET_BYTES
                ) {
                    throw new Error(`Invalid or oversized project asset: ${filePath}`);
                }

                totalCommitAssetBytes += fileContent.length;
                if (totalCommitAssetBytes > MAX_TOTAL_ASSET_BYTES) {
                    throw new Error("Project assets exceed the 2 MB total limit.");
                }
            } else {
                textFileCount++;
                if (
                    typeof fileContent !== "string" ||
                    !fileContent.trim() ||
                    fileContent.length > MAX_TEXT_FILE_CHARS
                ) {
                    throw new Error(`Invalid or oversized text file: ${filePath}`);
                }

                totalCommitTextChars += fileContent.length;
                if (totalCommitTextChars > MAX_TOTAL_TEXT_CHARS) {
                    throw new Error("Project text files exceed the 600000 character limit.");
                }
            }
        }

        if (
            textFileCount === 0 ||
            textFileCount > MAX_TEXT_FILES ||
            assetCount > MAX_ASSETS ||
            !hasRootIndex
        ) {
            throw new Error("Invalid project file collection for GitHub sync.");
        }

        const result = await this.repositoryService.commitFiles({
            owner: repositoryOwner,
            repo: repositoryName,
            branch,
            files: collected.files,
            message: `Sync website project ${projectId}`
        });

        return {
            projectId,
            projectName: collected.projectName,
            repositoryOwner: result.owner,
            repositoryName: result.repo,
            branch: result.branch,
            commitSha: result.commitSha,
            filesCommitted: result.filesCommitted
        };
    }

    async syncProject({
        projectId,
        ownerUid,
        repositoryOwner,
        repositoryName,
        branch = "main"
    } = {}) {
        const collected = await this.collectProjectFiles(projectId, ownerUid);

        return this.syncCollectedProject({
            projectId,
            ownerUid,
            repositoryOwner,
            repositoryName,
            branch,
            collected
        });
    }
}

module.exports = {
    FirestoreGitHubSyncService,
    MAX_TEXT_FILES,
    MAX_TEXT_FILE_CHARS,
    MAX_TOTAL_TEXT_CHARS,
    MAX_ASSETS,
    MAX_ASSET_BYTES,
    MAX_TOTAL_ASSET_BYTES
};




function isSensitiveProjectFile(filePath, content) {
    const normalized = String(filePath || "").replace(/\\/g, "/");
    const baseName = normalized.split("/").pop().toLowerCase();

    if (
        /(^|\/)\.env(?:$|[._-])/i.test(normalized) ||
        /(^|\/)(?:id_rsa|id_ed25519|id_ecdsa|privatekey|private_key)(?:\.|$)/i.test(normalized) ||
        /(^|\/)(?:service[-_ ]account|serviceaccount|firebase-adminsdk)[^/]*\.json$/i.test(normalized) ||
        /(^|\/)(?:credentials|secrets)\.(?:json|ya?ml)$/i.test(normalized) ||
        /\.(?:pem|key|p12|pfx|keystore)$/i.test(baseName)
    ) {
        return true;
    }

    const text = Buffer.isBuffer(content)
        ? content.toString("utf8")
        : typeof content === "string"
            ? content
            : "";

    return (
        /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text) ||
        /"type"\s*:\s*"service_account"/i.test(text) ||
        /-----BEGIN CERTIFICATE-----[\s\S]*PRIVATE KEY/.test(text)
    );
}

