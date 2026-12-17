"use strict";

const multer = require("multer");
const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const os = require("os");

const {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    ListObjectsV2Command,
    DeleteObjectsCommand
} = require("@aws-sdk/client-s3");

const STORAGE_ROOT = path.join(
    process.env.LOCALAPPDATA || os.tmpdir(),
    "AI Content Agent",
    "WebsiteBuilderStorage"
);

const MAX_FILE_SIZE = 50 * 1024 * 1024;

const ALLOWED_TYPES = {
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "image/webp": [".webp"],
    "image/gif": [".gif"],
    "video/mp4": [".mp4"],
    "video/webm": [".webm"],
    "video/quicktime": [".mov"]
};

const R2_VARIABLES = [
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
    "R2_ENDPOINT"
];

const hasAnyR2Variable = R2_VARIABLES.some(
    name => Boolean(process.env[name])
);

const isR2Configured = R2_VARIABLES.every(
    name => Boolean(process.env[name])
);

let r2Client = null;

function getR2Client() {
    if (!isR2Configured) {
        if (hasAnyR2Variable) {
            throw new Error("R2 configuration is incomplete.");
        }
        return null;
    }

    if (!r2Client) {
        const cleanR2Credential = (value) => String(value || "").replace(/\s+/g, "");
        r2Client = new S3Client({
            region: "auto",
            endpoint: (process.env.R2_ENDPOINT ||
                `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).trim(),
            credentials: {
                accessKeyId: cleanR2Credential(process.env.R2_ACCESS_KEY_ID),
                secretAccessKey: cleanR2Credential(process.env.R2_SECRET_ACCESS_KEY)
            }
        });
    }

    return r2Client;
}

function validateProject(uid, projectId) {
    if (
        typeof uid !== "string" ||
        !uid ||
        typeof projectId !== "string" ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)
    ) {
        throw new Error("Invalid storage owner or project ID.");
    }
}

function validateFilename(filename) {
    if (
        typeof filename !== "string" ||
        !/^[a-f0-9-]{36}\.(jpg|jpeg|png|webp|gif|mp4|webm|mov)$/i.test(filename)
    ) {
        throw new Error("Invalid asset filename.");
    }
}

function getUserStorageId(uid) {
    return crypto.createHash("sha256").update(uid).digest("hex");
}

function getProjectDirectory(uid, projectId) {
    validateProject(uid, projectId);

    return path.join(
        STORAGE_ROOT,
        getUserStorageId(uid),
        projectId
    );
}

function getSafeAssetPath(uid, projectId, filename) {
    validateFilename(filename);

    const directory = getProjectDirectory(uid, projectId);
    const fullPath = path.resolve(directory, filename);

    if (!fullPath.startsWith(path.resolve(directory) + path.sep)) {
        throw new Error("Invalid asset path.");
    }

    return fullPath;
}

function getAssetKey(uid, projectId, filename) {
    validateProject(uid, projectId);
    validateFilename(filename);

    return `users/${getUserStorageId(uid)}/websites/${projectId}/assets/${filename}`;
}

function getAssetMime(filename) {
    const extension = path.extname(filename).toLowerCase();

    const types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".mov": "video/quicktime"
    };

    return types[extension] || "application/octet-stream";
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: 1,
        fields: 5,
        parts: 6
    },
    fileFilter: function (req, file, callback) {
        const extensions = ALLOWED_TYPES[file.mimetype];
        const extension = path.extname(file.originalname).toLowerCase();

        if (!extensions || !extensions.includes(extension)) {
            return callback(
                new Error("Unsupported file type. Upload an allowed image or video.")
            );
        }

        callback(null, true);
    }
});

async function putAsset(uid, projectId, filename, buffer, mimeType) {
    validateProject(uid, projectId);
    validateFilename(filename);

    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_FILE_SIZE) {
        throw new Error("Invalid asset data or file size.");
    }

    const expectedMime = getAssetMime(filename);

    if (mimeType !== expectedMime || !Object.keys(ALLOWED_TYPES).includes(mimeType)) {
        throw new Error("Asset MIME type does not match its filename.");
    }

    const client = getR2Client();

    if (client) {
        await client.send(new PutObjectCommand({
            Bucket: process.env.R2_BUCKET_NAME,
            Key: getAssetKey(uid, projectId, filename),
            Body: buffer,
            ContentLength: buffer.length,
            ContentType: mimeType,
            CacheControl: "private, max-age=3600"
        }));

        return { storage: "r2", filename, size: buffer.length, mimeType };
    }

    const destination = getSafeAssetPath(uid, projectId, filename);
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    await fsp.writeFile(destination, buffer, { flag: "wx" });

    return { storage: "local", filename, size: buffer.length, mimeType };
}

async function getAsset(uid, projectId, filename) {
    validateProject(uid, projectId);
    validateFilename(filename);

    const client = getR2Client();

    if (client) {
        try {
            const result = await client.send(new GetObjectCommand({
                Bucket: process.env.R2_BUCKET_NAME,
                Key: getAssetKey(uid, projectId, filename)
            }));

            const chunks = [];
            let totalSize = 0;

            for await (const chunk of result.Body) {
                const part = Buffer.from(chunk);
                totalSize += part.length;

                if (totalSize > MAX_FILE_SIZE) {
                    throw new Error("Stored asset exceeds the maximum allowed size.");
                }

                chunks.push(part);
            }

            return {
                buffer: Buffer.concat(chunks),
                mimeType: result.ContentType || getAssetMime(filename),
                size: Number(result.ContentLength || 0),
                storage: "r2"
            };
        } catch (error) {
            const missing = error.name === "NoSuchKey" ||
                error.name === "NotFound" ||
                error.$metadata?.httpStatusCode === 404;

            if (!missing) throw error;
        }
    }

    const filePath = getSafeAssetPath(uid, projectId, filename);

    try {
        const buffer = await fsp.readFile(filePath);

        return {
            buffer,
            mimeType: getAssetMime(filename),
            size: buffer.length,
            storage: "local"
        };
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
}

async function listAssets(uid, projectId) {
    validateProject(uid, projectId);

    const assets = new Map();
    const client = getR2Client();

    if (client) {
        let continuationToken;

        do {
            const result = await client.send(new ListObjectsV2Command({
                Bucket: process.env.R2_BUCKET_NAME,
                Prefix: `users/${getUserStorageId(uid)}/websites/${projectId}/assets/`,
                ContinuationToken: continuationToken
            }));

            for (const object of result.Contents || []) {
                const filename = object.Key.split("/").pop();

                try {
                    validateFilename(filename);
                    assets.set(filename, {
                        filename,
                        mimeType: getAssetMime(filename),
                        size: Number(object.Size || 0),
                        storage: "r2"
                    });
                } catch {
                    // Ignore unexpected object names.
                }
            }

            continuationToken = result.NextContinuationToken;
        } while (continuationToken);
    }

    // Include older assets that are still present on local disk.
    const directory = getProjectDirectory(uid, projectId);

    try {
        const entries = await fsp.readdir(directory, { withFileTypes: true });

        for (const entry of entries) {
            if (!entry.isFile()) continue;

            try {
                validateFilename(entry.name);

                if (!assets.has(entry.name)) {
                    const stat = await fsp.stat(
                        getSafeAssetPath(uid, projectId, entry.name)
                    );

                    assets.set(entry.name, {
                        filename: entry.name,
                        mimeType: getAssetMime(entry.name),
                        size: stat.size,
                        storage: "local"
                    });
                }
            } catch {
                // Ignore invalid or inaccessible local files.
            }
        }
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }

    return Array.from(assets.values());
}

async function deleteProjectAssets(uid, projectId) {
    validateProject(uid, projectId);

    const client = getR2Client();

    if (client) {
        const prefix = `users/${getUserStorageId(uid)}/websites/${projectId}/assets/`;
        let continuationToken;

        do {
            const result = await client.send(new ListObjectsV2Command({
                Bucket: process.env.R2_BUCKET_NAME,
                Prefix: prefix,
                ContinuationToken: continuationToken
            }));

            const objects = (result.Contents || [])
                .filter(item => item.Key)
                .map(item => ({ Key: item.Key }));

            if (objects.length) {
                const deleteResult = await client.send(new DeleteObjectsCommand({
                    Bucket: process.env.R2_BUCKET_NAME,
                    Delete: {
                        Objects: objects,
                        Quiet: true
                    }
                }));

                if (deleteResult.Errors && deleteResult.Errors.length) {
                    throw new Error(
                        "Some R2 assets could not be deleted: " +
                        deleteResult.Errors.map(item => item.Key).join(", ")
                    );
                }
            }

            continuationToken = result.NextContinuationToken;
        } while (continuationToken);

        const verification = await client.send(new ListObjectsV2Command({
            Bucket: process.env.R2_BUCKET_NAME,
            Prefix: prefix,
            MaxKeys: 1
        }));

        if ((verification.Contents || []).length > 0) {
            throw new Error("R2 asset cleanup verification failed. Assets still exist.");
        }
    }

    const directory = getProjectDirectory(uid, projectId);
    await fsp.rm(directory, { recursive: true, force: true });
}
async function checkR2Connection() {
    const missingVariables = R2_VARIABLES.filter(
        name => !process.env[name]
    );

    if (missingVariables.length > 0) {
        return {
            configured: false,
            reachable: false,
            missingVariables
        };
    }

    try {
        const client = getR2Client();

        const result = await client.send(
            new ListObjectsV2Command({
                Bucket: process.env.R2_BUCKET_NAME,
                MaxKeys: 1
            })
        );

        return {
            configured: true,
            reachable: true,
            bucketName: process.env.R2_BUCKET_NAME,
            sampleObjectCount: (result.Contents || []).length
        };
    } catch (error) {
        return {
            configured: true,
            reachable: false,
            bucketName: process.env.R2_BUCKET_NAME,
            errorCode: String(error.name || error.Code || "R2_CHECK_FAILED").slice(0, 80)
        };
    }
}
module.exports = {
    STORAGE_ROOT,
    MAX_FILE_SIZE,
    upload,
    getProjectDirectory,
    getSafeAssetPath,
    deleteProjectAssets,
    putAsset,
    getAsset,
    listAssets,
    getAssetMime,
    isR2Configured,
    checkR2Connection
};
