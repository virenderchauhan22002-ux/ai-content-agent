const express = require("express");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { requireBuilderUser } = require("../middleware/auth");

const router = express.Router();
const db = getFirestore();
const projects = db.collection("websiteBuilderProjects");

const MAX_ASSET_BYTES = 350 * 1024;
const MAX_ASSETS = 20;
const MAX_PROJECT_ASSET_BYTES = 2 * 1024 * 1024;

const MIME_BY_EXTENSION = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2"
};

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_ASSET_BYTES,
        files: 1
    },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase();

        if (!Object.prototype.hasOwnProperty.call(MIME_BY_EXTENSION, ext)) {
            return cb(new Error("Unsupported asset type."));
        }

        cb(null, true);
    }
});

router.use(requireBuilderUser);

function validProjectId(value) {
    return /^[a-f0-9-]{36}$/i.test(String(value || ""));
}

function cleanFilename(value) {
    const raw = String(value || "");

    if (
        !raw ||
        raw.includes("/") ||
        raw.includes("\\") ||
        raw === "." ||
        raw === ".."
    ) {
        return null;
    }

    if (
        raw.startsWith(".") ||
        raw.length > 120 ||
        /[\u0000-\u001f\u007f]/.test(raw) ||
        /[<>:"|?*]/.test(raw)
    ) {
        return null;
    }

    return raw;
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

function detectAsset(buffer, ext) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return false;

    if (ext === ".png") {
        return buffer.length >= 8 &&
            buffer.subarray(0, 8).equals(
                Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
            );
    }

    if (ext === ".jpg" || ext === ".jpeg") {
        return buffer.length >= 3 &&
            buffer[0] === 0xff &&
            buffer[1] === 0xd8 &&
            buffer[2] === 0xff;
    }

    if (ext === ".webp") {
        return buffer.length >= 12 &&
            buffer.toString("ascii", 0, 4) === "RIFF" &&
            buffer.toString("ascii", 8, 12) === "WEBP";
    }

    if (ext === ".gif") {
        const signature = buffer.toString("ascii", 0, 6);
        return signature === "GIF87a" || signature === "GIF89a";
    }

    if (ext === ".woff") {
        return buffer.length >= 4 &&
            buffer.toString("ascii", 0, 4) === "wOFF";
    }

    if (ext === ".woff2") {
        return buffer.length >= 4 &&
            buffer.toString("ascii", 0, 4) === "wOF2";
    }

    if (ext === ".svg") {
        const text = buffer.toString("utf8");

        if (text.includes("\u0000")) return false;

        const hasSvgRoot =
            /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(text);

        if (!hasSvgRoot) return false;

        const unsafePatterns = [
            /<script\b/i,
            /<foreignObject\b/i,
            /<(?:iframe|object|embed)\b/i,
            /\son[\w:-]+\s*=/i,
            /javascript\s*:/i,
            /<!ENTITY|<!DOCTYPE/i,
            /@import\b/i,
            /url\s*\(/i,
            /expression\s*\(/i,
            /\b(?:href|xlink:href|src)\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|(?!(?:#))[^\\s>]+)/i
        ];

        return !unsafePatterns.some(pattern => pattern.test(text));
    }

    return false;
}

function assetDocumentId(filename) {
    return crypto.createHash("sha256")
        .update(filename.toLowerCase())
        .digest("hex");
}

// List metadata only; binary data is not included in the response.
router.get("/:projectId", async (req, res) => {
    try {
        const owned = await getOwnedProject(
            req.params.projectId,
            req.builderUser.uid
        );

        if (!owned) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        const snapshot = await owned.ref.collection("assets").get();

        const assets = snapshot.docs.map(doc => {
            const data = doc.data();

            return {
                id: doc.id,
                name: data.name,
                mimeType: data.mimeType,
                size: Number(data.size || 0),
                path: `assets/${data.name}`
            };
        }).sort((a, b) => a.name.localeCompare(b.name));

        return res.json({
            success: true,
            assets,
            assetCount: assets.length,
            totalBytes: assets.reduce((sum, item) => sum + item.size, 0)
        });
    } catch (error) {
        console.error("Website Builder asset list error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not load project assets."
        });
    }
});

// Upload one validated asset.
router.post("/:projectId", (req, res) => {
    upload.single("file")(req, res, async error => {
        if (error) {
            const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;

            return res.status(status).json({
                success: false,
                message: error.code === "LIMIT_FILE_SIZE"
                    ? "Asset exceeds the 350 KB per-file limit."
                    : error.message
            });
        }

        try {
            const owned = await getOwnedProject(
                req.params.projectId,
                req.builderUser.uid
            );

            if (!owned) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }

            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    message: "Choose an asset to upload."
                });
            }

            const name = cleanFilename(req.file.originalname);
            if (!name) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid asset filename."
                });
            }

            const ext = path.extname(name).toLowerCase();
            const mimeType = MIME_BY_EXTENSION[ext];
            const buffer = req.file.buffer;

            if (!detectAsset(buffer, ext)) {
                return res.status(400).json({
                    success: false,
                    message: "Asset content does not match its file type."
                });
            }

            const assetsRef = owned.ref.collection("assets");
            const assetId = assetDocumentId(name);
            const assetRef = assetsRef.doc(assetId);

            const transactionResult = await db.runTransaction(async transaction => {
                const projectSnapshot = await transaction.get(owned.ref);

                if (
                    !projectSnapshot.exists ||
                    projectSnapshot.data().ownerUid !== req.builderUser.uid
                ) {
                    return { ok: false, status: 404, message: "Project not found." };
                }

                const existing = await transaction.get(assetsRef);
                const existingAsset = existing.docs.find(doc => doc.id === assetId);

                const currentBytes = existing.docs.reduce(
                    (sum, doc) => sum + Number(doc.data().size || 0),
                    0
                );

                const nextCount = existing.size + (existingAsset ? 0 : 1);
                const nextBytes = currentBytes -
                    (existingAsset ? Number(existingAsset.data().size || 0) : 0) +
                    buffer.length;

                if (nextCount > MAX_ASSETS) {
                    return {
                        ok: false,
                        status: 413,
                        message: `A project can contain at most ${MAX_ASSETS} assets.`
                    };
                }

                if (nextBytes > MAX_PROJECT_ASSET_BYTES) {
                    return {
                        ok: false,
                        status: 413,
                        message: "Project assets exceed the 2 MB total limit."
                    };
                }

                transaction.set(assetRef, {
                    name,
                    mimeType,
                    size: buffer.length,
                    contentBase64: buffer.toString("base64"),
                    updatedAt: FieldValue.serverTimestamp()
                });

                transaction.update(owned.ref, {
                    assetCount: nextCount,
                    assetBytes: nextBytes,
                    updatedAt: FieldValue.serverTimestamp()
                });

                return { ok: true, assetCount: nextCount, totalBytes: nextBytes };
            });

            if (!transactionResult.ok) {
                return res.status(transactionResult.status).json({
                    success: false,
                    message: transactionResult.message
                });
            }

            const nextCount = transactionResult.assetCount;
            const nextBytes = transactionResult.totalBytes;

            return res.status(201).json({
                success: true,
                uploaded: true,
                asset: {
                    id: assetId,
                    name,
                    mimeType,
                    size: buffer.length,
                    path: `assets/${name}`
                },
                assetCount: nextCount,
                totalBytes: nextBytes
            });
        } catch (error) {
            console.error("Website Builder asset upload error:", error.message);

            return res.status(500).json({
                success: false,
                message: "Could not upload asset."
            });
        }
    });
});

