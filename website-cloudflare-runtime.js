"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");

const API_BASE = "https://api.cloudflare.com/client/v4";

function getConfig() {
    const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
    const apiToken = String(process.env.CLOUDFLARE_API_TOKEN || "").trim();

    if (!accountId || !apiToken) {
        throw new Error("CLOUDFLARE_CONFIGURATION_MISSING");
    }

    return { accountId, apiToken };
}

function getResourceNames(projectId) {
    if (
        typeof projectId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(projectId)
    ) {
        throw new Error("INVALID_WEBSITE_PROJECT_ID");
    }

    const suffix = projectId.replace(/-/g, "").toLowerCase();

    return {
        databaseName: `aica_site_${suffix}`,
        workerName: `aica-site-${suffix}`
    };
}

async function cfRequest(path, options = {}) {
    const { accountId, apiToken } = getConfig();

    const response = await fetch(
        `${API_BASE}/accounts/${accountId}${path}`,
        {
            ...options,
            headers: {
                Authorization: `Bearer ${apiToken}`,
                ...(options.headers || {})
            }
        }
    );

    let payload;

    try {
        payload = await response.json();
    } catch {
        throw new Error("CLOUDFLARE_INVALID_RESPONSE");
    }

    if (!response.ok || payload.success !== true) {
        const messages = Array.isArray(payload.errors)
            ? payload.errors.map(item => item.message).join("; ")
            : "";

        throw new Error(
            `CLOUDFLARE_API_ERROR_${response.status}: ${messages || "Request failed"}`
        );
    }

    return payload.result;
}

async function executeOwnerAdminQuery(databaseId, sql, params = []) {
    if (
        typeof databaseId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(databaseId)
    ) throw new Error("INVALID_OWNER_ADMIN_DATABASE_ID");

    if (
        typeof sql !== "string" ||
        sql.length > 5000 ||
        !/^(SELECT|INSERT|UPDATE|DELETE)\b/i.test(sql.trim()) ||
        /;\s*\S/.test(sql.trim()) ||
        !/\baica_(site_owner|owner_otps|owner_sessions|owner_rate_limits)\b/i.test(sql) ||
        !Array.isArray(params) ||
        params.length > 30
    ) throw new Error("INVALID_OWNER_ADMIN_QUERY");

    const result = await cfRequest(
        `/d1/database/${encodeURIComponent(databaseId)}/query`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sql, params })
        }
    );

    if (!Array.isArray(result) || result[0]?.success !== true) {
        throw new Error("OWNER_ADMIN_D1_QUERY_FAILED");
    }

    return {
        results: result[0].results || [],
        meta: result[0].meta || null
    };
}
async function findDatabase(databaseName) {
    const result = await cfRequest(
        `/d1/database?name=${encodeURIComponent(databaseName)}&per_page=10000`
    );

    if (!Array.isArray(result)) {
        throw new Error("D1_DATABASE_LIST_UNAVAILABLE");
    }

    return result.find(item => item.name === databaseName) || null;
}

async function listWorkerScripts() {
    const result = await cfRequest("/workers/scripts");

    if (!Array.isArray(result)) {
        throw new Error("CLOUDFLARE_WORKER_LIST_UNAVAILABLE");
    }

    return result;
}

async function getWorkersSubdomain() {
    const result = await cfRequest("/workers/subdomain");

    if (!result || !result.subdomain) {
        throw new Error("CLOUDFLARE_WORKERS_SUBDOMAIN_NOT_CONFIGURED");
    }

    return result.subdomain;
}

