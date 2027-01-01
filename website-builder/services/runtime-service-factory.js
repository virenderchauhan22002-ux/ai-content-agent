const { getFirestore } = require("firebase-admin/firestore");

const { RenderApiClient } = require("../providers/render-api-client");
const { RenderRuntimeProvider } = require("../providers/render-runtime-provider");
const { GitHubApiClient } = require("../providers/github-api-client");

const { GitHubRepositoryService } = require("./github-repository-service");
const { FirestoreGitHubSyncService } = require("./firestore-github-sync-service");
const { createRuntimeOrchestrator } = require("./runtime-orchestrator");

const registry = require("./runtime-registry");

function createRuntimeServices({ db = getFirestore() } = {}) {
    const required = [
        "RENDER_API_KEY",
        "GITHUB_TOKEN",
        "AICA_GITHUB_OWNER",
        "RENDER_OWNER_ID"
    ];

    const missing = required.filter(
        name => !process.env[name] || !process.env[name].trim()
    );

    if (missing.length) {
        const error = new Error(
            `Runtime service is not configured. Missing: ${missing.join(", ")}`
        );
        error.statusCode = 503;
        throw error;
    }

    const githubClient = new GitHubApiClient();
    const repositoryService = new GitHubRepositoryService({
        client: githubClient
    });

    const githubSyncService = new FirestoreGitHubSyncService({
        db,
        repositoryService
    });

    const provider = new RenderRuntimeProvider({
        renderClient: new RenderApiClient(),
        db,
        githubSyncService,
        renderOwnerId: process.env.RENDER_OWNER_ID
    });

    const orchestrator = createRuntimeOrchestrator({
        provider,
        registry
    });

    return Object.freeze({ provider, orchestrator });
}

module.exports = { createRuntimeServices };
