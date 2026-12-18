"use strict";

const path = require("path");
const vm = require("vm");
const { spawnSync } = require("child_process");

const MAX_FILES = 200;
const MAX_BYTES = 700 * 1024;
const ALLOWED_EXTENSIONS = new Set([
    ".html", ".htm", ".css", ".js", ".cjs", ".mjs",
    ".jsx", ".ts", ".tsx", ".json", ".md", ".txt",
    ".xml", ".svg", ".yml", ".yaml", ".toml",
    ".webmanifest", ".example", ".rules", ".sql"
]);

const RESERVED_GENERATED_PATHS = new Set([
    "backend/worker.js",
    "backend/platform-auth.js",
    "backend/platform-auth.mjs",
    "backend/platform-auth.json",
    "backend/platform-schema.sql",
    "login.html",
    "login.css",
    "login.js"
]);

function isSafeGeneratedPath(filePath) {
    if (typeof filePath === "string" &&
        RESERVED_GENERATED_PATHS.has(filePath.toLowerCase())) {
        return false;
    }
    if (typeof filePath !== "string" || !filePath || filePath.length > 240) return false;
    if (filePath.includes("\\") || filePath.includes("\0") ||
        filePath.startsWith("/") || /^[a-z]:/i.test(filePath)) return false;

    const parts = filePath.split("/");
    if (parts.some(part =>
        !part || part === "." || part === ".." || part.length > 100 ||
        /[<>:"|?*]/.test(part) || /[. ]$/.test(part)
    )) return false;

    const base = parts[parts.length - 1].toLowerCase();
    if (base === ".env" || base.startsWith(".env.")) return false;

    return ALLOWED_EXTENSIONS.has(path.posix.extname(base)) || base === ".gitignore";
}

function buildFullStackPrompt(input) {
    const userPrompt = String(input && input.userPrompt || "").trim();
    if (!userPrompt || userPrompt.length > 4000) {
        throw new Error("A website prompt of 1-4000 characters is required.");
    }

    const plan = input && input.plan && typeof input.plan === "object" ? input.plan : {};
    const projectId = String(input && input.projectId || "PROJECT_ID_NOT_AVAILABLE").trim();

    return [
        "You are the Cloudflare Full-Stack Application Generator for AI Content Agent.",
        "Generate application source files only. Never claim deployment or provisioning.",
        "Mandatory frontend files: index.html, style.css and script.js.",
        "Mandatory backend files: backend/app.js and backend/data-model.json.",
        "TRUST BOUNDARY: backend/worker.js, backend/platform-auth.js and backend/platform-schema.sql are platform-owned. Never generate or replace them.",
        "AUTHENTICATION: Firebase Authentication owns signup, login and password recovery. The platform Worker verifies Firebase ID tokens and owns site-specific HttpOnly sessions, logout, roles and authorization. Never implement password hashing in the Worker or application.",
        "DATABASE: never generate SQL, migrations, raw queries, database bindings or arbitrary SQL execution.",
        "DATA MODEL: backend/data-model.json must be valid JSON with EXACTLY this root structure: {\"version\":1,\"tables\":[{\"name\":\"services\",\"fields\":[{\"name\":\"title\",\"type\":\"string\",\"required\":true}]}]}. Root properties must be exactly version and tables. version must be numeric 1. tables must contain 1-30 unique table objects. Each table must contain exactly name and fields. Table names must match ^[a-z][a-z0-9_]{0,39}$ and contain 1-50 fields. Each field must contain exactly name, type and required. Field names must match ^[a-z][a-z0-9_]{0,39}$. Allowed types are string, number, boolean, date and json. required must be boolean. Do not add any extra properties. Never use reserved names: users, sessions, sqlite_sequence, schema_migrations, id, owner_id, created_at, updated_at, role, permissions, password_hash, password_salt, token_hash, user_id, owner_id, session_id, aica_users, aica_sessions, aica_rate_limits. No SQL, expressions, triggers, executable content or ownership fields.",
        "DATA ISOLATION: never accept owner IDs, roles, permissions or tenant identity from browser input. Use only the platform-provided restricted record operations. Never access the database directly.",
        "Never accept owner IDs from users, browser requests or application payloads. The platform derives ownership exclusively from the authenticated session.",
        "ADMIN: do not create public admin bootstrap routes or self-assigned privileged roles. Platform owns privileged account provisioning and role checks.",
        "CUSTOMER LOGIN: The platform injects login.html, login.css and login.js. Do not generate or replace these reserved files. Public navigation must link to /login.html for sign-in and registration. The platform login page supports email/password sign-in, account registration and password reset using Firebase Authentication, then creates a site session through POST /api/auth/firebase before redirecting to /dashboard.html.",
        "CUSTOMER DASHBOARD: ALWAYS generate dashboard.html, dashboard.css and dashboard.js as a complete responsive signed-in customer dashboard, even when the approved plan does not explicitly mention accounts. Tailor its modules, labels and data to the actual business and approved plan (for example orders, bookings, courses, appointments, enquiries or saved items). Include profile, account overview, useful activity/history and clear empty/loading/error states. Add a visible Account / My Dashboard entry point in the public site's navigation.",
        "CUSTOMER DASHBOARD SECURITY: require Firebase sign-in and the site session before showing private information. Customer dashboard may only access the current user's records through /api/data/{table}; never expose another customer's records or any owner-only controls. Do not use localStorage as an authentication or authorization mechanism.",
        "REQUIRED OWNER ADMIN PANEL: ALWAYS generate admin.html, admin.css and admin.js as a separate responsive owner management dashboard, regardless of whether adminPanel is empty. Tailor management modules to the approved business plan and provide sensible baseline management for customer records and website enquiries. Add an owner-only Admin entry point in the public site, clearly separated from customer navigation.",
        "OWNER ADMIN SECURITY: admin.js must call GET /api/auth/me with credentials: same-origin and render private admin UI only when the response succeeds and user.isSiteOwner === true. If unauthenticated, show the Firebase login flow and retry after login. If authenticated but isSiteOwner is not true, show access denied and do not load private data. Never trust browser-supplied roles or local storage.",
        `ADMIN SUBMISSIONS: when the project has managed lead forms, load submissions from the central AI Content Agent API GET https://ai-content-agent-3hb3.onrender.com/api/websites/${projectId}/submissions using the current Firebase user getIdToken() as Authorization: Bearer <token>. Never call the public submission endpoint to read data. Handle 401, 404 and errors safely. Render untrusted submission fields with textContent, never innerHTML. Do not invent update/delete endpoints.`,
        "ADMIN FILES are public static assets; security must come from authenticated owner verification and the central API's ownerUid check. Never embed secrets or privileged data in admin files. Do not generate or overwrite owner-admin.html, owner-admin.css or owner-admin.js; those are platform-owned files.",
        "API SECURITY: validate methods, content types, IDs, fields, lengths and body sizes. Never log secrets, passwords, tokens, cookies or sensitive request bodies.",
        "FRONTEND: use classic browser JavaScript without import/export. Use Firebase Web SDK 12.4.0 COMPAT browser scripts (firebase-app-compat.js and firebase-auth-compat.js) so script.js can use the global firebase object. Initialize Firebase with the platform Firebase configuration below. Never simulate login, signup, password recovery or API success.",
        "FIREBASE AUTH FLOW: signup uses firebase.auth().createUserWithEmailAndPassword(email,password); login uses firebase.auth().signInWithEmailAndPassword(email,password); password recovery uses sendPasswordResetEmail(email). After signup/login, obtain currentUser.getIdToken() and POST /api/auth/firebase with JSON {idToken} and credentials: same-origin. Then call GET /api/auth/me with credentials: same-origin. Never send email/password to the Worker.",
        "SESSION AND LOGOUT: Worker creates the site-specific HttpOnly session cookie after verifying the Firebase ID token. Never read, store or put Firebase ID tokens or session tokens in localStorage, sessionStorage, URLs or logs. Logout must POST /api/auth/logout with credentials: same-origin, then call firebase.auth().signOut(). Handle expired Firebase login by asking the user to sign in again.",
        "DATA API: use GET /api/data/{table} to list the signed-in user's records; POST /api/data/{table} to create; GET /api/data/{table}/{id} to read; PUT or PATCH /api/data/{table}/{id} to update; DELETE /api/data/{table}/{id} to delete.",
        "DATA API FORMAT: send and receive JSON. Create/update request bodies may contain only fields declared in backend/data-model.json. Never send id, owner_id, role, permissions, created_at or updated_at. Handle HTTP 401 by showing the login flow; handle 404 and validation errors without pretending the operation succeeded.",
        "APPLICATION BACKEND: backend/app.js is source documentation only in V1 and is not executed by the platform Worker. Implement frontend interactions using only the documented platform API. Never invent additional backend endpoints.",
        "XSS: never place untrusted content into innerHTML. Prefer textContent and safe DOM APIs.",
        "MANAGED LEAD FORMS: mark only public contact, enquiry, feedback or booking forms intended for website-owner lead collection with data-aica-submit=true and an allowed data-aica-form-type. Add data-aica-status inside each such form. Never mark login, signup, password reset, account, admin, checkout or payment forms. Preserve the platform-injected managed submission integration.",
        "README: document application routes, data model and platform context usage. Do not include Worker deployment configuration, credentials, secrets or database IDs.",
        "FIREBASE CONFIGURATION: use this public browser configuration exactly; it is not a secret and must never be treated as server credentials: {apiKey: 'AIzaSyAF9-LEij0O7caT5I74f2UtfGDdc78JGqQ', authDomain: 'ai-content-agent-a9820.firebaseapp.com', projectId: 'ai-content-agent-a9820', storageBucket: 'ai-content-agent-a9820.firebasestorage.app', messagingSenderId: '833284009437', appId: '1:833284009437:web:91859542fb1f87ccdb9a34'}. Load Firebase compat scripts from gstatic for version 12.4.0 before script.js. Do not create Firebase Admin dependencies, Express servers or Firestore rules. Never expose service-account credentials.",
        "The backend is application source only until AI Content Agent validates and provisions isolated resources. Never claim provisioning or deployment has happened.",
        "Maximum 80 generated files and total text under 650 KB. Keep dependencies minimal and use native Worker-compatible APIs.",
        "Return ONLY valid JSON, no markdown fences, exactly this shape: {title:string,files:[{path:string,content:string}]}. Include index.html, style.css, script.js, backend/app.js and backend/data-model.json.",
        "User request: " + userPrompt,
        "Approved plan: " + JSON.stringify(plan)
    ].join("\\n\\n");
}

function hasAdminPanelRequirements(plan) {
    const items = plan && Array.isArray(plan.adminPanel) ? plan.adminPanel : [];
    return items.some(item => {
        if (typeof item === "string") return item.trim().length > 0;
        if (item && typeof item === "object") {
            return ["name", "title", "description", "feature"]
                .some(key => typeof item[key] === "string" && item[key].trim().length > 0);
        }
        return false;
    });
}

function stripJsonFence(raw) {
    if (typeof raw !== "string") throw new Error("AI returned an invalid response.");
    return raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

function parseFullStackResponse(raw, plan) {
    const parsed = JSON.parse(stripJsonFence(raw));

    if (!parsed || typeof parsed !== "object" ||
        Array.isArray(parsed) || !Array.isArray(parsed.files)) {
        throw new Error("AI response must contain a files array.");
    }

    if (parsed.files.length < 5 || parsed.files.length > 80) {
        throw new Error("Generated project must contain 5-80 files.");
    }

    const fileTree = Object.create(null);

    for (const entry of parsed.files) {
        if (!entry || typeof entry !== "object" ||
            typeof entry.path !== "string" || typeof entry.content !== "string") {
            throw new Error("Every generated file must contain a path and text content.");
        }

        if (!isSafeGeneratedPath(entry.path)) {
            throw new Error("Unsafe or unsupported generated path: " + entry.path);
        }

        if (Object.prototype.hasOwnProperty.call(fileTree, entry.path)) {
            throw new Error("Duplicate generated path: " + entry.path);
        }

        fileTree[entry.path] = entry.content;
    }

    const error = validateFullStackFileTree(fileTree, plan, { allowPlatformLoginFiles: true });
    if (error) throw new Error(error);

    return {
        title: String(parsed.title || "AI Full-Stack Website")
            .trim().slice(0, 100) || "AI Full-Stack Website",
        fileTree
    };
}

function validateSafeDatabaseSchema(schema) {
    if (typeof schema !== "string" || !schema.trim() || schema.length > 300 * 1024) {
        return false;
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

    if (quote || blockComment) return false;
    if (current.trim()) statements.push(current.trim());

    if (!statements.length || statements.length > 100) return false;

    return statements.every(statement =>
        /^CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)\b/i.test(statement)
    );
}
function validateFullStackFileTree(fileTree, plan, options = {}) {
    if (!fileTree || typeof fileTree !== "object" || Array.isArray(fileTree)) {
        return "Generated file tree is invalid.";
    }

    const entries = Object.entries(fileTree);
    if (entries.length < 5 || entries.length > 80) {
        return "Generated project must contain 5-80 files.";
    }

    const requiredFiles = [
        "index.html",
        "style.css",
        "script.js",
        "backend/app.js",
        "backend/data-model.json"
    ];

    if (!options.allowPlatformLoginFiles) {
        requiredFiles.push("login.html", "login.css", "login.js");
    }
    requiredFiles.push("dashboard.html", "dashboard.css", "dashboard.js", "admin.html", "admin.css", "admin.js");

    for (const required of requiredFiles) {
        if (typeof fileTree[required] !== "string") {
            return "Generated project is missing required file: " + required;
        }
    }

    const customerLoginScript = fileTree["login.js"];
    if (!/signInWithEmailAndPassword/.test(customerLoginScript) ||
        !/createUserWithEmailAndPassword/.test(customerLoginScript) ||
        !/sendPasswordResetEmail/.test(customerLoginScript) ||
        !/getIdToken/.test(customerLoginScript) ||
        !/\/api\/auth\/firebase/.test(customerLoginScript)) {
        return "Customer login must support Firebase sign-in, registration, password reset and site-session creation.";
    }

    const customerDashboardScript = fileTree["dashboard.js"];
    const ownerDashboardScript = fileTree["admin.js"];
    if (!/firebase\.auth|onAuthStateChanged/.test(customerDashboardScript) ||
        !/getIdToken/.test(customerDashboardScript) ||
        !/\/api\/auth\/firebase/.test(customerDashboardScript) ||
        !/\/api\/data\//.test(customerDashboardScript)) {
        return "Customer dashboard must implement Firebase authentication, site-session creation and the customer-scoped data API.";
    }
    if (!/\/api\/auth\/me/.test(ownerDashboardScript) ||
        !/isSiteOwner/.test(ownerDashboardScript) ||
        !/\/api\/data\//.test(ownerDashboardScript)) {
        return "Owner dashboard must verify the authenticated site-owner session and use the protected website data API for management features.";
    }

    let total = 0;

    for (const [name, content] of entries) {
        if (!isSafeGeneratedPath(name)) {
            return "Unsafe or unsupported generated path: " + name;
        }
        if (typeof content !== "string") {
            return "Generated file must contain text: " + name;
        }

        total += Buffer.byteLength(content, "utf8");
        if (total > MAX_BYTES) {
            return "Generated project exceeds the 700 KB project limit.";
        }

        if (/\.(?:js|cjs|mjs)$/i.test(name)) {
            try {
                if (name.startsWith("backend/") && /\.(?:js|mjs)$/i.test(name)) {
                    const check = spawnSync(
                        process.execPath,
                        ["--check", "--input-type=module"],
                        {
                            input: content,
                            encoding: "utf8",
                            timeout: 5000,
                            maxBuffer: 1024 * 1024
                        }
                    );

                    if (check.error || check.status !== 0) {
                        throw new Error("Backend module syntax invalid");
                    }
                } else {
                    new vm.Script(content, { filename: name });
                }
            } catch (_) {
                return "JavaScript syntax validation failed in " + name + ".";
            }
        }

        if (/\.json$/i.test(name)) {
            try {
                JSON.parse(content);
            } catch (_) {
                return "Invalid JSON in generated file: " + name;
            }
        }
    }

    let model;
    try {
        model = JSON.parse(fileTree["backend/data-model.json"]);
    } catch (_) {
        return "Application data model must be valid JSON.";
    }

    const hasExactKeys = (value, allowedKeys) =>
        value && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).length === allowedKeys.length &&
        Object.keys(value).every(key => allowedKeys.includes(key));

    if (!hasExactKeys(model, ["version", "tables"]) ||
        model.version !== 1 || !Array.isArray(model.tables) ||
        model.tables.length < 1 || model.tables.length > 30) {
        return "Application data model must use version 1, contain only approved root properties and include 1-30 tables.";
    }

    const reservedNames = new Set([
        "users", "sessions", "sqlite_sequence", "schema_migrations",
        "id", "owner_id", "created_at", "updated_at",
        "role", "permissions", "password_hash", "password_salt",
        "token_hash"
    ]);

    const isReservedIdentityName = name => {
        const normalized = String(name).toLowerCase().replace(/[^a-z0-9]/g, "");
        return reservedNames.has(String(name).toLowerCase()) ||
            new Set([
                "userid", "ownerid", "role", "permissions",
                "passwordhash", "passwordsalt", "tokenhash",
                "sessionid", "createdat", "updatedat",
                "aicausers", "aicasessions", "aicaratelimits"
            ]).has(normalized);
    };

    const identifier = /^[a-z][a-z0-9_]{0,39}$/;
    const allowedTypes = new Set(["string", "number", "boolean", "date", "json"]);
    const tableNames = new Set();

    for (const table of model.tables) {
        if (!hasExactKeys(table, ["name", "fields"]) ||
            typeof table.name !== "string" || !identifier.test(table.name) ||
            isReservedIdentityName(table.name) || tableNames.has(table.name) ||
            !Array.isArray(table.fields) || table.fields.length < 1 ||
            table.fields.length > 50) {
            return "Application data model contains an invalid, reserved or unapproved table.";
        }

        tableNames.add(table.name);
        const fieldNames = new Set();

        for (const field of table.fields) {
            if (!hasExactKeys(field, ["name", "type", "required"]) ||
                typeof field.name !== "string" || !identifier.test(field.name) ||
                isReservedIdentityName(field.name) || fieldNames.has(field.name) ||
                !allowedTypes.has(field.type) ||
                typeof field.required !== "boolean") {
                return "Application data model contains an invalid, reserved or unapproved field.";
            }

            fieldNames.add(field.name);
        }
    }

    const app = fileTree["backend/app.js"];

    if (
        /(?:\benv\s*\.\s*DB\b|\benv\s*\[|(?:const|let|var)\s+\{[^}]*\bDB\b[^}]*\}\s*=\s*env\b|\.prepare\s*\(|\.exec\s*\(|\.batch\s*\(|\bSELECT\b|\bINSERT\s+INTO\b|\bUPDATE\b|\bDELETE\s+FROM\b)/i.test(app) ||
        /["']SEL["']\s*,\s*["']ECT["']|["']INS["']\s*,\s*["']ERT["']/i.test(app)
    ) {
        return "Generated application must not access raw D1 or execute SQL.";
    }

    if (/\b(?:owner_id|password_hash|password_salt|token_hash|permissions|role)\b/i.test(app)) {
        return "Generated application must not manage platform-owned identity or security fields.";
    }

    if (/firebase-admin|require\s*\(\s*["']express["']|from\s*["']express["']/i.test(app)) {
        return "Generated application must not use Firebase Admin or Express.";
    }

    return null;
}
module.exports = {
    buildFullStackPrompt,
    parseFullStackResponse,
    validateFullStackFileTree,
    isSafeGeneratedPath
};





