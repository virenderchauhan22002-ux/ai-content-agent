const GITHUB_API_BASE_URL = "https://api.github.com";

class GitHubApiError extends Error {
    constructor(message, status, code = null) {
        super(message);
        this.name = "GitHubApiError";
        this.status = status;
        this.code = code;
    }
}

class GitHubApiClient {
    constructor({
        token = process.env.GITHUB_TOKEN,
        fetchImpl = globalThis.fetch,
        timeoutMs = 30000
    } = {}) {
        if (typeof token !== "string" || !token.trim()) {
            throw new Error("GITHUB_TOKEN is required.");
        }

        if (typeof fetchImpl !== "function") {
            throw new TypeError("A fetch implementation is required.");
        }

        if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
            throw new RangeError("timeoutMs must be between 1000 and 120000.");
        }

        this.token = token.trim();
        this.fetchImpl = fetchImpl;
        this.timeoutMs = timeoutMs;
    }

    async request(method, endpoint, { body } = {}) {
        if (
            typeof endpoint !== "string" ||
            !endpoint.startsWith("/") ||
            endpoint.startsWith("//") ||
            endpoint.includes("..") ||
            endpoint.includes("?") ||
            endpoint.includes("#")
        ) {
            throw new Error("Invalid GitHub API endpoint.");
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

        try {
            const response = await this.fetchImpl(
                `${GITHUB_API_BASE_URL}${endpoint}`,
                {
                    method,
                    headers: {
                        Accept: "application/vnd.github+json",
                        Authorization: `Bearer ${this.token}`,
                        "X-GitHub-Api-Version": "2022-11-28",
                        ...(body !== undefined
                            ? { "Content-Type": "application/json" }
                            : {})
                    },
                    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                    signal: controller.signal
                }
            );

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
                throw new GitHubApiError(
                    String(data?.message || `GitHub API request failed with HTTP ${response.status}.`).slice(0, 500),
                    response.status,
                    data?.documentation_url || null
                );
            }

            return data;
        } catch (error) {
            if (error.name === "AbortError") {
                throw new Error("GitHub API request timed out.");
            }
            throw error;
        } finally {
            clearTimeout(timeout);
        }
    }

    getAuthenticatedUser() {
        return this.request("GET", "/user");
    }

    createPrivateRepository({ name, description = "AICA customer website project" } = {}) {
        if (typeof name !== "string" || !/^[a-zA-Z0-9._-]{1,100}$/.test(name)) {
            throw new Error("Invalid GitHub repository name.");
        }

        if (typeof description !== "string" || description.length > 350) {
            throw new Error("Invalid GitHub repository description.");
        }

        return this.request("POST", "/user/repos", {
            body: {
                name,
                description,
                private: true,
                auto_init: true
            }
        });
    }
}

module.exports = {
    GitHubApiClient,
    GitHubApiError,
    GITHUB_API_BASE_URL
};
