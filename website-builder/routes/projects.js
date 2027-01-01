const express = require("express");
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { requireBuilderUser } = require("../middleware/auth");
const { validateWebsiteFilePath } = require("../services/file-policy");

const router = express.Router();
const db = getFirestore();
const projects = db.collection("websiteBuilderProjects");

router.use(requireBuilderUser);

function validProjectId(value) {
    return /^[a-f0-9-]{36}$/i.test(String(value || ""));
}

async function getOwnedProject(projectId, uid) {
    if (!validProjectId(projectId)) return null;

    const ref = projects.doc(projectId);
    const snapshot = await ref.get();

    if (!snapshot.exists) return null;

    const data = snapshot.data() || {};
    if (data.ownerUid !== uid) return null;

    return { ref, data };
}

// List only the signed-in user's projects.
router.get("/", async (req, res) => {
    try {
        const snapshot = await projects
            .where("ownerUid", "==", req.builderUser.uid)
            .get();

        const items = snapshot.docs.map(doc => ({
            id: doc.id,
            name: doc.data().name,
            description: doc.data().description || "",
            status: doc.data().status || "draft",
            fileCount: Number(doc.data().fileCount || 0),
            ownerAdminEnabled: doc.data().ownerAdminEnabled === true,
            ownerAdminEmail: doc.data().ownerAdminEmail || "",
            createdAt: doc.data().createdAt || null,
            updatedAt: doc.data().updatedAt || null
        }));

        items.sort((a, b) => {
            const at = a.updatedAt?.toMillis?.() || 0;
            const bt = b.updatedAt?.toMillis?.() || 0;
            return bt - at;
        });

        return res.json({ success: true, projects: items });
    } catch (error) {
        console.error("Website Builder list error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not load projects."
        });
    }
});

// Create a project owned by the verified Firebase user.
router.post("/", async (req, res) => {
    try {
        const name = String(req.body?.name || "").trim();
        const description = String(req.body?.description || "").trim();

        if (!name || name.length > 80) {
            return res.status(400).json({
                success: false,
                message: "Project name must contain 1 to 80 characters."
            });
        }

        if (description.length > 500) {
            return res.status(400).json({
                success: false,
                message: "Description must be 500 characters or fewer."
            });
        }

        const id = crypto.randomUUID();
        const now = FieldValue.serverTimestamp();

        await projects.doc(id).create({
            ownerUid: req.builderUser.uid,
            ownerEmail: req.builderUser.email,
            name,
            description,
            status: "draft",
            fileCount: 0,
            lastPrompt: "",
            createdAt: now,
            updatedAt: now,
            schemaVersion: 1
        });

        return res.status(201).json({
            success: true,
            project: {
                id,
                name,
                description,
                status: "draft"
            }
        });
    } catch (error) {
        console.error("Website Builder create error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not create project."
        });
    }
});

// Read one project, only if it belongs to the verified user.
router.get("/:projectId", async (req, res) => {
    try {
        const result = await getOwnedProject(
            req.params.projectId,
            req.builderUser.uid
        );

        if (!result) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        return res.json({
            success: true,
            project: {
                id: req.params.projectId,
                name: result.data.name,
                description: result.data.description || "",
                status: result.data.status || "draft",
                fileCount: Number(result.data.fileCount || 0),
                ownerAdminEnabled: result.data.ownerAdminEnabled === true,
                ownerAdminEmail: result.data.ownerAdminEmail || "",
                lastPrompt: result.data.lastPrompt || "",
                createdAt: result.data.createdAt || null,
                updatedAt: result.data.updatedAt || null
            }
        });
    } catch (error) {
        console.error("Website Builder read error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not load project."
        });
    }
});

// Rename or update the description of an owned project.
router.patch("/:projectId", async (req, res) => {
    try {
        const result = await getOwnedProject(
            req.params.projectId,
            req.builderUser.uid
        );

        if (!result) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        const updates = {};

        if (Object.prototype.hasOwnProperty.call(req.body || {}, "name")) {
            const name = String(req.body.name || "").trim();
            if (!name || name.length > 80) {
                return res.status(400).json({
                    success: false,
                    message: "Project name must contain 1 to 80 characters."
                });
            }
            updates.name = name;
        }

        if (Object.prototype.hasOwnProperty.call(req.body || {}, "description")) {
            const description = String(req.body.description || "").trim();
            if (description.length > 500) {
                return res.status(400).json({
                    success: false,
                    message: "Description must be 500 characters or fewer."
                });
            }
            updates.description = description;
        }

        if (!Object.keys(updates).length) {
            return res.status(400).json({
                success: false,
                message: "No valid project fields supplied."
            });
        }

        updates.updatedAt = FieldValue.serverTimestamp();
        await result.ref.update(updates);

        return res.json({
            success: true,
            project: { id: req.params.projectId, ...updates }
        });
    } catch (error) {
        console.error("Website Builder update error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not update project."
        });
    }
});


