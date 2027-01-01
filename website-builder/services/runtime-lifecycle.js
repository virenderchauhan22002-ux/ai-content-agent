const crypto = require("crypto");

const RUNTIME_STATUSES = Object.freeze([
    "draft",
    "provisioning",
    "deploying",
    "running",
    "failed",
    "stopped"
]);

const ALLOWED_TRANSITIONS = Object.freeze({
    draft: ["provisioning"],
    provisioning: ["deploying", "failed", "stopped"],
    deploying: ["running", "failed", "stopped"],
    running: ["failed", "stopped"],
    failed: ["provisioning", "stopped"],
    stopped: ["provisioning"]
});

const OPERATION_TYPES = Object.freeze([
    "provision",
    "deploy",
    "stop"
]);

const OPERATION_STATUSES = Object.freeze([
    "pending",
    "in_progress",
    "succeeded",
    "failed"
]);

const ALLOWED_OPERATION_TRANSITIONS = Object.freeze({
    pending: ["in_progress", "failed"],
    in_progress: ["succeeded", "failed"],
    succeeded: [],
    failed: ["in_progress"]
});

function createRuntimeRecord({
    projectId,
    ownerUid,
    provider = "render"
}) {
    if (!/^[a-f0-9-]{36}$/i.test(String(projectId || ""))) {
        throw new Error("Invalid project ID.");
    }

    if (typeof ownerUid !== "string" || !ownerUid.trim()) {
        throw new Error("A valid owner UID is required.");
    }

    if (provider !== "render") {
        throw new Error("Unsupported runtime provider.");
    }

    const now = new Date().toISOString();

    return {
        id: crypto.randomUUID(),
        projectId,
        ownerUid,
        provider,
        status: "draft",
        serviceId: null,
        deploymentUrl: null,
        lastError: null,
        operation: null,
        createdAt: now,
        updatedAt: now,
        schemaVersion: 2
    };
}

function createRuntimeOperation({
    type,
    operationId = crypto.randomUUID(),
    idempotencyKey = operationId
} = {}) {
    if (!OPERATION_TYPES.includes(type)) {
        throw new Error("Invalid runtime operation type.");
    }

    if (typeof operationId !== "string" || !operationId.trim()) {
        throw new Error("A valid operation ID is required.");
    }

    if (typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
        throw new Error("A valid idempotency key is required.");
    }

    const now = new Date().toISOString();

    return {
        operationId,
        idempotencyKey,
        type,
        status: "pending",
        attemptCount: 1,
        lastError: null,
        createdAt: now,
        updatedAt: now
    };
}

function transitionRuntimeOperation(operation, nextStatus, details = {}) {
    if (
        !operation ||
        !OPERATION_STATUSES.includes(operation.status) ||
        !OPERATION_STATUSES.includes(nextStatus) ||
        !ALLOWED_OPERATION_TRANSITIONS[operation.status].includes(nextStatus)
    ) {
        throw new Error(
            `Invalid operation transition: ${operation?.status || "unknown"} -> ${nextStatus}`
        );
    }

    const updated = {
        ...operation,
        status: nextStatus,
        updatedAt: new Date().toISOString()
    };

    if (nextStatus === "in_progress" && operation.status === "failed") {
        updated.attemptCount = operation.attemptCount + 1;
        updated.lastError = null;
    }

    if (nextStatus === "failed") {
        updated.lastError = String(
            details.error || "Runtime operation failed."
        ).slice(0, 500);
    }

    if (nextStatus === "succeeded") {
        updated.lastError = null;
    }

    return updated;
}

function canTransitionRuntime(from, to) {
    if (!RUNTIME_STATUSES.includes(from) || !RUNTIME_STATUSES.includes(to)) {
        return false;
    }

    return (ALLOWED_TRANSITIONS[from] || []).includes(to);
}

function transitionRuntime(runtime, nextStatus, details = {}) {
    if (!runtime || !canTransitionRuntime(runtime.status, nextStatus)) {
        throw new Error(
            `Invalid runtime transition: ${runtime?.status || "unknown"} -> ${nextStatus}`
        );
    }

    const updated = {
        ...runtime,
        status: nextStatus,
        updatedAt: new Date().toISOString()
    };

    if (nextStatus === "failed") {
        updated.lastError = String(
            details.error || "Runtime operation failed."
        ).slice(0, 500);
    }

    if (nextStatus === "running") {
        if (
            typeof details.serviceId !== "string" ||
            !details.serviceId.trim() ||
            typeof details.deploymentUrl !== "string"
        ) {
            throw new Error("A verified service ID and deployment URL are required.");
        }

        const url = new URL(details.deploymentUrl);

        if (url.protocol !== "https:") {
            throw new Error("Runtime deployment URL must use HTTPS.");
        }

        updated.serviceId = details.serviceId.trim();
        updated.deploymentUrl = url.toString();
        updated.lastError = null;
    }

    return updated;
}

module.exports = {
    RUNTIME_STATUSES,
    ALLOWED_TRANSITIONS,
    OPERATION_TYPES,
    OPERATION_STATUSES,
    createRuntimeRecord,
    createRuntimeOperation,
    transitionRuntimeOperation,
    canTransitionRuntime,
    transitionRuntime
};
