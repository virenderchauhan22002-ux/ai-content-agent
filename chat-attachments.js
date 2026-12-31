const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const os = require("os");

const { getAuth } = require("firebase-admin/auth");
const unzipper = require("unzipper");

const router = express.Router();
const firebaseAuth = getAuth();

const MAX_FILES = 10;
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MAX_CODE_FILE_SIZE = 200 * 1024;
const MAX_CODE_TOTAL_SIZE = 500 * 1024;

const CODE_EXTENSIONS = new Set([
    ".txt", ".md", ".html", ".htm", ".css", ".js",
    ".json", ".xml", ".csv", ".ts", ".tsx", ".jsx",
    ".py", ".java", ".cs", ".go", ".rs", ".php",
    ".sql", ".yaml", ".yml", ".toml", ".sh", ".ps1"
]);

function isSafeCodeTextFile(file) {
    const extension = path.extname(file.originalname).toLowerCase();

    if (!CODE_EXTENSIONS.has(extension)) return false;
    if (!file.buffer || file.buffer.length === 0) return false;
    if (file.buffer.length > MAX_CODE_FILE_SIZE) {
        throw new Error("Code/text files must be 200 KB or smaller: " + file.originalname);
    }

    if (file.buffer.includes(0)) {
        throw new Error("Binary content is not allowed in code/text attachments: " + file.originalname);
    }

    try {
        new TextDecoder("utf-8", { fatal: true }).decode(file.buffer);
    } catch {
        throw new Error("Code/text attachment must contain valid UTF-8 text: " + file.originalname);
    }

    return true;
}
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_EXPANDED_SIZE = 100 * 1024 * 1024;

const STORAGE_ROOT = path.join(
    process.env.LOCALAPPDATA || os.tmpdir(),
    "AI Content Agent",
    "ChatAttachments"
);

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: MAX_FILES
    }
});

function requireFirebaseUser(req, res, next) {
    const authorization = req.headers.authorization || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);

    if (!match) {
        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });
    }

    firebaseAuth.verifyIdToken(match[1])
        .then(decodedToken => {
            req.user = decodedToken;
            next();
        })
        .catch(() => {
            res.status(401).json({
                success: false,
                message: "Invalid or expired login session."
            });
        });
}

function getFileType(file) {
    const name = file.originalname.toLowerCase();
    const mime = file.mimetype.toLowerCase();
    const data = file.buffer;

    if (
        mime === "image/jpeg" &&
        /\.(jpg|jpeg)$/.test(name) &&
        data.length >= 3 &&
        data[0] === 0xFF &&
        data[1] === 0xD8 &&
        data[2] === 0xFF
    ) return "image";

    if (
        mime === "image/png" &&
        name.endsWith(".png") &&
        data.subarray(0, 8).equals(
            Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
        )
    ) return "image";

    if (
        mime === "image/gif" &&
        /\.(gif)$/.test(name) &&
        ["GIF87a", "GIF89a"].includes(data.toString("ascii", 0, 6))
    ) return "image";

    if (
        mime === "image/webp" &&
        name.endsWith(".webp") &&
        data.toString("ascii", 0, 4) === "RIFF" &&
        data.toString("ascii", 8, 12) === "WEBP"
    ) return "image";

    if (
        ["video/mp4", "video/quicktime"].includes(mime) &&
        /\.(mp4|mov)$/.test(name) &&
        data.length >= 12 &&
        data.toString("ascii", 4, 8) === "ftyp"
    ) return "video";

    if (
        mime === "video/webm" &&
        name.endsWith(".webm") &&
        data.length >= 4 &&
        data.subarray(0, 4).equals(
            Buffer.from([0x1A, 0x45, 0xDF, 0xA3])
        )
    ) return "video";

    if (
        ["application/zip", "application/x-zip-compressed"].includes(mime) &&
        name.endsWith(".zip") &&
        data.length >= 4 &&
        data[0] === 0x50 &&
        data[1] === 0x4B &&
        [0x03, 0x05, 0x07].includes(data[2]) &&
        [0x04, 0x06, 0x08].includes(data[3])
    ) return "zip";

    if (isSafeCodeTextFile(file)) return "code";

    return null;
}