function validateSafeDatabaseSchema(schema) {
    if (typeof schema !== "string" || !schema.trim() || schema.length > 300 * 1024) {
        throw new Error("D1 schema is empty or exceeds the 300KB limit.");
    }

    const statements = [];
    let current = "";
    let quote = null;
    let lineComment = false;
    let blockComment = false;

    for (let i = 0; i < schema.length; i++) {
        const ch = schema[i];
        const next = schema[i + 1];

        if (lineComment) {
            if (ch === "\n") {
                lineComment = false;
                current += " ";
            }
            continue;
        }

        if (blockComment) {
            if (ch === "*" && next === "/") {
                blockComment = false;
                i++;
            }
            continue;
        }

        if (!quote && ch === "-" && next === "-") {
            lineComment = true;
            i++;
            continue;
        }

        if (!quote && ch === "/" && next === "*") {
            blockComment = true;
            i++;
            continue;
        }

        if (quote) {
            current += ch;

            if (ch === quote) {
                if (next === quote) {
                    current += next;
                    i++;
                } else {
                    quote = null;
                }

            }
            continue;
        }

        if (ch === "'" || ch === '"' || ch === "`") {
            quote = ch;
            current += ch;
            continue;
        }

        if (ch === "[") {
            quote = "]";
            current += ch;
            continue;
        }

        if (ch === ";") {
            if (current.trim()) statements.push(current.trim());
            current = "";
            continue;
        }

        current += ch;
    }

    if (quote || blockComment) {
        throw new Error("INVALID_DATABASE_SCHEMA_SYNTAX");
    }

    if (current.trim()) statements.push(current.trim());

    if (!statements.length || statements.length > 100) {
        throw new Error("INVALID_DATABASE_SCHEMA_STATEMENTS");
    }

    for (const statement of statements) {
        if (!/^CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)\b/i.test(statement)) {
            throw new Error("UNSAFE_DATABASE_SCHEMA_STATEMENT");
        }
    }

    return true;
}
function generateDatabaseSchema(model) {
    const exactKeys = (value, keys) =>
        value && typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value).length === keys.length &&
        Object.keys(value).every(key => keys.includes(key));

    const reserved = new Set([
        "users", "sessions", "sqlitesequence", "schemamigrations",
        "id", "ownerid", "createdat", "updatedat",
        "role", "permissions", "passwordhash", "passwordsalt",
        "tokenhash", "sessionid",
        "aicausers", "aicasessions", "aicaratelimits", "aicasiteowner", "aicaownerotps", "aicaownersessions", "aicaownerratelimits"
    ]);

    const isReserved = name =>
        reserved.has(String(name).toLowerCase().replace(/[^a-z0-9]/g, ""));

    const types = {
        string: "TEXT",
        number: "REAL",
        boolean: "INTEGER",
        date: "TEXT",
        json: "TEXT"
    };

    const identifier = /^[a-z][a-z0-9_]{0,39}$/;

    if (
        !exactKeys(model, ["version", "tables"]) ||
        model.version !== 1 ||
        !Array.isArray(model.tables) ||
        model.tables.length < 1 ||
        model.tables.length > 30
    ) {
        throw new Error("INVALID_APPLICATION_DATA_MODEL");
    }

    const tableNames = new Set();
    const statements = [
        `CREATE TABLE "aica_users" (
            "id" TEXT PRIMARY KEY NOT NULL,
            "firebase_uid" TEXT NOT NULL UNIQUE,
            "email" TEXT NOT NULL COLLATE NOCASE UNIQUE,
            "role" TEXT NOT NULL DEFAULT 'user'
                CHECK ("role" IN ('user', 'admin')),
            "created_at" TEXT NOT NULL,
            "updated_at" TEXT NOT NULL
        );`,
        `CREATE TABLE "aica_sessions" (
            "id" TEXT PRIMARY KEY NOT NULL,
            "user_id" TEXT NOT NULL REFERENCES "aica_users"("id") ON DELETE CASCADE,
            "token_hash" TEXT NOT NULL UNIQUE,
            "expires_at" TEXT NOT NULL,
            "created_at" TEXT NOT NULL
        );`,
        `CREATE INDEX "idx_aica_sessions_user_id" ON "aica_sessions" ("user_id");`,
        `CREATE INDEX "idx_aica_sessions_expires_at" ON "aica_sessions" ("expires_at");`,
        `CREATE TABLE "aica_rate_limits" (
            "identifier_hash" TEXT PRIMARY KEY NOT NULL,
            "window_started_at" TEXT NOT NULL,
            "attempts" INTEGER NOT NULL CHECK ("attempts" >= 0),
            "updated_at" TEXT NOT NULL
        );`,
        `CREATE INDEX "idx_aica_rate_limits_updated_at" ON "aica_rate_limits" ("updated_at");`,
        `CREATE TABLE "aica_site_owner" (
            "id" TEXT PRIMARY KEY NOT NULL CHECK ("id" = 'owner'),
            "admin_id" TEXT NOT NULL COLLATE NOCASE UNIQUE,
            "email" TEXT NOT NULL COLLATE NOCASE UNIQUE,
            "password_hash" TEXT NOT NULL,
            "password_salt" TEXT NOT NULL,
            "password_iterations" INTEGER NOT NULL CHECK ("password_iterations" BETWEEN 100000 AND 1000000),
            "must_change_password" INTEGER NOT NULL CHECK ("must_change_password" IN (0, 1)),
            "temporary_password_expires_at" TEXT,
            "activated_at" TEXT NOT NULL,
            "created_at" TEXT NOT NULL,
            "updated_at" TEXT NOT NULL
        );`,
        `CREATE TABLE "aica_owner_otps" (
            "id" TEXT PRIMARY KEY NOT NULL CHECK ("id" = 'owner'),
            "purpose" TEXT NOT NULL CHECK ("purpose" IN ('activation', 'recovery')),
            "email" TEXT NOT NULL COLLATE NOCASE,
            "otp_hash" TEXT NOT NULL,
            "expires_at" TEXT NOT NULL,
            "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 5),
            "resend_after" TEXT NOT NULL,
            "created_at" TEXT NOT NULL,
            "updated_at" TEXT NOT NULL
        );`,
        `CREATE INDEX "idx_aica_owner_otps_expires_at" ON "aica_owner_otps" ("expires_at");`,
        `CREATE TABLE "aica_owner_sessions" (
            "id" TEXT PRIMARY KEY NOT NULL,
            "token_hash" TEXT NOT NULL UNIQUE,
            "expires_at" TEXT NOT NULL,
            "created_at" TEXT NOT NULL,
            "last_seen_at" TEXT NOT NULL
        );`,
        `CREATE INDEX "idx_aica_owner_sessions_expires_at" ON "aica_owner_sessions" ("expires_at");`,
        `CREATE TABLE "aica_owner_rate_limits" (
            "identifier_hash" TEXT PRIMARY KEY NOT NULL,
            "window_started_at" TEXT NOT NULL,
            "attempts" INTEGER NOT NULL CHECK ("attempts" >= 0),
            "updated_at" TEXT NOT NULL
        );`,
        `CREATE INDEX "idx_aica_owner_rate_limits_updated_at" ON "aica_owner_rate_limits" ("updated_at");`
    ];

    for (const table of model.tables) {
        if (
            !exactKeys(table, ["name", "fields"]) ||
            typeof table.name !== "string" ||
            !identifier.test(table.name) ||
            isReserved(table.name) ||
            tableNames.has(table.name) ||
            !Array.isArray(table.fields) ||
            table.fields.length < 1 ||
            table.fields.length > 50
        ) {
            throw new Error("INVALID_APPLICATION_DATA_TABLE");
        }

        tableNames.add(table.name);
        const fieldNames = new Set();

        const columns = [
            '"id" TEXT PRIMARY KEY NOT NULL',
            '"owner_id" TEXT NOT NULL',
            '"created_at" TEXT NOT NULL',
            '"updated_at" TEXT NOT NULL'
        ];

        for (const field of table.fields) {
            if (
                !exactKeys(field, ["name", "type", "required"]) ||
                typeof field.name !== "string" ||
                !identifier.test(field.name) ||
                isReserved(field.name) ||
                fieldNames.has(field.name) ||
                !Object.prototype.hasOwnProperty.call(types, field.type) ||
                typeof field.required !== "boolean"
            ) {
                throw new Error("INVALID_APPLICATION_DATA_FIELD");
            }

            fieldNames.add(field.name);

            columns.push(
                '"' + field.name + '" ' + types[field.type] +
                (field.required ? " NOT NULL" : "") +
                (field.type === "boolean"
                    ? ' CHECK ("' + field.name + '" IN (0, 1))'
                    : "")
            );
        }

        statements.push(
            'CREATE TABLE "' + table.name + '" (' +
            columns.join(", ") + ');'
        );
    }

    const schema = statements.join("\n");
    validateSafeDatabaseSchema(schema);
    return schema;
}
async function applyDatabaseSchema(databaseId, schema) {
    validateSafeDatabaseSchema(schema);

    const result = await cfRequest(
        `/d1/database/${encodeURIComponent(databaseId)}/query`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sql: schema })
        }
    );

    if (
        !Array.isArray(result) ||
        result.some(item => item.success !== true)
    ) {
        throw new Error("D1_SCHEMA_INITIALIZATION_FAILED");
    }
}

