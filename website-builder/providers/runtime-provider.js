const RUNTIME_PROVIDER_METHODS = [
    "provision",
    "deploy",
    "getStatus",
    "stop"
];

const VALID_PROVIDER_STATUSES = [
    "provisioning",
    "deploying",
    "running",
    "failed",
    "stopped"
];

class RuntimeProvider {
    async provision() {
        throw new Error("RuntimeProvider.provision() is not implemented.");
    }

    async deploy() {
        throw new Error("RuntimeProvider.deploy() is not implemented.");
    }

    async getStatus() {
        throw new Error("RuntimeProvider.getStatus() is not implemented.");
    }

    async stop() {
        throw new Error("RuntimeProvider.stop() is not implemented.");
    }
}

function assertRuntimeProvider(provider) {
    if (!provider || typeof provider !== "object") {
        throw new TypeError("A runtime provider instance is required.");
    }

    for (const method of RUNTIME_PROVIDER_METHODS) {
        if (typeof provider[method] !== "function") {
            throw new TypeError(
                `Runtime provider must implement ${method}().`
            );
        }
    }

    return provider;
}

function validateRuntimeProviderResult(result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new TypeError("Runtime provider must return an object.");
    }

    if (!VALID_PROVIDER_STATUSES.includes(result.status)) {
        throw new Error("Runtime provider returned an invalid status.");
    }

    if (result.status === "running") {
        if (!result.serviceId || typeof result.serviceId !== "string") {
            throw new Error("Running runtime requires a real service ID.");
        }

        let deploymentUrl;
        try {
            deploymentUrl = new URL(result.deploymentUrl);
        } catch {
            throw new Error("Running runtime requires a valid HTTPS URL.");
        }

        if (deploymentUrl.protocol !== "https:") {
            throw new Error("Running runtime requires a valid HTTPS URL.");
        }

        if (result.healthCheck !== true) {
            throw new Error(
                "Running runtime requires a successful health check."
            );
        }
    }

    return result;
}

module.exports = {
    RuntimeProvider,
    RUNTIME_PROVIDER_METHODS,
    assertRuntimeProvider,
    validateRuntimeProviderResult
};
