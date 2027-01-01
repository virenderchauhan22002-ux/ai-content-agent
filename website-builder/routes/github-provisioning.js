const express = require("express");
const { requireBuilderUser } = require("../middleware/auth");

function createGitHubProvisioningRouter({ provisioningService, projects }) {
    if (
        !provisioningService ||
        typeof provisioningService.provisionProject !== "function"
    ) {
        throw new TypeError("A valid GitHub provisioning service is required.");
    }

    if (!projects || typeof projects.doc !== "function") {
        throw new TypeError("A Firestore projects collection is required.");
    }

    const router = express.Router();

    router.use(requireBuilderUser);

    router.post("/:projectId/github/provision", async (req, res) => {
        try {
            const projectId = req.params.projectId;

            if (!/^[a-f0-9-]{36}$/i.test(String(projectId || ""))) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid project ID."
                });
            }

            const projectSnapshot = await projects.doc(projectId).get();

            if (!projectSnapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            const project = projectSnapshot.data() || {};

            if (project.ownerUid !== req.builderUser.uid) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            const result = await provisioningService.provisionProject({
                projectId,
                ownerUid: req.builderUser.uid
            });

            return res.json({
                success: true,
                repository: {
                    status: result.mapping.status,
                    owner: result.mapping.owner,
                    name: result.mapping.repository,
                    url: result.mapping.htmlUrl,
                    defaultBranch: result.mapping.defaultBranch
                },
                created: result.created,
                reused: result.reused
            });
        } catch (error) {
            console.error(
                "GitHub repository provisioning error:",
                String(error.message || "Unknown error").slice(0, 300)
            );

            const statusCode = error.statusCode === 503 ? 503 : 502;

            return res.status(statusCode).json({
                success: false,
                message: statusCode === 503
                    ? "GitHub provisioning is not configured yet."
                    : "GitHub repository provisioning failed. You can retry."
            });
        }
    });

    return router;
}

module.exports = { createGitHubProvisioningRouter };

