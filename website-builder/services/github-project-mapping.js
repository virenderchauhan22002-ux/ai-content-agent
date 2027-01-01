const crypto = require("node:crypto");

const REPOSITORY_STATES = Object.freeze([
    "pending",
    "ready",
    "failed"
]);

function validateProjectId(projectId) {
    return typeof projectId === "string" &&
        /^[a-f0-9-]{36}$/i.test(projectId);
}

function createRepositoryName(projectId) {
    if (!validateProjectId(projectId)) {
        throw new Error("Invalid project ID.");
    }

    return `aica-site-${projectId.replace(/-/g, "").toLowerCase()}`;
}

function validateRepositoryMapping(mapping) {
    if (!mapping || typeof mapping !== "object") {
        throw new TypeError("A repository mapping is required.");
    }

    if (!REPOSITORY_STATES.includes(mapping.status)) {
        throw new Error("Invalid repository status.");
    }

    if (
        typeof mapping.owner !== "string" ||
        !/^[a-zA-Z0-9-]{1,39}$/.test(mapping.owner)
    ) {
        throw new Error("Invalid GitHub repository owner.");
    }

    if (
        typeof mapping.repository !== "string" ||
        !/^[a-zA-Z0-9._-]{1,100}$/.test(mapping.repository)
    ) {
        throw new Error("Invalid GitHub repository name.");
    }

    if (mapping.status === "ready") {
        if (
            typeof mapping.repositoryId !== "number" ||
            !Number.isSafeInteger(mapping.repositoryId) ||
            mapping.repositoryId <= 0
        ) {
            throw new Error("A verified GitHub repository ID is required.");
        }
    }

    return true;
}

function createPendingMapping({ projectId, owner } = {}) {
    if (!validateProjectId(projectId)) {
        throw new Error("Invalid project ID.");
    }

    if (
        typeof owner !== "string" ||
        !/^[a-zA-Z0-9-]{1,39}$/.test(owner)
    ) {
        throw new Error("Invalid GitHub repository owner.");
    }

    const mapping = {
        owner,
        repository: createRepositoryName(projectId),
        defaultBranch: "main",
        status: "pending",
        repositoryId: null,
        htmlUrl: null,
        createdAt: null,
        updatedAt: null,
        lastError: null,
        schemaVersion: 1
    };

    validateRepositoryMapping(mapping);
    return mapping;
}

function createOperationId() {
    return crypto.randomUUID();
}

module.exports = {
    REPOSITORY_STATES,
    validateProjectId,
    createRepositoryName,
    validateRepositoryMapping,
    createPendingMapping,
    createOperationId
};
