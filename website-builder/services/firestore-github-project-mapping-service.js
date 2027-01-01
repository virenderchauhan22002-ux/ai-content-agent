const {
    createPendingMapping,
    validateProjectId
} = require("./github-project-mapping");

class FirestoreGitHubProjectMappingService {
    constructor({ db, serverTimestamp } = {}) {
        if (!db || typeof db.collection !== "function") {
            throw new TypeError("A Firestore database instance is required.");
        }

        if (typeof serverTimestamp !== "function") {
            throw new TypeError("A serverTimestamp function is required.");
        }

        this.db = db;
        this.serverTimestamp = serverTimestamp;
        this.projects = db.collection("websiteBuilderProjects");
    }

    async reserveMapping({ projectId, ownerUid, repositoryOwner } = {}) {
        if (!validateProjectId(projectId)) {
            throw new Error("Invalid project ID.");
        }

        if (typeof ownerUid !== "string" || !ownerUid.trim()) {
            throw new Error("Project owner UID is required.");
        }

        const projectRef = this.projects.doc(projectId);

        return this.db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(projectRef);

            if (!snapshot.exists) {
                throw new Error("Website Builder project not found.");
            }

            const project = snapshot.data();

            if (project.ownerUid !== ownerUid) {
                throw new Error("Project access denied.");
            }

            if (project.github) {
                return {
                    created: false,
                    mapping: project.github
                };
            }

            const mapping = createPendingMapping({
                projectId,
                owner: repositoryOwner
            });

            const timestamp = this.serverTimestamp();

            mapping.createdAt = timestamp;
            mapping.updatedAt = timestamp;

            transaction.update(projectRef, {
                github: mapping,
                updatedAt: timestamp
            });

            return {
                created: true,
                mapping
            };
        });
    }

    async markReady({
        projectId,
        ownerUid,
        repositoryId,
        htmlUrl,
        defaultBranch = "main"
    } = {}) {
        if (!validateProjectId(projectId)) {
            throw new Error("Invalid project ID.");
        }

        if (!Number.isSafeInteger(repositoryId) || repositoryId <= 0) {
            throw new Error("A verified GitHub repository ID is required.");
        }

        if (typeof htmlUrl !== "string" || !/^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9._-]+$/.test(htmlUrl)) {
            throw new Error("A valid GitHub repository URL is required.");
        }

        if (typeof defaultBranch !== "string" || !/^[a-zA-Z0-9._/-]{1,100}$/.test(defaultBranch)) {
            throw new Error("Invalid default branch.");
        }

        const projectRef = this.projects.doc(projectId);

        return this.db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(projectRef);

            if (!snapshot.exists) {
                throw new Error("Website Builder project not found.");
            }

            const project = snapshot.data();

            if (project.ownerUid !== ownerUid) {
                throw new Error("Project access denied.");
            }

            if (!project.github || project.github.status !== "pending") {
                throw new Error("Project has no pending GitHub repository mapping.");
            }

            const expectedUrl = `https://github.com/${project.github.owner}/${project.github.repository}`;

            if (htmlUrl !== expectedUrl) {
                throw new Error("GitHub repository URL does not match the reserved mapping.");
            }

            const timestamp = this.serverTimestamp();

            const mapping = {
                ...project.github,
                status: "ready",
                repositoryId,
                htmlUrl,
                defaultBranch,
                updatedAt: timestamp,
                lastError: null
            };

            transaction.update(projectRef, {
                github: mapping,
                updatedAt: timestamp
            });

            return mapping;
        });
    }

    async markFailed({ projectId, ownerUid, error } = {}) {
        if (!validateProjectId(projectId)) {
            throw new Error("Invalid project ID.");
        }

        const projectRef = this.projects.doc(projectId);

        return this.db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(projectRef);

            if (!snapshot.exists) {
                throw new Error("Website Builder project not found.");
            }

            const project = snapshot.data();

            if (project.ownerUid !== ownerUid) {
                throw new Error("Project access denied.");
            }

            if (!project.github || project.github.status !== "pending") {
                throw new Error("Project has no pending GitHub repository mapping.");
            }

            const timestamp = this.serverTimestamp();

            const safeMessage = typeof error === "string"
                ? error.slice(0, 500)
                : "GitHub repository provisioning failed.";

            const mapping = {
                ...project.github,
                status: "failed",
                updatedAt: timestamp,
                lastError: safeMessage
            };

            transaction.update(projectRef, {
                github: mapping,
                updatedAt: timestamp
            });

            return mapping;
        });
    }
}

module.exports = {
    FirestoreGitHubProjectMappingService
};
