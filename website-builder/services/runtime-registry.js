const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const {
    createRuntimeRecord,
    createRuntimeOperation,
    transitionRuntimeOperation,
    transitionRuntime
} = require("./runtime-lifecycle");

const db = getFirestore();
const runtimes = db.collection("websiteBuilderRuntimes");
const projects = db.collection("websiteBuilderProjects");

async function getOwnedProject(projectId, ownerUid) {
    if (!/^[a-f0-9-]{36}$/i.test(String(projectId || ""))) {
        return null;
    }

    const ref = projects.doc(projectId);
    const snapshot = await ref.get();

    if (!snapshot.exists || snapshot.data()?.ownerUid !== ownerUid) {
        return null;
    }

    return { ref, data: snapshot.data() };
}

async function getRuntime(projectId, ownerUid) {
    const project = await getOwnedProject(projectId, ownerUid);
    if (!project) return null;

    const snapshot = await runtimes.doc(projectId).get();
    if (!snapshot.exists) return null;

    const runtime = snapshot.data();

    if (runtime.projectId !== projectId || runtime.ownerUid !== ownerUid) {
        return null;
    }

    return runtime;
}

async function createRuntime(projectId, ownerUid) {
    if (!/^[a-f0-9-]{36}$/i.test(String(projectId || ""))) {
        return null;
    }

    const projectRef = projects.doc(projectId);
    const runtimeRef = runtimes.doc(projectId);

    return db.runTransaction(async transaction => {
        const projectSnapshot = await transaction.get(projectRef);

        if (
            !projectSnapshot.exists ||
            projectSnapshot.data()?.ownerUid !== ownerUid
        ) {
            return null;
        }

        const existing = await transaction.get(runtimeRef);

        if (existing.exists) {
            const data = existing.data();

            if (data.projectId !== projectId || data.ownerUid !== ownerUid) {
                return null;
            }

            return data;
        }

        const runtime = createRuntimeRecord({ projectId, ownerUid });

        transaction.set(runtimeRef, {
            ...runtime,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        });

        return runtime;
    });
}

async function updateRuntime(projectId, ownerUid, nextStatus, details = {}) {
    if (!/^[a-f0-9-]{36}$/i.test(String(projectId || ""))) {
        return null;
    }

    const projectRef = projects.doc(projectId);
    const runtimeRef = runtimes.doc(projectId);

    return db.runTransaction(async transaction => {
        const projectSnapshot = await transaction.get(projectRef);

        if (
            !projectSnapshot.exists ||
            projectSnapshot.data()?.ownerUid !== ownerUid
        ) {
            return null;
        }

        const runtimeSnapshot = await transaction.get(runtimeRef);

        if (!runtimeSnapshot.exists) return null;

        const current = runtimeSnapshot.data();

        if (current.projectId !== projectId || current.ownerUid !== ownerUid) {
            return null;
        }

        const updated = transitionRuntime(current, nextStatus, details);
        const { id, createdAt, ...changes } = updated;

        transaction.update(runtimeRef, {
            ...changes,
            updatedAt: FieldValue.serverTimestamp()
        });

        return updated;
    });
}

async function claimRuntimeOperation(projectId, ownerUid, type) {
    if (
        !/^[a-f0-9-]{36}$/i.test(String(projectId || "")) ||
        typeof ownerUid !== "string" ||
        !ownerUid.trim()
    ) {
        return null;
    }

    const projectRef = projects.doc(projectId);
    const runtimeRef = runtimes.doc(projectId);

    return db.runTransaction(async transaction => {
        const projectSnapshot = await transaction.get(projectRef);

        if (
            !projectSnapshot.exists ||
            projectSnapshot.data()?.ownerUid !== ownerUid
        ) {
            return null;
        }

        const runtimeSnapshot = await transaction.get(runtimeRef);
        if (!runtimeSnapshot.exists) return null;

        const current = runtimeSnapshot.data();

        if (current.projectId !== projectId || current.ownerUid !== ownerUid) {
            return null;
        }

        const existingOperation = current.operation;

        const succeededOperationMatchesRuntime =
            existingOperation?.status === "succeeded" &&
            (
                (type === "provision" && current.status === "provisioning") ||
                (type === "deploy" && current.status === "running") ||
                (type === "stop" && current.status === "stopped")
            );

        if (
            existingOperation &&
            existingOperation.type === type &&
            (
                ["pending", "in_progress"].includes(existingOperation.status) ||
                succeededOperationMatchesRuntime
            )
        ) {
            return {
                claimed: false,
                runtime: current,
                operation: existingOperation
            };
        }

        let operation;
        if (
            existingOperation &&
            existingOperation.type === type &&
            existingOperation.status === "failed"
        ) {
            operation = transitionRuntimeOperation(
                existingOperation,
                "in_progress"
            );
        } else {
            operation = createRuntimeOperation({ type });
            operation = transitionRuntimeOperation(operation, "in_progress");
        }

        let nextStatus;

        if (type === "provision") {
            if (!["draft", "failed", "stopped"].includes(current.status)) {
                throw new Error("Runtime cannot be provisioned from its current status.");
            }
            nextStatus = "provisioning";
        } else if (type === "deploy") {
            if (current.status !== "provisioning") {
                throw new Error("Runtime must be provisioning before deployment.");
            }
            nextStatus = "deploying";
        } else if (type === "stop") {
            if (!["provisioning", "deploying", "running", "failed"].includes(current.status)) {
                throw new Error("Runtime cannot be stopped from its current status.");
            }
            nextStatus = "stopped";
        } else {
            throw new Error("Unsupported runtime operation claim.");
        }

        const updated = type === "stop"
            ? { ...current, updatedAt: new Date().toISOString() }
            : transitionRuntime(current, nextStatus);

        updated.operation = operation;

        const { id, createdAt, ...changes } = updated;

        transaction.update(runtimeRef, {
            ...changes,
            updatedAt: FieldValue.serverTimestamp()
        });

        return {
            claimed: true,
            runtime: updated,
            operation
        };
    });
}