// Serve a saved asset only to its authenticated project owner.
router.get("/:projectId/:assetId/content", async (req, res) => {
    try {
        const owned = await getOwnedProject(
            req.params.projectId,
            req.builderUser.uid
        );

        if (!owned || !/^[a-f0-9]{64}$/.test(req.params.assetId)) {
            return res.status(404).json({
                success: false,
                message: "Asset not found."
            });
        }

        const doc = await owned.ref
            .collection("assets")
            .doc(req.params.assetId)
            .get();

        if (!doc.exists) {
            return res.status(404).json({
                success: false,
                message: "Asset not found."
            });
        }

        const data = doc.data() || {};
        const buffer = Buffer.from(data.contentBase64 || "", "base64");

        if (
            !buffer.length ||
            buffer.length !== Number(data.size) ||
            buffer.length > MAX_ASSET_BYTES ||
            MIME_BY_EXTENSION[path.extname(data.name || "").toLowerCase()] !== data.mimeType
        ) {
            return res.status(400).json({
                success: false,
                message: "Saved asset failed integrity validation."
            });
        }

        res.setHeader("Content-Type", data.mimeType);
        res.setHeader("Content-Length", buffer.length);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");

        return res.send(buffer);
    } catch (error) {
        console.error("Website Builder asset read error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not read asset."
        });
    }
});

// Delete one asset owned by the signed-in user.
router.delete("/:projectId/:assetId", async (req, res) => {
    try {
        const owned = await getOwnedProject(
            req.params.projectId,
            req.builderUser.uid
        );

        if (!owned || !/^[a-f0-9]{64}$/.test(req.params.assetId)) {
            return res.status(404).json({
                success: false,
                message: "Asset not found."
            });
        }

        const assetRef = owned.ref
            .collection("assets")
            .doc(req.params.assetId);

        const transactionResult = await db.runTransaction(async transaction => {
            const projectSnapshot = await transaction.get(owned.ref);

            if (
                !projectSnapshot.exists ||
                projectSnapshot.data().ownerUid !== req.builderUser.uid
            ) {
                return { ok: false, status: 404, message: "Asset not found." };
            }

            const assetSnapshot = await transaction.get(assetRef);

            if (!assetSnapshot.exists) {
                return { ok: false, status: 404, message: "Asset not found." };
            }

            const assetsRef = owned.ref.collection("assets");
            const allAssets = await transaction.get(assetsRef);

            const nextCount = allAssets.size - 1;
            const nextBytes = allAssets.docs.reduce(
                (sum, doc) => doc.id === req.params.assetId
                    ? sum
                    : sum + Number(doc.data().size || 0),
                0
            );

            transaction.delete(assetRef);
            transaction.update(owned.ref, {
                assetCount: nextCount,
                assetBytes: nextBytes,
                updatedAt: FieldValue.serverTimestamp()
            });

            return {
                ok: true,
                assetCount: nextCount,
                totalBytes: nextBytes
            };
        });

        if (!transactionResult.ok) {
            return res.status(transactionResult.status).json({
                success: false,
                message: transactionResult.message
            });
        }

        const nextCount = transactionResult.assetCount;
        const nextBytes = transactionResult.totalBytes;
        return res.json({
            success: true,
            deleted: true,
            assetCount: nextCount,
            totalBytes: nextBytes
        });
    } catch (error) {
        console.error("Website Builder asset delete error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not delete asset."
        });
    }
});

module.exports = router;