function getTrustedWorkerModule(fileTree) {
    if (!fileTree || typeof fileTree !== "object") {
        throw new Error("INVALID_WEBSITE_FILE_TREE");
    }

    const modelText = fileTree["backend/data-model.json"];
    if (typeof modelText !== "string") {
        throw new Error("APPLICATION_DATA_MODEL_MISSING");
    }

    let model;
    try {
        model = JSON.parse(modelText);
    } catch (_) {
        throw new Error("INVALID_APPLICATION_DATA_MODEL_JSON");
    }

    // Revalidate the model before embedding it into trusted platform code.
    generateDatabaseSchema(model);

    const workerPath = path.join(__dirname, "website-platform-worker.js");
    let source = fs.readFileSync(workerPath, "utf8");

    const marker = "/*__AICA_MODEL__*/null";
    if (source.split(marker).length !== 2) {
        throw new Error("TRUSTED_WORKER_MODEL_MARKER_INVALID");
    }

    source = source.replace(marker, JSON.stringify(model));

    if (!source.includes("const APPLICATION_MODEL = ")) {
        throw new Error("TRUSTED_WORKER_MODEL_INJECTION_FAILED");
    }

    return source;
}

function getPublicStaticAssets(fileTree) {
    if (!fileTree || typeof fileTree !== "object" || Array.isArray(fileTree)) {
        throw new Error("INVALID_PUBLIC_ASSET_FILE_TREE");
    }

    const allowedTypes = {
        ".html": "text/html",
        ".htm": "text/html",
        ".css": "text/css",
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".avif": "image/avif",
        ".ico": "image/x-icon",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".ttf": "font/ttf",
        ".otf": "font/otf",
        ".eot": "application/vnd.ms-fontobject",
        ".webmanifest": "application/manifest+json"
    };

    const assets = new Map();

    for (const [name, content] of Object.entries(fileTree)) {
        if (typeof name !== "string" || typeof content !== "string") {
            throw new Error("INVALID_PUBLIC_ASSET_ENTRY");
        }

        const parts = name.split("/");
        if (
            !name ||
            name.startsWith("/") ||
            name.includes("\\") ||
            name.includes("\0") ||
            parts.some(part => !part || part === "." || part === "..") ||
            parts[0].toLowerCase() === "backend"
        ) {
            continue;
        }

        const extension = name.slice(name.lastIndexOf(".")).toLowerCase();
        const contentType = allowedTypes[extension];

        if (!contentType) continue;

        const bytes = Buffer.from(content, "utf8");
        const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 32);

        const duplicateHash = Array.from(assets.values()).find(item => item.hash === hash);
        if (duplicateHash && duplicateHash.contentType !== contentType) {
            throw new Error("PUBLIC_ASSET_HASH_MIME_CONFLICT");
        }

        assets.set("/" + name, {
            hash,
            size: bytes.length,
            contentType,
            base64: bytes.toString("base64")
        });
    }

    if (!assets.has("/index.html")) {
        throw new Error("PUBLIC_INDEX_HTML_MISSING");
    }

    return assets;
}