async function completeRuntimeOperation(
    projectId,
    ownerUid,
    operationId,
    details = {}
) {
    if (
        !/^[a-f0-9-]{36}$/i.test(String(projectId || "")) ||
        typeof ownerUid !== "string" ||
        !ownerUid.trim() ||
        typeof operationId !== "string" ||
        !operationId.trim()
    ) {
        return null;
    }

    const projectRef = projects.doc(projectId);
    const runtimeRef = runtimes.doc(projectId);

    return db.runTransaction(async transaction => {
        const projectSnapshot = await transaction.get(projectRef);

        if (
            !projectSnapshot.exists ||
            projectSnapshot.data()?.ownerUid !== ownerUid
        ) {
            return null;
        }

        const runtimeSnapshot = await transaction.get(runtimeRef);
        if (!runtimeSnapshot.exists) return null;

        const current = runtimeSnapshot.data();
        const operation = current.operation;

        if (
            current.projectId !== projectId ||
            current.ownerUid !== ownerUid ||
            !operation ||
            operation.operationId !== operationId
        ) {
            return null;
        }

        if (operation.status === "succeeded") {
            return current;
        }

        if (operation.status !== "in_progress") {
            throw new Error("Runtime operation is not in progress.");
        }

        let updated;

        if (operation.type === "provision") {
            if (current.status !== "provisioning") {
                throw new Error("Runtime is not provisioning.");
            }
            updated = {
                ...current,
                serviceId: details.serviceId || current.serviceId || null
            };
        } else if (operation.type === "deploy") {
            if (current.status !== "deploying") {
                throw new Error("Runtime is not deploying.");
            }

            if (details.healthCheck !== true) {
                throw new Error("A successful health check is required.");
            }

            updated = transitionRuntime(current, "running", {
                serviceId: details.serviceId,
                deploymentUrl: details.deploymentUrl
            });
        } else if (operation.type === "stop") {
            if (!["running", "failed", "provisioning", "deploying"].includes(current.status)) {
                throw new Error("Runtime cannot be stopped from its current status.");
            }
            updated = transitionRuntime(current, "stopped");
        } else {
            throw new Error("Unsupported runtime operation type.");
        }

        updated.operation = transitionRuntimeOperation(
            operation,
            "succeeded"
        );

        const { id, createdAt, ...changes } = updated;

        transaction.update(runtimeRef, {
            ...changes,
            updatedAt: FieldValue.serverTimestamp()
        });

        return updated;
    });
}

async function failRuntimeOperation(
    projectId,
    ownerUid,
    operationId,
    error
) {
    if (
        !/^[a-f0-9-]{36}$/i.test(String(projectId || "")) ||
        typeof ownerUid !== "string" ||
        !ownerUid.trim() ||
        typeof operationId !== "string" ||
        !operationId.trim()
    ) {
        return null;
    }

    const projectRef = projects.doc(projectId);
    const runtimeRef = runtimes.doc(projectId);

    return db.runTransaction(async transaction => {
        const projectSnapshot = await transaction.get(projectRef);

        if (
            !projectSnapshot.exists ||
            projectSnapshot.data()?.ownerUid !== ownerUid
        ) {
            return null;
        }

        const runtimeSnapshot = await transaction.get(runtimeRef);
        if (!runtimeSnapshot.exists) return null;

        const current = runtimeSnapshot.data();
        const operation = current.operation;

        if (
            current.projectId !== projectId ||
            current.ownerUid !== ownerUid ||
            !operation ||
            operation.operationId !== operationId
        ) {
            return null;
        }

        if (operation.status === "failed" || operation.status === "succeeded") {
            return current;
        }

        if (operation.status !== "in_progress") {
            throw new Error("Runtime operation is not in progress.");
        }

        const updatedOperation = transitionRuntimeOperation(
            operation,
            "failed",
            { error }
        );

        const runtimeError = String(
            error || "Runtime operation failed."
        ).slice(0, 500);

        const updated = current.status === "failed"
            ? {
                ...current,
                lastError: runtimeError,
                updatedAt: new Date().toISOString()
            }
            : transitionRuntime(current, "failed", { error: runtimeError });

        updated.operation = updatedOperation;

        const { id, createdAt, ...changes } = updated;

        transaction.update(runtimeRef, {
            ...changes,
            updatedAt: FieldValue.serverTimestamp()
        });

        return updated;
    });
}

module.exports = {
    getOwnedProject,
    getRuntime,
    createRuntime,
    updateRuntime,
    claimRuntimeOperation,
    completeRuntimeOperation,
    failRuntimeOperation
};