async function validateZip(buffer) {
    const directory = await unzipper.Open.buffer(buffer);

    if (directory.files.length > MAX_ZIP_ENTRIES) {
        throw new Error("ZIP contains too many entries.");
    }

    let expandedSize = 0;

    for (const entry of directory.files) {
        const entryName = String(entry.path || "").replace(/\\/g, "/");
        const parts = entryName.split("/");
        const vars = entry;

        if (
            !entryName ||
            entryName.startsWith("/") ||
            /^[a-zA-Z]:/.test(entryName) ||
            parts.includes("..") ||
            entryName.includes("\0") ||
            /[\x00-\x1F]/.test(entryName)
        ) {
            throw new Error("ZIP contains an unsafe file path.");
        }

        // Reject encrypted ZIP entries.
        const flags = Number(vars.flags || 0);

        if (flags & 0x0001) {
            throw new Error("Encrypted ZIP files are not supported.");
        }

        const compressedSize = Number(vars.compressedSize);
        const uncompressedSize = Number(vars.uncompressedSize);

        if (
            !Number.isSafeInteger(compressedSize) ||
            !Number.isSafeInteger(uncompressedSize) ||
            compressedSize < 0 ||
            uncompressedSize < 0
        ) {
            throw new Error("ZIP contains invalid file size metadata.");
        }

        expandedSize += uncompressedSize;

        if (expandedSize > MAX_ZIP_EXPANDED_SIZE) {
            throw new Error("ZIP expanded size exceeds the limit.");
        }

        // Limit extreme compression ratios.
        if (
            uncompressedSize > 0 &&
            (
                compressedSize === 0 ||
                uncompressedSize / compressedSize > 200
            )
        ) {
            throw new Error("ZIP contains a suspicious compression ratio.");
        }

        // Reject Unix symbolic links and special files.
        const platform = Number(vars.versionMadeBy || 0) >>> 8;
        const externalAttributes = Number(vars.externalFileAttributes || 0) >>> 0;

        if (platform === 3) {
            const unixMode = (externalAttributes >>> 16) & 0xFFFF;
            const fileType = unixMode & 0xF000;

            if (
                fileType !== 0 &&
                fileType !== 0x8000 &&
                fileType !== 0x4000
            ) {
                throw new Error("ZIP contains an unsupported special file.");
            }
        }
    }
}

function getUserDirectory(uid) {
    const userHash = crypto
        .createHash("sha256")
        .update(uid)
        .digest("hex");

    return path.join(STORAGE_ROOT, userHash);
}

function getAttachmentMetadataPath(uid, attachmentId) {
    if (
        typeof attachmentId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attachmentId)
    ) {
        throw new Error("Invalid attachment ID.");
    }

    return path.join(
        getUserDirectory(uid),
        attachmentId + ".json"
    );
}

async function saveAttachmentMetadata(uid, metadata) {
    const metadataPath = getAttachmentMetadataPath(
        uid,
        metadata.attachmentId
    );

    const temporaryPath = metadataPath + "." + crypto.randomUUID() + ".tmp";

    try {
        await fs.promises.writeFile(
            temporaryPath,
            JSON.stringify(metadata, null, 2),
            { flag: "wx", mode: 0o600 }
        );

        await fs.promises.rename(temporaryPath, metadataPath);
    } catch (error) {
        await fs.promises.unlink(temporaryPath).catch(() => {});
        throw error;
    }
}

router.post(
    "/upload",
    requireFirebaseUser,
    (req, res, next) => {
        upload.array("files", MAX_FILES)(req, res, error => {
            if (!error) return next();

            const tooLarge = error.code === "LIMIT_FILE_SIZE";
            const tooMany = error.code === "LIMIT_FILE_COUNT";

            return res.status(tooLarge || tooMany ? 400 : 400).json({
                success: false,
                message: tooLarge
                    ? "Each file must be 25 MB or smaller."
                    : tooMany
                        ? "Maximum 10 files allowed."
                        : "File upload rejected."
            });
        });
    },
    async (req, res) => {
        const savedFiles = [];

        try {
            if (!req.files || req.files.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "No files received."
                });
            }

            const userDirectory = getUserDirectory(req.user.uid);
            await fs.promises.mkdir(userDirectory, { recursive: true });

            let totalCodeBytes = 0;

            for (const file of req.files) {
                const type = getFileType(file);

                if (!type) {
                    throw new Error(
                        "Unsupported file or invalid file contents: " +
                        file.originalname
                    );
                }

                if (type === "code") {
                    totalCodeBytes += file.buffer.length;

                    if (totalCodeBytes > MAX_CODE_TOTAL_SIZE) {
                        throw new Error("Combined code/text attachments must not exceed 500 KB.");
                    }
                }

                if (type === "zip") {
                    await validateZip(file.buffer);
                }

                const attachmentId = crypto.randomUUID();
                const storedName = attachmentId + ".bin";
                const storedPath = path.join(userDirectory, storedName);

                await fs.promises.writeFile(
                    storedPath,
                    file.buffer,
                    { flag: "wx" }
                );

                const metadata = {
                    attachmentId,
                    ownerHash: crypto
                        .createHash("sha256")
                        .update(req.user.uid)
                        .digest("hex"),
                    storedName,
                    originalName: path.basename(file.originalname),
                    mimeType: file.mimetype,
                    type,
                    size: file.size,
                    sha256: crypto
                        .createHash("sha256")
                        .update(file.buffer)
                        .digest("hex"),
                    createdAt: new Date().toISOString()
                };

                const metadataPath = getAttachmentMetadataPath(
                    req.user.uid,
                    attachmentId
                );

                savedFiles.push({
                    attachmentId,
                    storedName,
                    storedPath,
                    metadataPath,
                    ...metadata
                });

                await saveAttachmentMetadata(req.user.uid, metadata);
            }

            return res.status(201).json({
                success: true,
                files: savedFiles.map(file => ({
                    attachmentId: file.attachmentId,
                    name: file.originalName,
                    mimeType: file.mimeType,
                    type: file.type,
                    size: file.size
                }))
            });

        } catch (error) {
            await Promise.all(
                savedFiles.flatMap(file => [
                    fs.promises.unlink(file.storedPath).catch(() => {}),
                    fs.promises.unlink(file.metadataPath).catch(() => {})
                ])
            );

            return res.status(400).json({
                success: false,
                message: error.message || "Attachment upload failed."
            });
        }
    }
);



