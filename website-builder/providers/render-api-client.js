const RENDER_API_BASE_URL = "https://api.render.com/v1";

const VALID_SERVICE_TYPES = [
    "static_site",
    "web_service",
    "private_service",
    "background_worker",
    "cron_job"
];

class RenderApiError extends Error {
    constructor(message, status, code = null) {
        super(message);
        this.name = "RenderApiError";
        this.status = status;
        this.code = code;
    }
}

class RenderApiClient {
    constructor({
        apiKey = process.env.RENDER_API_KEY,
        fetchImpl = globalThis.fetch,
        timeoutMs = 30000
    } = {}) {
        if (typeof apiKey !== "string" || !apiKey.trim()) {
            throw new Error("RENDER_API_KEY is required.");
        }

        if (typeof fetchImpl !== "function") {
            throw new TypeError("A fetch implementation is required.");
        }

        if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
            throw new RangeError("timeoutMs must be between 1000 and 120000.");
        }

        this.apiKey = apiKey.trim();
        this.fetchImpl = fetchImpl;
        this.timeoutMs = timeoutMs;
    }

    async request(method, endpoint, { query, body } = {}) {
        if (
            typeof endpoint !== "string" ||
            !endpoint.startsWith("/") ||
            endpoint.startsWith("//") ||
            endpoint.includes("..") ||
            endpoint.includes("?") ||
            endpoint.includes("#")
        ) {
            throw new Error("Invalid Render API endpoint.");
        }

        const url = new URL(`${RENDER_API_BASE_URL}${endpoint}`);

        if (query && typeof query === "object") {
            for (const [key, value] of Object.entries(query)) {
                if (value !== undefined && value !== null && value !== "") {
                    url.searchParams.set(key, String(value));
                }
            }
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

        try {
            const response = await this.fetchImpl(url.toString(), {
                method,
                headers: {
                    Accept: "application/json",
                    Authorization: `Bearer ${this.apiKey}`,
                    ...(body !== undefined
                        ? { "Content-Type": "application/json" }
                        : {})
                },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                signal: controller.signal
            });

            const responseText = await response.text();
            let data = null;

            if (responseText) {
                try {
                    data = JSON.parse(responseText);
                } catch {
                    data = null;
                }
            }

            if (!response.ok) {
                const message =
                    data?.message ||
                    data?.error ||
                    `Render API request failed with HTTP ${response.status}.`;

                throw new RenderApiError(
                    String(message).slice(0, 500),
                    response.status,
                    data?.code || null
                );
            }

            return data;
        } catch (error) {
            if (error.name === "AbortError") {
                throw new Error("Render API request timed out.");
            }
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }

    listServices({ limit = 20, cursor } = {}) {
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            throw new RangeError("Service list limit must be between 1 and 100.");
        }

        return this.request("GET", "/services", {
            query: { limit, cursor }
        });
    }

    getService(serviceId) {
        return this.request("GET", `/services/${this.validateServiceId(serviceId)}`);
    }

    createService(configuration) {
        if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) {
            throw new TypeError("A service configuration object is required.");
        }

        if (!configuration.name || typeof configuration.name !== "string") {
            throw new Error("Render service name is required.");
        }

        if (!configuration.ownerId || typeof configuration.ownerId !== "string") {
            throw new Error("Render workspace ownerId is required.");
        }

        if (!VALID_SERVICE_TYPES.includes(configuration.type)) {
            throw new Error("Unsupported Render service type.");
        }

        if (!configuration.repo && !configuration.image) {
            throw new Error("A Git repository or container image source is required.");
        }

        return this.request("POST", "/services", {
            body: configuration
        });
    }

    triggerDeploy(serviceId, options = {}) {
        const id = this.validateServiceId(serviceId);

        if (!options || typeof options !== "object" || Array.isArray(options)) {
            throw new TypeError("Deploy options must be an object.");
        }

        return this.request("POST", `/services/${id}/deploys`, {
            body: options
        });
    }

    setEnvironmentVariable(serviceId, key, value) {
        const id = this.validateServiceId(serviceId);

        if (
            typeof key !== "string" ||
            !/^[A-Z][A-Z0-9_]{0,127}$/.test(key)
        ) {
            throw new Error("Invalid environment variable key.");
        }

        if (typeof value !== "string" || !value.length) {
            throw new Error("Environment variable value is required.");
        }

        return this.request(
            "PUT",
            `/services/${id}/env-vars/${encodeURIComponent(key)}`,
            {
                body: { value }
            }
        );
    }

    suspendService(serviceId) {
        const id = this.validateServiceId(serviceId);
        return this.request("POST", `/services/${id}/suspend`);
    }
    validateServiceId(serviceId) {
        if (
            typeof serviceId !== "string" ||
            !/^[a-zA-Z0-9_-]+$/.test(serviceId)
        ) {
            throw new Error("Invalid Render service ID.");
        }

        return serviceId;
    }
}

module.exports = {
    RenderApiClient,
    RenderApiError,
    VALID_SERVICE_TYPES,
    RENDER_API_BASE_URL
};

