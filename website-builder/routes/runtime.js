const express = require("express");
const { requireBuilderUser } = require("../middleware/auth");
const {
    createRuntime,
    getRuntime
} = require("../services/runtime-registry");

function createRuntimeRouter({ orchestrator = null } = {}) {
    const router = express.Router();

    router.use(requireBuilderUser);

    function unavailable(res) {
        return res.status(503).json({
            success: false,
            message: "Runtime deployment service is not configured."
        });
    }

    async function runOperation(req, res, method) {
        if (!orchestrator || typeof orchestrator[method] !== "function") {
            return unavailable(res);
        }

        try {
            const runtime = await orchestrator[method]({
                projectId: req.params.projectId,
                ownerUid: req.builderUser.uid
            });

            return res.json({ success: true, runtime });
        } catch (error) {
            console.error(`Website Builder runtime ${method} error:`, error.message);
            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : `Runtime ${method} operation failed.`
            });
        }
    }

    // Create or load runtime metadata only. No cloud resource is created.
    router.post("/:projectId/runtime", async (req, res) => {
        try {
            const runtime = await createRuntime(
                req.params.projectId,
                req.builderUser.uid
            );

            if (!runtime) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            return res.json({ success: true, runtime });
        } catch (error) {
            console.error("Website Builder runtime create error:", error.message);
            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : "Could not create or load runtime."
            });
        }
    });

    // Read stored runtime metadata.
    router.get("/:projectId/runtime", async (req, res) => {
        try {
            const runtime = await getRuntime(
                req.params.projectId,
                req.builderUser.uid
            );

            if (!runtime) {
                return res.status(404).json({
                    success: false,
                    message: "Runtime not found."
                });
            }

            return res.json({ success: true, runtime });
        } catch (error) {
            console.error("Website Builder runtime read error:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not load runtime."
            });
        }
    });

    // Explicit user-triggered cloud operations.
    router.post("/:projectId/runtime/provision", (req, res) =>
        runOperation(req, res, "provision")
    );

    router.post("/:projectId/runtime/deploy", (req, res) =>
        runOperation(req, res, "deploy")
    );

    router.get("/:projectId/runtime/status", (req, res) =>
        runOperation(req, res, "getStatus")
    );

    router.post("/:projectId/runtime/stop", (req, res) =>
        runOperation(req, res, "stop")
    );

    return router;
}

const router = createRuntimeRouter();

module.exports = router;
module.exports.createRuntimeRouter = createRuntimeRouter;