// Load saved website files and folders for an owned project.
router.get("/:projectId/files", async (req, res) => {
    try {
        const result = await getOwnedProject(req.params.projectId, req.builderUser.uid);
        if (!result) {
            return res.status(404).json({ success: false, message: "Project not found." });
        }

        const [fileSnapshot, folderSnapshot] = await Promise.all([
            result.ref.collection("files").get(),
            result.ref.collection("folders").get()
        ]);

        const files = fileSnapshot.docs.map(doc => ({
            path: doc.data().path,
            content: doc.data().content
        })).sort((a, b) => a.path.localeCompare(b.path));

        const folders = folderSnapshot.docs
            .map(doc => doc.data().path)
            .filter(Boolean)
            .sort((a, b) => a.localeCompare(b));

        return res.json({
            success: true,
            files,
            folders,
            prompt: result.data.lastPrompt || "",
            updatedAt: result.data.updatedAt || null
        });
    } catch (error) {
        console.error("Website Builder files read error:", error.message);
        return res.status(500).json({ success: false, message: "Could not load saved website files." });
    }
});

// Persist the exact generated/edited files only after explicit Apply & Save.
router.put("/:projectId/files", async (req, res) => {
    try {
        const result = await getOwnedProject(req.params.projectId, req.builderUser.uid);
        if (!result) {
            return res.status(404).json({ success: false, message: "Project not found." });
        }

        const files = req.body?.files;
        if (!Array.isArray(files) || files.length < 1 || files.length > 20) {
            return res.status(400).json({ success: false, message: "Provide between 1 and 20 website files." });
        }

        
        const crypto = require("crypto");
        const seen = new Set();
        let totalChars = 0;
        const normalized = [];

        for (const file of files) {
            const filePath = String(file?.path || "").replace(/\\/g, "/");
            const parts = filePath.split("/");
            const extension = require("path").posix.extname(filePath).toLowerCase();
            const content = String(file?.content ?? "");

            if (
                !filePath ||
                filePath.startsWith("/") ||
                /^[a-zA-Z]:/.test(filePath) ||
                parts.some(part => !part || part === "." || part === ".." || part.startsWith(".")) ||
                !validateWebsiteFilePath(filePath) ||
                /(^|\/)(node_modules|\.git|\.env)(\/|$)/i.test(filePath)
            ) {
                return res.status(400).json({ success: false, message: `Unsupported or unsafe file path: ${filePath.slice(0, 120)}` });
            }
            if (seen.has(filePath)) {
                return res.status(400).json({ success: false, message: `Duplicate file path: ${filePath}` });
            }
            if (!content.trim() || content.length > 90000) {
                return res.status(400).json({ success: false, message: `File is empty or too large: ${filePath}` });
            }

            seen.add(filePath);
            totalChars += content.length;
            normalized.push({
                id: crypto.createHash("sha256").update(filePath).digest("hex"),
                path: filePath,
                content
            });
        }

        if (!seen.has("index.html")) {
            return res.status(400).json({ success: false, message: "A website must include index.html." });
        }
        if (totalChars > 600000) {
            return res.status(413).json({ success: false, message: "Website files exceed the 600 KB text limit." });
        }

        const folders = req.body?.folders ?? [];
        if (!Array.isArray(folders) || folders.length > 100) {
            return res.status(400).json({ success: false, message: "Provide no more than 100 folders." });
        }

        const folderPaths = new Set();

        for (const value of folders) {
            const folderPath = String(value || "").replace(/\\/g, "/").trim();
            const parts = folderPath.split("/");

            if (
                !folderPath ||
                folderPath.length > 240 ||
                folderPath.startsWith("/") ||
                /^[a-zA-Z]:/.test(folderPath) ||
                parts.some(part => !part || part === "." || part === ".." || part.startsWith(".")) ||
                parts.some(part => /[<>:"|?*\x00-\x1f]/.test(part)) ||
                /(^|\/)(node_modules|\.git|\.env)(\/|$)/i.test(folderPath)
            ) {
                return res.status(400).json({ success: false, message: `Unsupported or unsafe folder path: ${folderPath.slice(0, 120)}` });
            }

            folderPaths.add(folderPath);
        }

        normalized.forEach(file => {
            const parts = file.path.split("/");
            let current = "";
            parts.slice(0, -1).forEach(part => {
                current = current ? `${current}/${part}` : part;
                folderPaths.add(current);
            });
        });

        if (folderPaths.size > 100) {
            return res.status(400).json({ success: false, message: "A project can contain no more than 100 folders." });
        }

        const foldersRef = result.ref.collection("folders");
        const filesRef = result.ref.collection("files");
        const [existingFiles, existingFolders] = await Promise.all([
            filesRef.get(),
            foldersRef.get()
        ]);
        const batch = db.batch();

        existingFiles.docs.forEach(doc => batch.delete(doc.ref));
        existingFolders.docs.forEach(doc => batch.delete(doc.ref));

        normalized.forEach(file => {
            batch.set(filesRef.doc(file.id), {
                path: file.path,
                content: file.content,
                updatedAt: FieldValue.serverTimestamp()
            });
        });

        folderPaths.forEach(folderPath => {
            const folderId = crypto.createHash("sha256").update(folderPath).digest("hex");
            batch.set(foldersRef.doc(folderId), {
                path: folderPath,
                updatedAt: FieldValue.serverTimestamp()
            });
        });

        batch.update(result.ref, {
            status: "generated",
            fileCount: normalized.length,
            folderCount: folderPaths.size,
            lastSavedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        });

        await batch.commit();

        return res.json({
            success: true,
            saved: true,
            fileCount: normalized.length,
            folderCount: folderPaths.size,
            folders: [...folderPaths].sort(),
            files: normalized.map(({ path }) => ({ path }))
        });
    } catch (error) {
        console.error("Website Builder files save error:", error.message);
        return res.status(500).json({ success: false, message: "Could not save website files." });
    }
});

module.exports = router;



