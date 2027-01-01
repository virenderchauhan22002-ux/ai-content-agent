class GitHubProjectProvisioningService {
    constructor({ githubClient, mappingService, repositoryOwner } = {}) {
        if (
            !githubClient ||
            typeof githubClient.getAuthenticatedUser !== "function" ||
            typeof githubClient.createPrivateRepository !== "function" ||
            typeof githubClient.request !== "function"
        ) {
            throw new TypeError("A valid GitHub API client is required.");
        }

        if (
            !mappingService ||
            typeof mappingService.reserveMapping !== "function" ||
            typeof mappingService.markReady !== "function"
        ) {
            throw new TypeError("A valid GitHub mapping service is required.");
        }

        if (
            typeof repositoryOwner !== "string" ||
            !/^[a-zA-Z0-9-]{1,39}$/.test(repositoryOwner)
        ) {
            throw new Error("A valid GitHub repository owner is required.");
        }

        this.githubClient = githubClient;
        this.mappingService = mappingService;
        this.repositoryOwner = repositoryOwner;
    }

    async findExistingRepository(owner, repository) {
        try {
            return await this.githubClient.request(
                "GET",
                `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`
            );
        } catch (error) {
            if (error.status === 404) return null;
            throw error;
        }
    }

    validateRepository(repository, mapping) {
        if (!repository || typeof repository !== "object") {
            throw new Error("GitHub returned an invalid repository response.");
        }

        if (
            repository.private !== true ||
            repository.owner?.login?.toLowerCase() !== mapping.owner.toLowerCase() ||
            repository.name !== mapping.repository ||
            !Number.isSafeInteger(repository.id) ||
            repository.id <= 0 ||
            typeof repository.html_url !== "string"
        ) {
            throw new Error("GitHub repository verification failed.");
        }

        const expectedUrl =
            `https://github.com/${mapping.owner}/${mapping.repository}`;

        if (repository.html_url !== expectedUrl) {
            throw new Error("GitHub repository URL verification failed.");
        }

        return {
            repositoryId: repository.id,
            htmlUrl: repository.html_url,
            defaultBranch: repository.default_branch || "main"
        };
    }

    async provisionProject({ projectId, ownerUid } = {}) {
        const reservation = await this.mappingService.reserveMapping({
            projectId,
            ownerUid,
            repositoryOwner: this.repositoryOwner
        });

        const mapping = reservation.mapping;

        if (mapping.status === "ready") {
            return { created: false, reused: true, mapping };
        }

        if (mapping.status === "failed") {
            throw new Error(
                "Repository mapping is marked failed. Manual recovery is required."
            );
        }

        if (mapping.status !== "pending") {
            throw new Error("Unsupported repository mapping state.");
        }

        if (mapping.owner.toLowerCase() !== this.repositoryOwner.toLowerCase()) {
            throw new Error("Repository owner does not match server configuration.");
        }

        const authenticatedUser = await this.githubClient.getAuthenticatedUser();

        if (
            authenticatedUser?.login?.toLowerCase() !==
            this.repositoryOwner.toLowerCase()
        ) {
            throw new Error(
                "Authenticated GitHub account does not match configured repository owner."
            );
        }

        // Always look up first. This makes retries safe if GitHub creation
        // succeeded but Firestore persistence previously failed.
        let repository = await this.findExistingRepository(
            mapping.owner,
            mapping.repository
        );

        let created = false;

        if (!repository) {
            repository = await this.githubClient.createPrivateRepository({
                name: mapping.repository,
                description: "AICA customer website project"
            });
            created = true;
        }

        const verified = this.validateRepository(repository, mapping);

        const readyMapping = await this.mappingService.markReady({
            projectId,
            ownerUid,
            repositoryId: verified.repositoryId,
            htmlUrl: verified.htmlUrl,
            defaultBranch: verified.defaultBranch
        });

        return {
            created,
            reused: !created,
            mapping: readyMapping
        };
    }
}

module.exports = { GitHubProjectProvisioningService };