async function uploadStaticAssets(workerName, fileTree) {
    const { accountId } = getConfig();
    const assets = getPublicStaticAssets(fileTree);
    const manifest = {};

    for (const [assetPath, asset] of assets.entries()) {
        manifest[assetPath] = {
            hash: asset.hash,
            size: asset.size
        };
    }

    const session = await cfRequest(
        `/workers/scripts/${encodeURIComponent(workerName)}/assets-upload-session`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ manifest })
        }
    );

    if (!session || typeof session.jwt !== "string" ||
        !Array.isArray(session.buckets)) {
        throw new Error("CLOUDFLARE_ASSET_UPLOAD_SESSION_INVALID");
    }

    let completionJwt = session.jwt;
    const lastNonEmptyBucketIndex = session.buckets.reduce((last, bucket, index) => Array.isArray(bucket) && bucket.length > 0 ? index : last, -1);
    for (let bucketIndex = 0; bucketIndex < session.buckets.length; bucketIndex++) {
        const bucket = session.buckets[bucketIndex];
        if (!Array.isArray(bucket)) {
            throw new Error("CLOUDFLARE_ASSET_BUCKET_INVALID");
        }

        if (bucket.length === 0) continue;

        const form = new FormData();

        for (const hash of bucket) {
            const asset = Array.from(assets.values()).find(item => item.hash === hash);

            if (!asset) {
                throw new Error("CLOUDFLARE_ASSET_HASH_NOT_FOUND");
            }

            form.append(hash, new Blob([asset.base64], { type: asset.contentType }));
        }

        const response = await fetch(
            `${API_BASE}/accounts/${accountId}/workers/assets/upload?base64=true`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${session.jwt}`
                },
                body: form
            }
        );

        let payload;
        try {
            payload = await response.json();
        } catch (_) {
            throw new Error("CLOUDFLARE_ASSET_UPLOAD_INVALID_RESPONSE");
        }

        if (!response.ok || payload.success !== true) {
            throw new Error("CLOUDFLARE_ASSET_UPLOAD_FAILED");
        }

        if (payload.result && typeof payload.result.jwt === "string" &&
            payload.result.jwt) {
            completionJwt = payload.result.jwt;
        }

        if (
            bucketIndex === lastNonEmptyBucketIndex &&
            (!payload.result || typeof payload.result.jwt !== "string" ||
                !payload.result.jwt)
        ) {
            throw new Error("CLOUDFLARE_ASSET_COMPLETION_TOKEN_MISSING");
        }
    }

    if (typeof completionJwt !== "string" || !completionJwt) {
        throw new Error("CLOUDFLARE_ASSET_COMPLETION_TOKEN_MISSING");
    }

    return completionJwt;
}

async function uploadWorker(workerName, databaseId, fileTree, ownerFirebaseUid, onUploadAttempt) {
    const workerSource = getTrustedWorkerModule(fileTree);
    const assetsJwt = await uploadStaticAssets(workerName, fileTree);
    const form = new FormData();

    const requiredSecrets = {
        OWNER_ADMIN_OTP_SECRET: process.env.OWNER_ADMIN_OTP_SECRET,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL
    };

    for (const [name, value] of Object.entries(requiredSecrets)) {
        if (typeof value !== "string" || !value.trim()) {
            throw new Error(`WORKER_SECRET_BINDING_MISSING: ${name}`);
        }
    }

    if (Buffer.byteLength(requiredSecrets.OWNER_ADMIN_OTP_SECRET, "utf8") < 32) {
        throw new Error("OWNER_ADMIN_OTP_SECRET_MUST_BE_AT_LEAST_32_BYTES");
    }

    const metadata = {
        main_module: "backend/worker.js",
        compatibility_date: "2026-12-10",
        assets: { jwt: assetsJwt },
        bindings: [
            {
                type: "plain_text",
                name: "SITE_OWNER_FIREBASE_UID",
                text: ownerFirebaseUid
            },
            {
                type: "d1",
                name: "DB",
                id: databaseId
            },
            {
                type: "assets",
                name: "ASSETS"
            },
            {
                type: "secret_text",
                name: "OWNER_ADMIN_OTP_SECRET",
                text: requiredSecrets.OWNER_ADMIN_OTP_SECRET
            },
            {
                type: "secret_text",
                name: "RESEND_API_KEY",
                text: requiredSecrets.RESEND_API_KEY
            },
            {
                type: "secret_text",
                name: "RESEND_FROM_EMAIL",
                text: requiredSecrets.RESEND_FROM_EMAIL
            }
        ],
        tags: ["ai-content-agent", "managed-website"]
    };

    form.append(
        "metadata",
        new Blob([JSON.stringify(metadata)], {
            type: "application/json"
        }),
        "metadata.json"
    );

    form.append(
        "backend/worker.js",
        new Blob([workerSource], {
            type: "application/javascript+module"
        }),
        "backend/worker.js"
    );

    if (typeof onUploadAttempt === "function") onUploadAttempt();

    await cfRequest(
        `/workers/scripts/${encodeURIComponent(workerName)}`,
        {
            method: "PUT",
            body: form
        }
    );
}async function enableWorkerSubdomain(workerName) {
    await cfRequest(
        `/workers/scripts/${encodeURIComponent(workerName)}/subdomain`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                enabled: true,
                previews_enabled: false
            })
        }
    );
}

async function configureWorkerSchedules(workerName) {
    const cron = "0 * * * *";

    const result = await cfRequest(
        `/workers/scripts/${encodeURIComponent(workerName)}/schedules`,
        {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify([{ cron }])
        }
    );

    if (
        !result ||
        !Array.isArray(result.schedules) ||
        !result.schedules.some(item => item.cron === cron)
    ) {
        throw new Error("CLOUDFLARE_CRON_SCHEDULE_VERIFICATION_FAILED");
    }
}
async function provisionWebsiteRuntime(projectId, fileTree, ownerFirebaseUid) {
    if (typeof ownerFirebaseUid !== "string" || !ownerFirebaseUid.trim() || ownerFirebaseUid.length > 128 || /[\x00-\x1F\x7F]/.test(ownerFirebaseUid)) {
        throw new Error("INVALID_WEBSITE_OWNER_FIREBASE_UID");
    }

    if (process.env.CLOUDFLARE_WEBSITE_PROVISIONING_ENABLED !== "true") {
        throw new Error("CLOUDFLARE_WEBSITE_PROVISIONING_DISABLED");
    }

    const names = getResourceNames(projectId);
    let dataModel;
    try {
        dataModel = JSON.parse(fileTree["backend/data-model.json"]);
    } catch (_) {
        throw new Error("INVALID_APPLICATION_DATA_MODEL_JSON");
    }
    const schema = generateDatabaseSchema(dataModel);

    getConfig();

    const workers = await listWorkerScripts();

    if (workers.some(item =>
        item.id === names.workerName || item.name === names.workerName
    )) {
        throw new Error("CLOUDFLARE_WORKER_NAME_COLLISION");
    }

    if (workers.length >= 100) {
        throw new Error("CLOUDFLARE_FREE_WORKER_LIMIT_REACHED");
    }

    const existingDatabase = await findDatabase(names.databaseName);

    if (existingDatabase) {
        throw new Error("CLOUDFLARE_D1_NAME_COLLISION");
    }

    const databases = await cfRequest(
        "/d1/database?per_page=10"
    );

    if (!Array.isArray(databases)) {
        throw new Error("D1_DATABASE_LIST_UNAVAILABLE");
    }

    if (databases.length >= 10) {
        throw new Error("CLOUDFLARE_FREE_D1_LIMIT_REACHED");
    }

    const database = await cfRequest("/d1/database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: names.databaseName })
    });

    const createdDatabase = true;

    let databaseId = database && (database.uuid || database.id);
    let workerUploaded = false;

    try {
        if (!databaseId) {
            throw new Error("D1_DATABASE_ID_MISSING");
        }

        await applyDatabaseSchema(databaseId, schema);
        await uploadWorker(names.workerName, databaseId, fileTree, ownerFirebaseUid, () => {
            workerUploaded = true;
        });
        await configureWorkerSchedules(names.workerName);
        await enableWorkerSubdomain(names.workerName);

        const subdomain = await getWorkersSubdomain();

        return {
            provider: "cloudflare",
            databaseId,
            databaseCreatedByThisAttempt: createdDatabase,
            workerUploaded: true,
            databaseName: names.databaseName,
            workerName: names.workerName,
            workerUrl: `https://${names.workerName}.${subdomain}.workers.dev`,
            provisionedAt: new Date().toISOString()
        };
    } catch (error) {
        const cleanupErrors = [];

        if (workerUploaded) {
            try {
                await cfRequest(
                    `/workers/scripts/${encodeURIComponent(names.workerName)}`,
                    { method: "DELETE" }
                );
            } catch (cleanupError) {
                if (String(cleanupError.message).includes("404")) {
                    workerUploaded = false;
                } else {
                    cleanupErrors.push("Worker: " + cleanupError.message);
                }
            }
        }

        if (createdDatabase) {
            try {
                let cleanupDatabaseId = databaseId;

                if (!cleanupDatabaseId) {
                    const createdDatabaseRecord = await findDatabase(names.databaseName);
                    cleanupDatabaseId = createdDatabaseRecord &&
                        (createdDatabaseRecord.uuid || createdDatabaseRecord.id);
                }

                if (!cleanupDatabaseId) {
                    throw new Error("CREATED_D1_DATABASE_ID_UNAVAILABLE_FOR_CLEANUP");
                }

                await cfRequest(
                    `/d1/database/${encodeURIComponent(cleanupDatabaseId)}`,
                    { method: "DELETE" }
                );
            } catch (cleanupError) {
                if (!String(cleanupError.message).includes("404")) {
                    cleanupErrors.push("D1: " + cleanupError.message);
                }
            }
        }

        error.databaseId = databaseId;
        error.databaseCreatedByThisAttempt = createdDatabase;
        error.workerUploaded = workerUploaded;
        error.cleanupErrors = cleanupErrors;

        if (cleanupErrors.length) {
            console.error("Partial Cloudflare provisioning cleanup failed:", cleanupErrors);
        }

        throw error;
    }
}

