const express = require("express");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const archiver = require("archiver");
const unzipper = require("unzipper");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { requireBuilderUser } = require("../middleware/auth");
const { validateWebsiteFilePath } = require("../services/file-policy");

const router = express.Router();
const db = getFirestore();
const projects = db.collection("websiteBuilderProjects");

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 20;
const MAX_TOTAL_CHARS = 600000;
const MAX_FILE_CHARS = 90000;

const ASSET_MIME_BY_EXTENSION = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2"
};
const MAX_ASSETS = 20;
const MAX_ASSET_BYTES = 350 * 1024;
const MAX_PROJECT_ASSET_BYTES = 2 * 1024 * 1024;

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    fileFilter: (req, file, cb) => {
        if (!/\.zip$/i.test(file.originalname || "")) {
            return cb(new Error("Please upload a .zip file."));
        }
        cb(null, true);
    }
});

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

function safePath(input) {
    return validateWebsiteFilePath(input);
}

function validateZipAssetBuffer(buffer, ext) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) return false;
    if (ext === ".png") return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    if (ext === ".jpg" || ext === ".jpeg") return buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
    if (ext === ".webp") return buffer.length >= 12 && buffer.toString("ascii",0,4) === "RIFF" && buffer.toString("ascii",8,12) === "WEBP";
    if (ext === ".gif") return ["GIF87a", "GIF89a"].includes(buffer.toString("ascii",0,6));
    if (ext === ".woff") return buffer.length >= 4 && buffer.toString("ascii",0,4) === "wOFF";
    if (ext === ".woff2") return buffer.length >= 4 && buffer.toString("ascii",0,4) === "wOF2";
    if (ext === ".svg") {
        const text = buffer.toString("utf8");
        if (text.includes("\u0000") || !/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(text)) return false;
        return ![/<script\b/i, /<foreignObject\b/i, /<(?:iframe|object|embed)\b/i, /\son[\w:-]+\s*=/i, /javascript\s*:/i, /<!ENTITY|<!DOCTYPE/i, /@import\b/i, /url\s*\(/i, /expression\s*\(/i, /\b(?:href|xlink:href|src)\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|(?!(?:#))[^\s>]+)/i].some(pattern => pattern.test(text));
    }
    return false;
}

router.post("/:projectId/import-zip", (req, res) => {
    upload.single("file")(req, res, async error => {
        if (error) {
            return res.status(400).json({
                success: false,
                message: error.code === "LIMIT_FILE_SIZE"
                    ? "ZIP file exceeds the 10 MB upload limit."
                    : error.message
            });
        }

        try {
            const owned = await getOwnedProject(req.params.projectId, req.builderUser.uid);
            if (!owned) {
                return res.status(404).json({ success: false, message: "Project not found." });
            }
            if (!req.file) {
                return res.status(400).json({ success: false, message: "Choose a ZIP file." });
            }

            const directory = await unzipper.Open.buffer(req.file.buffer);
            if (!Array.isArray(directory.files) || directory.files.length > MAX_FILES + MAX_ASSETS + 10) {
                return res.status(400).json({ success: false, message: "ZIP contains too many entries." });
            }

            const extracted = [];
            let totalChars = 0;
            let expandedBytes = 0;

            for (const entry of directory.files) {
                if (entry.type === "Directory") continue;
                if (entry.type !== "File") {
                    throw new Error("ZIP contains an unsupported entry type.");
                }

                const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
                if (mode === 0o120000) {
                    throw new Error("Symbolic links are not allowed in ZIP files.");
                }

                const rawPath = String(entry.path || "").replace(/\\/g, "/");
                if (rawPath.endsWith("/")) continue;

                const declaredSize = Number(entry.uncompressedSize || 0);
                const compressedSize = Number(entry.compressedSize || 0);

                const entryExtension = path.extname(rawPath).toLowerCase();
                const entryLimit = ASSET_MIME_BY_EXTENSION[entryExtension] ? MAX_ASSET_BYTES : MAX_FILE_CHARS;
                expandedBytes += declaredSize;
                if (expandedBytes > 12 * 1024 * 1024) {
                    throw new Error("ZIP expands beyond the permitted total size.");
                }
                if (
                    declaredSize > entryLimit ||
                    (compressedSize > 0 && declaredSize / compressedSize > 100)
                ) {
                    throw new Error("ZIP contains an oversized or suspiciously compressed file.");
                }

                const contentBuffer = await entry.buffer();
                if (contentBuffer.length > entryLimit) {
                    throw new Error("A ZIP file entry exceeds the permitted size.");
                }

                extracted.push({ rawPath, contentBuffer });
            }

            if (!extracted.length || extracted.length > MAX_FILES + MAX_ASSETS) {
                return res.status(400).json({
                    success: false,
                    message: `ZIP must contain between 1 and ${MAX_FILES} supported website files.`
                });
            }

            // Support ZIPs created from a single enclosing project folder.
            const firstParts = extracted[0].rawPath.split("/");
            const rootName = firstParts[0];
            const hasRootIndex = extracted.some(item => item.rawPath === "index.html");

            const hasCommonRoot = !hasRootIndex &&
                firstParts.length > 1 &&
                extracted.every(item => item.rawPath.split("/")[0] === rootName) &&
                extracted.some(item => item.rawPath === `${rootName}/index.html`);

            const normalized = [];
            const normalizedAssets = [];
            let totalAssetBytes = 0;
            const seen = new Set();

            for (const item of extracted) {
                const candidate = hasCommonRoot
                    ? item.rawPath.split("/").slice(1).join("/")
                    : item.rawPath;

                const candidateKey = candidate.toLowerCase();
                if (seen.has(candidateKey)) throw new Error(`Duplicate file path: ${candidate}`);
                seen.add(candidateKey);

                if (candidate.startsWith("assets/")) {
                    const assetParts = candidate.split("/");
                    const name = assetParts[1] || "";
                    const ext = path.extname(name).toLowerCase();
                    const mimeType = ASSET_MIME_BY_EXTENSION[ext];
                    if (assetParts.length !== 2 || !name || name.startsWith(".") || name.length > 120 || /[\\/\u0000-\u001f\u007f<>:"|?*]/.test(name) || !mimeType) {
                        throw new Error(`Unsafe or unsupported asset path: ${candidate}`);
                    }
                    if (item.contentBuffer.length > MAX_ASSET_BYTES || !validateZipAssetBuffer(item.contentBuffer, ext)) {
                        throw new Error(`Asset is invalid or exceeds 350 KB: ${name}`);
                    }
                    totalAssetBytes += item.contentBuffer.length;
                    if (normalizedAssets.length >= MAX_ASSETS || totalAssetBytes > MAX_PROJECT_ASSET_BYTES) {
                        throw new Error("ZIP exceeds the project asset count or 2 MB asset limit.");
                    }
                    normalizedAssets.push({
                        id: crypto.createHash("sha256").update(name.toLowerCase()).digest("hex"),
                        name, mimeType, size: item.contentBuffer.length,
                        contentBase64: item.contentBuffer.toString("base64")
                    });
                    continue;
                }

                const filePath = safePath(candidate);
                if (!filePath) {
                    throw new Error(`Unsafe or unsupported ZIP path: ${candidate.slice(0, 120)}`);
                }
                let content;
                try {
                    content = new TextDecoder("utf-8", { fatal: true }).decode(item.contentBuffer);
                } catch {
                    throw new Error(`File is not valid UTF-8 text: ${filePath}`);
                }
                if (!content.trim() || content.includes("\u0000") || content.length > MAX_FILE_CHARS) {
                    throw new Error(`File is empty, binary, or too large: ${filePath}`);
                }

                totalChars += content.length;
                if (totalChars > MAX_TOTAL_CHARS) {
                    throw new Error("Imported website exceeds the 600 KB total text limit.");
                }

                if (normalized.length >= MAX_FILES) {
                    throw new Error(`ZIP contains more than ${MAX_FILES} text files.`);
                }
                normalized.push({
                    id: crypto.createHash("sha256").update(filePath).digest("hex"),
                    path: filePath,
                    content
                });
            }

            if (!normalized.some(file => file.path === "index.html")) {
                throw new Error("ZIP must contain index.html at its project root.");
            }

            const filesRef = owned.ref.collection("files");
            const assetsRef = owned.ref.collection("assets");
            const [existing, existingAssets] = await Promise.all([filesRef.get(), assetsRef.get()]);
            const batch = db.batch();

            existing.docs.forEach(doc => batch.delete(doc.ref));
            existingAssets.docs.forEach(doc => batch.delete(doc.ref));
            normalized.forEach(file => {
                batch.set(filesRef.doc(file.id), {
                    path: file.path,
                    content: file.content,
                    updatedAt: FieldValue.serverTimestamp()
                });
            });
            normalizedAssets.forEach(asset => {
                batch.set(assetsRef.doc(asset.id), {
                    name: asset.name, mimeType: asset.mimeType, size: asset.size,
                    contentBase64: asset.contentBase64,
                    updatedAt: FieldValue.serverTimestamp()
                });
            });

            batch.update(owned.ref, {
                status: "imported",
                fileCount: normalized.length,
                assetCount: normalizedAssets.length,
                assetBytes: totalAssetBytes,
                lastSavedAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            await batch.commit();

            return res.json({
                success: true,
                imported: true,
                fileCount: normalized.length,
                assetCount: normalizedAssets.length,
                files: normalized.map(file => ({ path: file.path })),
                assets: normalizedAssets.map(asset => ({ name: asset.name, size: asset.size }))
            });
        } catch (error) {
            console.error("Website Builder ZIP import error:", error.message);
            return res.status(400).json({ success: false, message: error.message || "Could not import ZIP." });
        }
    });
});

router.get("/:projectId/export-zip", async (req, res) => {
    try {
        const owned = await getOwnedProject(req.params.projectId, req.builderUser.uid);
        if (!owned) {
            return res.status(404).json({ success: false, message: "Project not found." });
        }

        const snapshot = await owned.ref.collection("files").get();
        const files = snapshot.docs.map(doc => ({
            path: doc.data().path,
            content: doc.data().content
        }));

        if (!files.length || !files.some(file => file.path === "index.html")) {
            return res.status(404).json({ success: false, message: "No saved website is available to export." });
        }

        for (const file of files) {
            if (!safePath(file.path) || typeof file.content !== "string") {
                return res.status(400).json({ success: false, message: "Saved project contains an invalid file." });
            }
        }

        const assetsSnapshot = await owned.ref.collection("assets").get();
        if (assetsSnapshot.size > MAX_ASSETS) {
            return res.status(400).json({ success: false, message: "Project asset count exceeds the export limit." });
        }

        const assets = [];
        let totalAssetBytes = 0;
        const usedArchivePaths = new Set(files.map(file => file.path));
        for (const doc of assetsSnapshot.docs) {
            const asset = doc.data() || {};
            const name = String(asset.name || "");
            const ext = path.extname(name).toLowerCase();
            if (
                !name || name.length > 120 || name.startsWith(".") ||
                name === "." || name === ".." || name.includes("/") || name.includes("\\") ||
                /[\u0000-\u001f\u007f<>:"|?*]/.test(name) ||
                ASSET_MIME_BY_EXTENSION[ext] !== asset.mimeType
            ) {
                return res.status(400).json({ success: false, message: "Saved project contains an invalid asset name or type." });
            }

            const buffer = Buffer.from(String(asset.contentBase64 || ""), "base64");
            if (
                !buffer.length || buffer.length !== Number(asset.size) ||
                buffer.length > MAX_ASSET_BYTES ||
                buffer.toString("base64") !== String(asset.contentBase64 || "")
            ) {
                return res.status(400).json({ success: false, message: `Saved asset failed integrity validation: ${name}` });
            }

            const archivePath = `assets/${name}`;
            if (usedArchivePaths.has(archivePath)) {
                return res.status(400).json({ success: false, message: `Duplicate ZIP path: ${archivePath}` });
            }
            usedArchivePaths.add(archivePath);
            totalAssetBytes += buffer.length;
            if (totalAssetBytes > MAX_PROJECT_ASSET_BYTES) {
                return res.status(400).json({ success: false, message: "Project assets exceed the 2 MB export limit." });
            }
            assets.push({ path: archivePath, buffer });
        }

        const safeName = String(owned.data.name || "website")
            .replace(/[^a-z0-9_-]+/gi, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 60) || "website";

        res.status(200);
        res.setHeader("Content-Type", "application/zip");
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}.zip"`);

        const archive = archiver("zip", { zlib: { level: 6 } });
        archive.on("error", error => {
            console.error("Website Builder ZIP export error:", error.message);
            if (!res.headersSent) res.status(500).end();
            else res.destroy(error);
        });

        archive.pipe(res);
        for (const file of files) archive.append(file.content, { name: file.path });
        for (const asset of assets) archive.append(asset.buffer, { name: asset.path });
        await archive.finalize();
    } catch (error) {
        console.error("Website Builder ZIP export request error:", error.message);
        if (!res.headersSent) {
            res.status(500).json({ success: false, message: "Could not export website ZIP." });
        }
    }
});

module.exports = router;