async function getOwnedAttachment(uid, attachmentId) {
    if (
        typeof attachmentId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attachmentId)
    ) {
        const error = new Error("Invalid attachment ID.");
        error.statusCode = 400;
        throw error;
    }

    const metadataPath = getAttachmentMetadataPath(uid, attachmentId);
    const metadataText = await fs.promises.readFile(metadataPath, "utf8");
    const metadata = JSON.parse(metadataText);

    const expectedOwnerHash = crypto
        .createHash("sha256")
        .update(uid)
        .digest("hex");

    if (
        metadata.attachmentId !== attachmentId ||
        typeof metadata.ownerHash !== "string" ||
        !/^[a-f0-9]{64}$/i.test(metadata.ownerHash) ||
        !crypto.timingSafeEqual(
            Buffer.from(metadata.ownerHash, "hex"),
            Buffer.from(expectedOwnerHash, "hex")
        ) ||
        metadata.storedName !== attachmentId + ".bin"
    ) {
        const error = new Error("Attachment not found.");
        error.statusCode = 404;
        throw error;
    }

    const storedPath = path.join(
        getUserDirectory(uid),
        attachmentId + ".bin"
    );

    const fileBuffer = await fs.promises.readFile(storedPath);

    const maxAllowedSize = metadata.type === "code"
        ? MAX_CODE_FILE_SIZE
        : MAX_FILE_SIZE;

    if (
        !Number.isSafeInteger(metadata.size) ||
        metadata.size < 0 ||
        fileBuffer.length !== metadata.size ||
        fileBuffer.length > maxAllowedSize
    ) {
        const error = new Error("Attachment integrity check failed.");
        error.statusCode = 409;
        throw error;
    }

    const actualHash = crypto
        .createHash("sha256")
        .update(fileBuffer)
        .digest("hex");

    if (
        typeof metadata.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/i.test(metadata.sha256) ||
        !crypto.timingSafeEqual(
            Buffer.from(actualHash, "hex"),
            Buffer.from(metadata.sha256, "hex")
        )
    ) {
        const error = new Error("Attachment integrity check failed.");
        error.statusCode = 409;
        throw error;
    }

    return { metadata, fileBuffer };
}

router.get("/:attachmentId", requireFirebaseUser, async (req, res) => {
    try {
        const { metadata, fileBuffer } = await getOwnedAttachment(
            req.user.uid,
            req.params.attachmentId
        );

        res.setHeader(
            "Content-Type",
            metadata.mimeType || "application/octet-stream"
        );
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Disposition", "attachment");

        return res.status(200).send(fileBuffer);
    } catch (error) {
        if (error.code === "ENOENT" || error.statusCode === 404) {
            return res.status(404).json({
                success: false,
                message: "Attachment not found."
            });
        }

        if (error.statusCode === 400 || error.statusCode === 409) {
            return res.status(error.statusCode).json({
                success: false,
                message: error.message
            });
        }

        console.error("Attachment retrieval error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve attachment."
        });
    }
});

router.getOwnedAttachment = getOwnedAttachment;

module.exports = router;