async function cleanupPartialWebsiteRuntime(projectId, details = {}) {
    const names = getResourceNames(projectId);
    getConfig();

    const cleanupErrors = [];
    let workerDeleted = false;
    let databaseDeleted = false;

    if (details.workerUploaded === true) {
        try {
            await cfRequest(
                `/workers/scripts/${encodeURIComponent(names.workerName)}`,
                { method: "DELETE" }
            );
            workerDeleted = true;
        } catch (error) {
            if (!String(error.message).includes("404")) {
                cleanupErrors.push("Worker: " + error.message);
            } else {
                workerDeleted = true;
            }
        }
    }

    if (
        details.databaseCreatedByThisAttempt === true &&
        details.databaseId
    ) {
        try {
            await cfRequest(
                `/d1/database/${encodeURIComponent(details.databaseId)}`,
                { method: "DELETE" }
            );
            databaseDeleted = true;
        } catch (error) {
            if (!String(error.message).includes("404")) {
                cleanupErrors.push("D1: " + error.message);
            } else {
                databaseDeleted = true;
            }
        }
    }

    if (cleanupErrors.length) {
        const error = new Error(cleanupErrors.join(" | "));
        error.cleanupErrors = cleanupErrors;
        throw error;
    }

    return { workerDeleted, databaseDeleted };
}
async function deleteWebsiteRuntime(projectId) {
    const names = getResourceNames(projectId);

    getConfig();

    let workerExists = true;

    try {
        await cfRequest(
            `/workers/scripts/${encodeURIComponent(names.workerName)}`,
            { method: "DELETE" }
        );
    } catch (error) {
        if (!String(error.message).includes("404")) {
            throw error;
        }

        workerExists = false;
    }

    const database = await findDatabase(names.databaseName);

    if (database) {
        const databaseId = database.uuid || database.id;

        if (!databaseId) {
            throw new Error("D1_DATABASE_ID_MISSING_DURING_DELETE");
        }

        await cfRequest(
            `/d1/database/${encodeURIComponent(databaseId)}`,
            { method: "DELETE" }
        );
    }

    return {
        workerDeleted: workerExists,
        databaseDeleted: Boolean(database)
    };
}

module.exports = {
    executeOwnerAdminQuery,
    getPublicStaticAssets,
    uploadStaticAssets,
    configureWorkerSchedules,
    getResourceNames,
    generateDatabaseSchema,
    getTrustedWorkerModule,
    uploadWorker,
    provisionWebsiteRuntime,
    deleteWebsiteRuntime,
    cleanupPartialWebsiteRuntime
};
















