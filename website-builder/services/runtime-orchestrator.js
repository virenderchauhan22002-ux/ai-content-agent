const {
    assertRuntimeProvider,
    validateRuntimeProviderResult
} = require("../providers/runtime-provider");

const {
    canTransitionRuntime
} = require("./runtime-lifecycle");

function createRuntimeOrchestrator({ provider, registry }) {
    assertRuntimeProvider(provider);

    const requiredRegistryMethods = [
        "createRuntime",
        "getRuntime",
        "updateRuntime",
        "claimRuntimeOperation",
        "completeRuntimeOperation",
        "failRuntimeOperation"
    ];

    if (
        !registry ||
        requiredRegistryMethods.some(
            method => typeof registry[method] !== "function"
        )
    ) {
        throw new TypeError("A valid runtime operation registry is required.");
    }

    async function getOwnedRuntime(projectId, ownerUid) {
        const runtime = await registry.getRuntime(projectId, ownerUid);

        if (!runtime) {
            throw new Error("Project runtime not found or access denied.");
        }

        return runtime;
    }

    async function failOperation(projectId, ownerUid, operationId, error) {
        try {
            const updated = await registry.failRuntimeOperation(
                projectId,
                ownerUid,
                operationId,
                String(error?.message || error || "Runtime operation failed.")
            );

            if (!updated) {
                throw new Error("Runtime operation failure could not be persisted.");
            }

            return updated;
        } catch (recoveryError) {
            throw new Error(
                `Runtime operation failed: ${error?.message || error}. ` +
                `Failure-state recovery also failed: ${recoveryError.message}`
            );
        }
    }

    async function provision({ projectId, ownerUid }) {
        let runtime = await registry.getRuntime(projectId, ownerUid);

        if (!runtime) {
            runtime = await registry.createRuntime(projectId, ownerUid);
        }

        if (!runtime) {
            throw new Error("Project not found or access denied.");
        }

        const claim = await registry.claimRuntimeOperation(
            projectId,
            ownerUid,
            "provision"
        );

        if (!claim) {
            throw new Error("Project not found or access denied.");
        }

        if (!claim.claimed) {
            return claim.runtime;
        }

        const operationId = claim.operation.operationId;

        try {
            const result = validateRuntimeProviderResult(
                await provider.provision({
                    projectId,
                    ownerUid,
                    operationId,
                    idempotencyKey: claim.operation.idempotencyKey
                })
            );

            if (result.status !== "provisioning") {
                throw new Error("Provider did not confirm provisioning.");
            }

            const completed = await registry.completeRuntimeOperation(
                projectId,
                ownerUid,
                operationId,
                {
                    serviceId: result.serviceId || null
                }
            );

            if (!completed) {
                throw new Error("Provisioning operation completion could not be persisted.");
            }

            return completed;
        } catch (error) {
            await failOperation(projectId, ownerUid, operationId, error);
            throw error;
        }
    }

    async function deploy({ projectId, ownerUid }) {
        const claim = await registry.claimRuntimeOperation(
            projectId,
            ownerUid,
            "deploy"
        );

        if (!claim) {
            throw new Error("Project runtime not found or access denied.");
        }

        if (!claim.claimed) {
            return claim.runtime;
        }

        const operationId = claim.operation.operationId;

        try {
            const result = validateRuntimeProviderResult(
                await provider.deploy({
                    projectId,
                    ownerUid,
                    operationId,
                    idempotencyKey: claim.operation.idempotencyKey
                })
            );

            if (result.status === "deploying") {
                return await getOwnedRuntime(projectId, ownerUid);
            }

            if (result.status === "running") {
                const completed = await registry.completeRuntimeOperation(
                    projectId,
                    ownerUid,
                    operationId,
                    {
                        healthCheck: true,
                        serviceId: result.serviceId,
                        deploymentUrl: result.deploymentUrl
                    }
                );

                if (!completed) {
                    throw new Error("Verified deployment completion could not be persisted.");
                }

                return completed;
            }

            throw new Error("Provider did not confirm deployment.");
        } catch (error) {
            await failOperation(projectId, ownerUid, operationId, error);
            throw error;
        }
    }

    async function getStatus({ projectId, ownerUid }) {
        const runtime = await getOwnedRuntime(projectId, ownerUid);

        const result = validateRuntimeProviderResult(
            await provider.getStatus({
                projectId,
                ownerUid,
                operationId: runtime.operation?.operationId || null,
                idempotencyKey: runtime.operation?.idempotencyKey || null
            })
        );

        if (result.status === runtime.status) {
            return runtime;
        }

        if (
            runtime.operation?.status === "in_progress" &&
            runtime.operation.type === "deploy" &&
            result.status === "running"
        ) {
            const completed = await registry.completeRuntimeOperation(
                projectId,
                ownerUid,
                runtime.operation.operationId,
                {
                    healthCheck: true,
                    serviceId: result.serviceId,
                    deploymentUrl: result.deploymentUrl
                }
            );

            if (!completed) {
                throw new Error("Verified deployment completion could not be persisted.");
            }

            return completed;
        }

        if (
            runtime.operation?.status === "in_progress" &&
            result.status === "failed"
        ) {
            const failed = await registry.failRuntimeOperation(
                projectId,
                ownerUid,
                runtime.operation.operationId,
                result.error || "Runtime provider reported failure."
            );

            if (!failed) {
                throw new Error("Runtime failure could not be persisted.");
            }

            return failed;
        }

        if (
            runtime.operation?.status === "in_progress" &&
            runtime.operation.type === "stop" &&
            result.status === "stopped"
        ) {
            const completed = await registry.completeRuntimeOperation(
                projectId,
                ownerUid,
                runtime.operation.operationId
            );

            if (!completed) {
                throw new Error("Runtime stop completion could not be persisted.");
            }

            return completed;
        }

        if (!canTransitionRuntime(runtime.status, result.status)) {
            throw new Error(
                `Cannot synchronize provider status: ${runtime.status} -> ${result.status}`
            );
        }

        const details = result.status === "running"
            ? {
                serviceId: result.serviceId,
                deploymentUrl: result.deploymentUrl
            }
            : result.status === "failed"
                ? {
                    error: result.error || "Runtime provider reported failure."
                }
                : {};

        const updated = await registry.updateRuntime(
            projectId,
            ownerUid,
            result.status,
            details
        );

        if (!updated) {
            throw new Error("Runtime status could not be synchronized.");
        }

        return updated;
    }

    async function stop({ projectId, ownerUid }) {
        const runtime = await getOwnedRuntime(projectId, ownerUid);

        if (runtime.status === "stopped") {
            return runtime;
        }

        if (runtime.status === "draft") {
            throw new Error("A draft runtime cannot be stopped.");
        }

        const claim = await registry.claimRuntimeOperation(
            projectId,
            ownerUid,
            "stop"
        );

        if (!claim) {
            throw new Error("Project runtime not found or access denied.");
        }

        if (!claim.claimed) {
            return claim.runtime;
        }

        const operationId = claim.operation.operationId;

        try {
            const result = validateRuntimeProviderResult(
                await provider.stop({
                    projectId,
                    ownerUid,
                    operationId,
                    idempotencyKey: claim.operation.idempotencyKey
                })
            );

            if (result.status !== "stopped") {
                throw new Error("Provider did not confirm that runtime has stopped.");
            }

            const completed = await registry.completeRuntimeOperation(
                projectId,
                ownerUid,
                operationId
            );

            if (!completed) {
                throw new Error("Runtime stop completion could not be persisted.");
            }

            return completed;
        } catch (error) {
            await failOperation(projectId, ownerUid, operationId, error);
            throw error;
        }
    }

    return Object.freeze({
        provision,
        deploy,
        getStatus,
        stop
    });
}

module.exports = { createRuntimeOrchestrator };
