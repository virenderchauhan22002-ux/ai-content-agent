"use strict";

const APPLICATION_MODEL = /*__AICA_MODEL__*/null;
const SESSION_COOKIE = "__Host-aica_session";
const SESSION_DAYS = 7;
const MAX_BODY_BYTES = 32768;

function json(data, status = 200, headers = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            ...headers
        }
    });
}

function cookieOptions(maxAge) {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

function getCookie(request) {
    const raw = request.headers.get("Cookie") || "";
    const item = raw.split(";").map(v => v.trim())
        .find(v => v.startsWith(SESSION_COOKIE + "="));
    return item ? item.slice(SESSION_COOKIE.length + 1) : "";
}

function toBase64Url(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
    return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function sha256(value) {
    const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value)
    );
    return toBase64Url(new Uint8Array(digest));
}

async function createSession(db, userId) {
    const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await sha256(token);
    const sessionId = crypto.randomUUID();
    const now = new Date();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86400000);

    await db.prepare(
        `INSERT INTO aica_sessions
         (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
    ).bind(
        sessionId,
        userId,
        tokenHash,
        expires.toISOString(),
        now.toISOString()
    ).run();

    return token;
}

async function authenticate(request, db) {
    const token = getCookie(request);
    if (!token || token.length > 256) return null;

    const tokenHash = await sha256(token);
    const session = await db.prepare(
        `SELECT s.id AS session_id, u.id, u.firebase_uid, u.email, u.role
         FROM aica_sessions s
         JOIN aica_users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?
         LIMIT 1`
    ).bind(tokenHash, new Date().toISOString()).first();

    return session || null;
}

let firebaseJwksCache = null;

async function getFirebaseJwk(kid, forceRefresh = false) {
    const now = Date.now();

    if (
        !forceRefresh &&
        firebaseJwksCache &&
        firebaseJwksCache.expiresAt > now
    ) {
        const cached = firebaseJwksCache.keys.find(key => key.kid === kid);
        if (cached) return cached;
    }

    const response = await fetch(
        "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
    );

    if (!response.ok) throw new Error("FIREBASE_KEYS_UNAVAILABLE");

    const data = await response.json();
    if (!Array.isArray(data.keys)) throw new Error("INVALID_FIREBASE_KEYS");

    const cacheControl = response.headers.get("Cache-Control") || "";
    const match = cacheControl.match(/max-age=(\d+)/i);
    const maxAge = match ? Math.min(Number(match[1]), 3600) : 3600;

    firebaseJwksCache = {
        keys: data.keys,
        expiresAt: now + maxAge * 1000
    };

    return data.keys.find(key => key.kid === kid) || null;
}

async function verifyFirebaseIdToken(token) {
    if (typeof token !== "string" || token.length > 10000) {
        throw new Error("INVALID_TOKEN");
    }

    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("INVALID_TOKEN");

    const header = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1])));

    if (header.alg !== "RS256" || typeof header.kid !== "string") {
        throw new Error("INVALID_TOKEN_HEADER");
    }

    const projectId = "ai-content-agent-a9820";
    const now = Math.floor(Date.now() / 1000);

    if (
        claims.aud !== projectId ||
        claims.iss !== "https://securetoken.google.com/" + projectId ||
        typeof claims.sub !== "string" ||
        !claims.sub ||
        claims.sub.length > 128 ||
        typeof claims.email !== "string" ||
        claims.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email) ||
        !Number.isFinite(claims.exp) ||
        claims.exp <= now ||
        !Number.isFinite(claims.iat) ||
        claims.iat > now + 60 ||
        !Number.isFinite(claims.auth_time) ||
        claims.auth_time > now + 60
    ) {
        throw new Error("INVALID_TOKEN_CLAIMS");
    }

    let jwk = await getFirebaseJwk(header.kid);

    if (!jwk) jwk = await getFirebaseJwk(header.kid, true);
    if (!jwk) throw new Error("UNKNOWN_SIGNING_KEY");

    const publicKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        {
            name: "RSASSA-PKCS1-v1_5",
            hash: "SHA-256"
        },
        false,
        ["verify"]
    );

    const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        fromBase64Url(parts[2]),
        new TextEncoder().encode(parts[0] + "." + parts[1])
    );

    if (!valid) throw new Error("INVALID_TOKEN_SIGNATURE");

    return claims;
}
function getModelTable(name) {
    if (
        !APPLICATION_MODEL ||
        APPLICATION_MODEL.version !== 1 ||
        !Array.isArray(APPLICATION_MODEL.tables)
    ) return null;

    return APPLICATION_MODEL.tables.find(table => table.name === name) || null;
}

function validValue(value, type) {
    if (type === "string") return typeof value === "string" && value.length <= 10000;
    if (type === "number") return typeof value === "number" && Number.isFinite(value);
    if (type === "boolean") return typeof value === "boolean";
    if (type === "date") return typeof value === "string" &&
        value.length <= 64 && !Number.isNaN(Date.parse(value));
    if (type === "json") {
        try {
            return JSON.stringify(value).length <= 10000;
        } catch (_) {
            return false;
        }
    }
    return false;
}

async function readJson(request) {
    try {
        const contentLength = Number(request.headers.get("Content-Length") || 0);
        if (contentLength > 1048576) return null;

        const text = await request.text();
        if (!text || text.length > 1048576) return null;

        const value = JSON.parse(text);
        return value && typeof value === "object" && !Array.isArray(value)
            ? value
            : null;
    } catch {
        return null;
    }
}
async function consumeRateLimit(db, identifier, maxAttempts, windowMs) {
    const now = new Date().toISOString();
    const identifierHash = await sha256(String(identifier));

    const result = await db.prepare(`
        INSERT INTO aica_rate_limits
            (identifier_hash, window_started_at, attempts, updated_at)
        VALUES (?, ?, 1, ?)
        ON CONFLICT(identifier_hash) DO UPDATE SET
            attempts = CASE
                WHEN (julianday(excluded.updated_at) -
                      julianday(aica_rate_limits.window_started_at)) * 86400000 >= ?
                THEN 1
                ELSE aica_rate_limits.attempts + 1
            END,
            window_started_at = CASE
                WHEN (julianday(excluded.updated_at) -
                      julianday(aica_rate_limits.window_started_at)) * 86400000 >= ?
                THEN excluded.updated_at
                ELSE aica_rate_limits.window_started_at
            END,
            updated_at = excluded.updated_at
        RETURNING attempts, window_started_at
    `).bind(
        identifierHash,
        now,
        now,
        windowMs,
        windowMs
    ).first();

    if (!result) {
        throw new Error("RATE_LIMIT_RESULT_MISSING");
    }

    if (result.attempts > maxAttempts) {
        const started = Date.parse(result.window_started_at);
        const retryAfter = Math.max(
            1,
            Math.ceil((started + windowMs - Date.now()) / 1000)
        );

        return json(
            { success: false, error: "RATE_LIMITED" },
            429,
            { "Retry-After": String(retryAfter) }
        );
    }

    return null;
}
async function authRoutes(request, url, db, env) {
    const path = url.pathname;
    const method = request.method;

    if (
        method === "POST" &&
        (path === "/api/auth/register" || path === "/api/auth/login")
    ) {
        return json({
            success: false,
            error: "FIREBASE_AUTH_REQUIRED"
        }, 410);
    }

    if (path === "/api/auth/firebase" && method === "POST") {
        const clientIp = request.headers.get("CF-Connecting-IP") || "";

        if (!clientIp) {
            return json({ success: false, error: "CLIENT_IP_UNAVAILABLE" }, 503);
        }

        const ipLimit = await consumeRateLimit(
            db,
            "firebase-auth:ip:" + clientIp,
            20,
            900000
        );

        if (ipLimit) return ipLimit;

        const body = await readJson(request);
        if (!body || typeof body.idToken !== "string") {
            return json({ success: false, error: "ID_TOKEN_REQUIRED" }, 400);
        }

        let claims;

        try {
            claims = await verifyFirebaseIdToken(body.idToken);
        } catch (error) {
            console.error("FIREBASE TOKEN VERIFY ERROR:", error?.message, error?.stack);
            const unavailable = [
                "FIREBASE_KEYS_UNAVAILABLE",
                "INVALID_FIREBASE_KEYS"
            ].includes(error.message);

            return json({
                success: false,
                error: unavailable ? "AUTH_PROVIDER_UNAVAILABLE" : "INVALID_ID_TOKEN"
            }, unavailable ? 503 : 401);
        }

        const now = new Date().toISOString();
        const userId = crypto.randomUUID();
        const email = claims.email.trim().toLowerCase();

        try {
            await db.prepare(
                `INSERT INTO aica_users
                 (id, firebase_uid, email, role, created_at, updated_at)
                 VALUES (?, ?, ?, 'user', ?, ?)
                 ON CONFLICT(firebase_uid) DO UPDATE SET
                    email = excluded.email,
                    updated_at = excluded.updated_at`
            ).bind(
                userId,
                claims.sub,
                email,
                now,
                now
            ).run();
        } catch (error) {
            return json({
                success: false,
                error: "ACCOUNT_EMAIL_CONFLICT"
            }, 409);
        }

        const user = await db.prepare(
            `SELECT id, email, firebase_uid, role
             FROM aica_users
             WHERE firebase_uid = ?
             LIMIT 1`
        ).bind(claims.sub).first();

        if (!user) {
            return json({ success: false, error: "ACCOUNT_LOOKUP_FAILED" }, 500);
        }

        const sessionToken = await createSession(db, user.id);

        return json(
            {
                success: true,
                user: {
                    id: user.id,
                    email: user.email,
                    role: user.role,
                isSiteOwner: Boolean(env && env.SITE_OWNER_FIREBASE_UID && user.firebase_uid === env.SITE_OWNER_FIREBASE_UID)
                }
            },
            200,
            {
                "Set-Cookie": `${SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`
            }
        );
    }

    if (path === "/api/auth/logout" && method === "POST") {
        const token = getCookie(request);

        if (token) {
            await db.prepare(
                "DELETE FROM aica_sessions WHERE token_hash = ?"
            ).bind(await sha256(token)).run();
        }

        return json(
            { success: true },
            200,
            { "Set-Cookie": cookieOptions(0) }
        );
    }

    if (path === "/api/auth/me" && method === "GET") {
        const user = await authenticate(request, db);

        if (!user) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401);
        }

        return json({
            success: true,
            user: {
                id: user.id,
                email: user.email,
                role: user.role,
            isSiteOwner: Boolean(env && env.SITE_OWNER_FIREBASE_UID && user.firebase_uid === env.SITE_OWNER_FIREBASE_UID)
            }
        });
    }

    return null;
}


function getOwnerAdminCookie(request) {
    const raw = request.headers.get("Cookie") || "";
    const prefix = "__Host-aica_owner_session=";
    const item = raw.split(";").map(v => v.trim()).find(v => v.startsWith(prefix));
    return item ? item.slice(prefix.length) : "";
}

function ownerAdminCookieOptions(maxAge) {
    return `__Host-aica_owner_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

function hexToBytes(value) {
    if (typeof value !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(value)) {
        throw new Error("INVALID_HEX_VALUE");
    }
    return Uint8Array.from(value.match(/.{2}/g), byte => parseInt(byte, 16));
}

async function verifyOwnerAdminPassword(password, owner) {
    if (
        typeof password !== "string" ||
        password.length < 1 ||
        password.length > 256 ||
        !Number.isInteger(Number(owner.password_iterations)) ||
        Number(owner.password_iterations) < 100000 ||
        Number(owner.password_iterations) > 1000000
    ) return false;

    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
    );

    const derived = new Uint8Array(await crypto.subtle.deriveBits({
        name: "PBKDF2",
        salt: new TextEncoder().encode(owner.password_salt),
        iterations: Number(owner.password_iterations),
        hash: "SHA-256"
    }, key, 256));

    const expected = hexToBytes(owner.password_hash);
    if (derived.length !== expected.length) return false;

    let difference = 0;
    for (let i = 0; i < derived.length; i++) {
        difference |= derived[i] ^ expected[i];
    }
    return difference === 0;
}

async function ownerAdminRoutes(request, url, db, env) {
    const path = url.pathname;
    const method = request.method;

    if (!path.startsWith("/api/owner-admin/")) return null;
    // Owner-only website data API.
    if (path === "/api/owner-admin/overview" ||
        path === "/api/owner-admin/data" ||
        path.startsWith("/api/owner-admin/data/")) {

        const token = getOwnerAdminCookie(request);
        if (!token || token.length > 256) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401);
        }

        const nowIso = new Date().toISOString();
        const session = await db.prepare(
            "SELECT s.id AS session_id, o.must_change_password " +
            "FROM aica_owner_sessions s " +
            "CROSS JOIN aica_site_owner o " +
            "WHERE s.token_hash = ? AND s.expires_at > ? " +
            "AND o.id = 'owner' LIMIT 1"
        ).bind(await sha256(token), nowIso).first();

        if (!session) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401, {
                "Set-Cookie": ownerAdminCookieOptions(0)
            });
        }

        if (Number(session.must_change_password) === 1) {
            return json({ success: false, error: "PASSWORD_CHANGE_REQUIRED" }, 403);
        }

        await db.prepare(
            "UPDATE aica_owner_sessions SET last_seen_at = ? WHERE id = ?"
        ).bind(nowIso, session.session_id).run();

        const ownerFirebaseUid = env && env.SITE_OWNER_FIREBASE_UID;
        if (typeof ownerFirebaseUid !== "string" || !ownerFirebaseUid) {
            return json({ success: false, error: "SITE_OWNER_NOT_CONFIGURED" }, 503);
        }

        const owner = await db.prepare(
            "SELECT id FROM aica_users WHERE firebase_uid = ? LIMIT 1"
        ).bind(ownerFirebaseUid).first();

        if (!owner) {
            return json({ success: false, error: "SITE_OWNER_ACCOUNT_NOT_FOUND" }, 404);
        }

        if (path === "/api/owner-admin/overview") {
            if (method !== "GET") {
                return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
            }

            const tables = [];
            for (const table of (APPLICATION_MODEL?.tables || [])) {
                const count = await db.prepare(
                    'SELECT COUNT(*) AS total FROM "' + table.name + '" WHERE owner_id = ?'
                ).bind(owner.id).first();

                tables.push({
                    name: table.name,
                    fields: table.fields.map(field => ({
                        name: field.name,
                        type: field.type,
                        required: Boolean(field.required)
                    })),
                    count: Number(count?.total || 0)
                });
            }

            return json({ success: true, tables });
        }

        const dataUrl = new URL(request.url);
        dataUrl.pathname = path.replace("/api/owner-admin/data", "/api/data");
        return await dataRoutes(request, dataUrl, db, owner);
    }


    if (path === "/api/owner-admin/login" && method === "POST") {
        const body = await readJson(request);
        const adminId = typeof body?.adminId === "string" ? body.adminId.trim() : "";
        const password = typeof body?.password === "string" ? body.password : "";
        const clientIp = request.headers.get("CF-Connecting-IP") || "";

        if (
            !(/^[A-Z0-9-]{4,40}$/i.test(adminId) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminId)) ||
            !password ||
            password.length > 256 ||
            !clientIp
        ) {
            return json({ success: false, error: "INVALID_CREDENTIALS" }, 400);
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const identifierHash = await sha256(
            "owner-login:" + adminId.toLowerCase() + ":" + clientIp
        );

        const limit = await db.prepare(`
            INSERT INTO aica_owner_rate_limits
                (identifier_hash, window_started_at, attempts, updated_at)
            VALUES (?, ?, 1, ?)
            ON CONFLICT(identifier_hash) DO UPDATE SET
                attempts = CASE
                    WHEN (julianday(excluded.updated_at) -
                          julianday(aica_owner_rate_limits.window_started_at)) * 86400000 >= 900000
                    THEN 1
                    ELSE aica_owner_rate_limits.attempts + 1
                END,
                window_started_at = CASE
                    WHEN (julianday(excluded.updated_at) -
                          julianday(aica_owner_rate_limits.window_started_at)) * 86400000 >= 900000
                    THEN excluded.updated_at
                    ELSE aica_owner_rate_limits.window_started_at
                END,
                updated_at = excluded.updated_at
            RETURNING attempts
        `).bind(identifierHash, nowIso, nowIso).first();

        if (!limit || Number(limit.attempts) > 5) {
            return json({ success: false, error: "RATE_LIMITED" }, 429, {
                "Retry-After": "900"
            });
        }

        const owner = await db.prepare(`
            SELECT admin_id, email, password_hash, password_salt,
                   password_iterations, must_change_password,
                   temporary_password_expires_at
            FROM aica_site_owner
            WHERE id = 'owner' AND (admin_id = ? OR email = ?)
            LIMIT 1
        `).bind(adminId, adminId).first();

        if (!owner) {
            return json({ success: false, error: "INVALID_CREDENTIALS" }, 401);
        }

        let passwordValid = false;
        try {
            passwordValid = await verifyOwnerAdminPassword(password, owner);
        } catch {
            passwordValid = false;
        }

        if (!passwordValid) {
            return json({ success: false, error: "INVALID_CREDENTIALS" }, 401);
        }

        if (
            Number(owner.must_change_password) === 1 &&
            (!owner.temporary_password_expires_at ||
             Date.parse(owner.temporary_password_expires_at) <= now.getTime())
        ) {
            return json({ success: false, error: "TEMPORARY_PASSWORD_EXPIRED" }, 403);
        }

        const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
        const tokenHash = await sha256(token);
        const expires = new Date(now.getTime() + 7 * 86400000).toISOString();

        await db.prepare(`
            INSERT INTO aica_owner_sessions
                (id, token_hash, expires_at, created_at, last_seen_at)
            VALUES (?, ?, ?, ?, ?)
        `).bind(crypto.randomUUID(), tokenHash, expires, nowIso, nowIso).run();

        return json({
            success: true,
            owner: {
                adminId: owner.admin_id,
                email: owner.email,
                mustChangePassword: Number(owner.must_change_password) === 1
            },
            expiresAt: expires
        }, 200, {
            "Set-Cookie": `__Host-aica_owner_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800`
        });
    }

    if (path === "/api/owner-admin/me" && method === "GET") {
        const token = getOwnerAdminCookie(request);
        if (!token || token.length > 256) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401);
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const session = await db.prepare(`
            SELECT s.id AS session_id, o.admin_id, o.email,
                   o.must_change_password, o.temporary_password_expires_at
            FROM aica_owner_sessions s
            CROSS JOIN aica_site_owner o
            WHERE s.token_hash = ?
              AND s.expires_at > ?
              AND o.id = 'owner'
            LIMIT 1
        `).bind(await sha256(token), nowIso).first();

        if (!session) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401, {
                "Set-Cookie": ownerAdminCookieOptions(0)
            });
        }

        if (
            Number(session.must_change_password) === 1 &&
            (!session.temporary_password_expires_at ||
             Date.parse(session.temporary_password_expires_at) <= now.getTime())
        ) {
            return json({ success: false, error: "TEMPORARY_PASSWORD_EXPIRED" }, 403);
        }

        await db.prepare(
            "UPDATE aica_owner_sessions SET last_seen_at = ? WHERE id = ?"
        ).bind(nowIso, session.session_id).run();

        return json({
            success: true,
            owner: {
                adminId: session.admin_id,
                email: session.email,
                mustChangePassword: Number(session.must_change_password) === 1
            }
        });
    }

    if (path === "/api/owner-admin/change-password" && method === "POST") {
        const body = await readJson(request);
        const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
        const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

        if (
            currentPassword.length < 1 || currentPassword.length > 256 ||
            newPassword.length < 12 || newPassword.length > 128 ||
            !/[a-z]/.test(newPassword) ||
            !/[A-Z]/.test(newPassword) ||
            !/[0-9]/.test(newPassword) ||
            !/[^A-Za-z0-9]/.test(newPassword)
        ) {
            return json({
                success: false,
                error: "PASSWORD_POLICY_FAILED",
                message: "Use 12-128 characters with uppercase, lowercase, number and symbol."
            }, 400);
        }

        const token = getOwnerAdminCookie(request);
        if (!token || token.length > 256) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401);
        }

        const now = new Date();
        const nowIso = now.toISOString();

        const session = await db.prepare(`
            SELECT s.id AS session_id,
                   o.admin_id, o.password_hash, o.password_salt,
                   o.password_iterations, o.must_change_password,
                   o.temporary_password_expires_at
            FROM aica_owner_sessions s
            CROSS JOIN aica_site_owner o
            WHERE s.token_hash = ?
              AND s.expires_at > ?
              AND o.id = 'owner'
            LIMIT 1
        `).bind(await sha256(token), nowIso).first();

        if (!session) {
            return json({ success: false, error: "UNAUTHENTICATED" }, 401, {
                "Set-Cookie": ownerAdminCookieOptions(0)
            });
        }

        if (
            Number(session.must_change_password) === 1 &&
            (!session.temporary_password_expires_at ||
             Date.parse(session.temporary_password_expires_at) <= now.getTime())
        ) {
            return json({ success: false, error: "TEMPORARY_PASSWORD_EXPIRED" }, 403);
        }

        let currentValid = false;
        try {
            currentValid = await verifyOwnerAdminPassword(currentPassword, session);
        } catch {
            currentValid = false;
        }

        if (!currentValid) {
            return json({ success: false, error: "CURRENT_PASSWORD_INVALID" }, 401);
        }

        if (currentPassword === newPassword) {
            return json({ success: false, error: "PASSWORD_UNCHANGED" }, 400);
        }

        const salt = Array.from(
            crypto.getRandomValues(new Uint8Array(16)),
            byte => byte.toString(16).padStart(2, "0")
        ).join("");

        const passwordKey = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(newPassword),
            "PBKDF2",
            false,
            ["deriveBits"]
        );

        const derived = new Uint8Array(await crypto.subtle.deriveBits({
            name: "PBKDF2",
            salt: new TextEncoder().encode(salt),
            iterations: 310000,
            hash: "SHA-256"
        }, passwordKey, 256));

        const passwordHash = Array.from(
            derived,
            byte => byte.toString(16).padStart(2, "0")
        ).join("");

        const update = await db.prepare(`
            UPDATE aica_site_owner
            SET password_hash = ?,
                password_salt = ?,
                password_iterations = 310000,
                must_change_password = 0,
                temporary_password_expires_at = NULL,
                updated_at = ?
            WHERE id = 'owner'
        `).bind(passwordHash, salt, nowIso).run();

        if (Number(update.meta?.changes) !== 1) {
            return json({ success: false, error: "PASSWORD_UPDATE_FAILED" }, 500);
        }

        await db.prepare(`
            DELETE FROM aica_owner_sessions
            WHERE id != ?
        `).bind(session.session_id).run();

        await db.prepare(`
            UPDATE aica_owner_sessions
            SET last_seen_at = ?
            WHERE id = ?
        `).bind(nowIso, session.session_id).run();

        return json({
            success: true,
            message: "PASSWORD_CHANGED",
            mustChangePassword: false
        });
    }
    if (path === "/api/owner-admin/recovery/send-otp" && method === "POST") {
        const secret = env?.OWNER_ADMIN_OTP_SECRET;
        const resendKey = env?.RESEND_API_KEY;
        const fromEmail = env?.RESEND_FROM_EMAIL;
        const ip = request.headers.get("CF-Connecting-IP") || "";

        if (
            typeof secret !== "string" || secret.length < 32 ||
            typeof resendKey !== "string" || !resendKey ||
            typeof fromEmail !== "string" || !fromEmail ||
            !ip
        ) {
            return json({ success: false, error: "RECOVERY_UNAVAILABLE" }, 503);
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const rateHash = await sha256("owner-recovery-send:" + ip);

        const rate = await db.prepare(`
            INSERT INTO aica_owner_rate_limits
                (identifier_hash, window_started_at, attempts, updated_at)
            VALUES (?, ?, 1, ?)
            ON CONFLICT(identifier_hash) DO UPDATE SET
                attempts = CASE
                    WHEN (julianday(excluded.updated_at) -
                          julianday(aica_owner_rate_limits.window_started_at)) * 86400000 >= 900000
                    THEN 1 ELSE aica_owner_rate_limits.attempts + 1
                END,
                window_started_at = CASE
                    WHEN (julianday(excluded.updated_at) -
                          julianday(aica_owner_rate_limits.window_started_at)) * 86400000 >= 900000
                    THEN excluded.updated_at
                    ELSE aica_owner_rate_limits.window_started_at
                END,
                updated_at = excluded.updated_at
            RETURNING attempts
        `).bind(rateHash, nowIso, nowIso).first();

        if (!rate || Number(rate.attempts) > 3) {
            return json({ success: false, error: "RATE_LIMITED" }, 429);
        }

        const owner = await db.prepare(
            "SELECT email FROM aica_site_owner WHERE id = 'owner' LIMIT 1"
        ).first();

        if (!owner?.email) {
            return json({ success: false, error: "RECOVERY_UNAVAILABLE" }, 404);
        }

        const existing = await db.prepare(
            "SELECT resend_after FROM aica_owner_otps WHERE id = 'owner' LIMIT 1"
        ).first();

        if (existing?.resend_after && Date.parse(existing.resend_after) > now.getTime()) {
            return json({ success: false, error: "RESEND_COOLDOWN" }, 429);
        }

        const random = new Uint32Array(1);
        crypto.getRandomValues(random);
        const otp = String(random[0] % 1000000).padStart(6, "0");

        const hmacKey = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(secret),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["sign"]
        );

        const otpBytes = new Uint8Array(await crypto.subtle.sign(
            "HMAC", hmacKey, new TextEncoder().encode(otp)
        ));

        const otpHash = Array.from(
            otpBytes, byte => byte.toString(16).padStart(2, "0")
        ).join("");

        const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
        const resendAfter = new Date(now.getTime() + 60 * 1000).toISOString();

        await db.prepare(`
            INSERT INTO aica_owner_otps
                (id, purpose, email, otp_hash, expires_at, attempts, resend_after, created_at, updated_at)
            VALUES ('owner', 'recovery', ?, ?, ?, 0, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                purpose = 'recovery',
                email = excluded.email,
                otp_hash = excluded.otp_hash,
                expires_at = excluded.expires_at,
                attempts = 0,
                resend_after = excluded.resend_after,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at
        `).bind(owner.email, otpHash, expiresAt, resendAfter, nowIso, nowIso).run();

        try {
            const mailResponse = await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: {
                    "Authorization": "Bearer " + resendKey,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    from: fromEmail,
                    to: [owner.email],
                    subject: "Website Owner Admin password recovery",
                    text: "Your password recovery OTP is " + otp +
                        ". It expires in 5 minutes. If you did not request this, ignore this email.",
                    html: "<p>Your password recovery OTP is:</p><h2>" + otp +
                        "</h2><p>It expires in 5 minutes. If you did not request this, ignore this email.</p>"
                })
            });

            if (!mailResponse.ok) {
                throw new Error("RESEND_DELIVERY_FAILED");
            }
        } catch {
            await db.prepare(`
                DELETE FROM aica_owner_otps
                WHERE id = 'owner' AND purpose = 'recovery' AND otp_hash = ?
            `).bind(otpHash).run();

            return json({ success: false, error: "EMAIL_DELIVERY_FAILED" }, 502);
        }

        return json({
            success: true,
            message: "RECOVERY_OTP_SENT",
            expiresInSeconds: 300,
            resendAfterSeconds: 60
        });
    }

    if (path === "/api/owner-admin/recovery/reset-password" && method === "POST") {
        const secret = env?.OWNER_ADMIN_OTP_SECRET;
        if (typeof secret !== "string" || secret.length < 32) {
            return json({ success: false, error: "RECOVERY_UNAVAILABLE" }, 503);
        }

        const body = await readJson(request);
        const otp = typeof body?.otp === "string" ? body.otp.trim() : "";
        const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

        if (
            !/^\d{6}$/.test(otp) ||
            newPassword.length < 12 || newPassword.length > 128 ||
            !/[a-z]/.test(newPassword) ||
            !/[A-Z]/.test(newPassword) ||
            !/[0-9]/.test(newPassword) ||
            !/[^A-Za-z0-9]/.test(newPassword)
        ) {
            return json({ success: false, error: "INVALID_RECOVERY_INPUT" }, 400);
        }

        const now = new Date();
        const nowIso = now.toISOString();

        const otpRecord = await db.prepare(`
            SELECT otp_hash, expires_at, attempts
            FROM aica_owner_otps
            WHERE id = 'owner' AND purpose = 'recovery'
            LIMIT 1
        `).first();

        if (
            !otpRecord ||
            Date.parse(otpRecord.expires_at) <= now.getTime() ||
            Number(otpRecord.attempts) >= 5
        ) {
            return json({ success: false, error: "OTP_INVALID_OR_EXPIRED" }, 400);
        }

        const hmacKey = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(secret),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["sign"]
        );

        const suppliedBytes = new Uint8Array(await crypto.subtle.sign(
            "HMAC", hmacKey, new TextEncoder().encode(otp)
        ));

        const suppliedHash = Array.from(
            suppliedBytes, byte => byte.toString(16).padStart(2, "0")
        ).join("");

        if (suppliedHash !== otpRecord.otp_hash) {
            await db.prepare(`
                UPDATE aica_owner_otps
                SET attempts = attempts + 1, updated_at = ?
                WHERE id = 'owner' AND purpose = 'recovery'
                  AND attempts < 5 AND expires_at > ?
            `).bind(nowIso, nowIso).run();

            return json({ success: false, error: "OTP_INVALID_OR_EXPIRED" }, 400);
        }

        const salt = Array.from(
            crypto.getRandomValues(new Uint8Array(16)),
            byte => byte.toString(16).padStart(2, "0")
        ).join("");

        const passwordKey = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(newPassword),
            "PBKDF2",
            false,
            ["deriveBits"]
        );

        let derived;

        try {
            derived = new Uint8Array(await crypto.subtle.deriveBits({
                name: "PBKDF2",
                salt: new TextEncoder().encode(salt),
                iterations: 310000,
                hash: "SHA-256"
            }, passwordKey, 256));
        } catch (error) {
            console.error("OWNER ADMIN RECOVERY PBKDF2 ERROR:", JSON.stringify({
                name: error?.name || "UNKNOWN",
                message: error?.message || "No error message",
                iterations: 310000,
                saltBytes: new TextEncoder().encode(salt).length
            }));
            throw error;
        }

        const passwordHash = Array.from(
            derived, byte => byte.toString(16).padStart(2, "0")
        ).join("");

        // Atomic D1 batch: update password, consume OTP and revoke sessions.
        const resetResults = await db.batch([
            db.prepare(`
                UPDATE aica_site_owner
                SET password_hash = ?,
                    password_salt = ?,
                    password_iterations = 310000,
                    must_change_password = 0,
                    temporary_password_expires_at = NULL,
                    updated_at = ?
                WHERE id = 'owner'
                  AND EXISTS (
                      SELECT 1 FROM aica_owner_otps
                      WHERE id = 'owner'
                        AND purpose = 'recovery'
                        AND otp_hash = ?
                        AND expires_at > ?
                        AND attempts < 5
                  )
            `).bind(passwordHash, salt, nowIso, suppliedHash, nowIso),

            db.prepare(`
                DELETE FROM aica_owner_otps
                WHERE id = 'owner'
                  AND purpose = 'recovery'
                  AND otp_hash = ?
                  AND EXISTS (
                      SELECT 1 FROM aica_site_owner
                      WHERE id = 'owner' AND password_hash = ?
                  )
            `).bind(suppliedHash, passwordHash),

            db.prepare(`
                DELETE FROM aica_owner_sessions
                WHERE EXISTS (
                    SELECT 1 FROM aica_site_owner
                    WHERE id = 'owner' AND password_hash = ?
                )
            `).bind(passwordHash)
        ]);

        if (Number(resetResults?.[0]?.meta?.changes) !== 1) {
            return json({ success: false, error: "OTP_INVALID_OR_EXPIRED" }, 400);
        }

        return json({
            success: true,
            message: "PASSWORD_RESET_SUCCESSFUL"
        });
    }
    if (path === "/api/owner-admin/logout" && method === "POST") {
        const token = getOwnerAdminCookie(request);

        if (token && token.length <= 256) {
            await db.prepare(
                "DELETE FROM aica_owner_sessions WHERE token_hash = ?"
            ).bind(await sha256(token)).run();
        }

        return json({ success: true }, 200, {
            "Set-Cookie": ownerAdminCookieOptions(0)
        });
    }

    return json({ success: false, error: "NOT_FOUND" }, 404);
}
async function publicDataRoutes(request, url, db, env) {
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "api" || parts[1] !== "public" || parts[2] !== "data") return null;

    if (request.method !== "GET") {
        return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
    }

    const tableName = parts[3];
    const allowedTables = ["services", "portfolio", "testimonials"];
    if (!allowedTables.includes(tableName) || parts.length !== 4) {
        return json({ success: false, error: "NOT_FOUND" }, 404);
    }

    const ownerFirebaseUid = env && env.SITE_OWNER_FIREBASE_UID;
    if (typeof ownerFirebaseUid !== "string" || !ownerFirebaseUid) {
        return json({ success: false, error: "SITE_OWNER_NOT_CONFIGURED" }, 503);
    }

    const table = getModelTable(tableName);
    if (!table || !Array.isArray(table.fields) || !table.fields.length) {
        return json({ success: false, error: "TABLE_NOT_FOUND" }, 404);
    }

    const owner = await db.prepare(
        "SELECT id FROM aica_users WHERE firebase_uid = ? LIMIT 1"
    ).bind(ownerFirebaseUid).first();

    if (!owner) {
        return json({ success: true, records: [] });
    }

    const columns = table.fields.map(field => '"' + field.name + '"').join(", ");
    const result = await db.prepare(
        'SELECT ' + columns + ' FROM "' + table.name + '" WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50'
    ).bind(owner.id).all();

    return json({ success: true, records: result.results || [] });
}

async function dataRoutes(request, url, db, user, isSiteOwner) {
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "api" || parts[1] !== "data" || !parts[2]) return null;

    const table = getModelTable(parts[2]);
    if (!table) return json({ success: false, error: "TABLE_NOT_FOUND" }, 404);

    const tableName = `"${table.name}"`;
    const fields = table.fields;
    const allowed = new Map(fields.map(field => [field.name, field]));
    const recordId = parts[3] || "";
    const method = request.method;

    if (method === "GET" && !recordId) {
        const result = isSiteOwner
            ? await db.prepare(`SELECT * FROM ${tableName} ORDER BY created_at DESC LIMIT 100`).all()
            : await db.prepare(`SELECT * FROM ${tableName} WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50`).bind(user.id).all();
        return json({ success: true, records: result.results || [] });
    }

    if (method === "POST" && !recordId) {
        const contentType = request.headers.get("Content-Type") || "";
        if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
            return json({ success: false, error: "UNSUPPORTED_CONTENT_TYPE" }, 415);
        }

        const body = await readJson(request);
        if (!body) {
            return json({ success: false, error: "INVALID_JSON" }, 400);
        }
        const keys = Object.keys(body);
        if (keys.length > fields.length) {
            return json({ success: false, error: "INVALID_FIELDS" }, 400);
        }

        for (const key of keys) {
            if (!allowed.has(key) || !validValue(body[key], allowed.get(key).type)) {
                return json({ success: false, error: "INVALID_FIELD_VALUE" }, 400);
            }
        }

        for (const field of fields) {
            if (field.required && !Object.prototype.hasOwnProperty.call(body, field.name)) {
                return json({ success: false, error: "REQUIRED_FIELD_MISSING" }, 400);
            }
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const columns = ["id", "owner_id", "created_at", "updated_at", ...keys];
        const values = [id, user.id, now, now, ...keys.map(key =>
            allowed.get(key).type === "json" ? JSON.stringify(body[key]) : body[key]
        )];
        const placeholders = columns.map(() => "?").join(", ");
        const columnSql = columns.map(column => `"${column}"`).join(", ");

        await db.prepare(
            `INSERT INTO ${tableName} (${columnSql}) VALUES (${placeholders})`
        ).bind(...values).run();

        return json({ success: true, id }, 201);
    }

    if (recordId && !/^[a-f0-9-]{36}$/i.test(recordId)) {
        return json({ success: false, error: "INVALID_RECORD_ID" }, 400);
    }

    if (method === "GET" && recordId) {
        const record = isSiteOwner
            ? await db.prepare(`SELECT * FROM ${tableName} WHERE id = ? LIMIT 1`).bind(recordId).first()
            : await db.prepare(`SELECT * FROM ${tableName} WHERE id = ? AND owner_id = ? LIMIT 1`).bind(recordId, user.id).first();
        return record ? json({ success: true, record }) : json({ success: false, error: "RECORD_NOT_FOUND" }, 404);
    }

    if ((method === "PUT" || method === "PATCH") && recordId) {
        const contentType = request.headers.get("Content-Type") || "";
        if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
            return json({ success: false, error: "UNSUPPORTED_CONTENT_TYPE" }, 415);
        }

        const body = await readJson(request);
        if (!body) {
            return json({ success: false, error: "INVALID_JSON" }, 400);
        }

        const keys = Object.keys(body);

        if (!keys.length || keys.length > fields.length) {
            return json({ success: false, error: "INVALID_FIELDS" }, 400);
        }

        for (const key of keys) {
            if (!allowed.has(key) || !validValue(body[key], allowed.get(key).type)) {
                return json({ success: false, error: "INVALID_FIELD_VALUE" }, 400);
            }
        }

        const assignments = keys.map(key => `"${key}" = ?`);
        assignments.push('"updated_at" = ?');
        const values = keys.map(key =>
            allowed.get(key).type === "json" ? JSON.stringify(body[key]) : body[key]
        );
        values.push(new Date().toISOString(), recordId);
        const updateWhere = isSiteOwner ? "WHERE id = ?" : "WHERE id = ? AND owner_id = ?";
        if (!isSiteOwner) values.push(user.id);
        const result = await db.prepare(
            `UPDATE ${tableName} SET ${assignments.join(", ")} ${updateWhere}`
        ).bind(...values).run();

        if (!result.meta || result.meta.changes !== 1) {
            return json({ success: false, error: "RECORD_NOT_FOUND" }, 404);
        }
        return json({ success: true });
    }

    if (method === "DELETE" && recordId) {
        const deleteWhere = isSiteOwner ? "WHERE id = ?" : "WHERE id = ? AND owner_id = ?";
        const deleteValues = isSiteOwner ? [recordId] : [recordId, user.id];
        const result = await db.prepare(
            `DELETE FROM ${tableName} ${deleteWhere}`
        ).bind(...deleteValues).run();

        if (!result.meta || result.meta.changes !== 1) {
            return json({ success: false, error: "RECORD_NOT_FOUND" }, 404);
        }
        return json({ success: true });
    }

    return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
}


async function cleanupExpiredAuthRecords(db) {
    if (!db || typeof db.batch !== "function") return;

    const now = new Date();
    const expiredBefore = now.toISOString();
    const staleBefore = new Date(
        now.getTime() - 24 * 60 * 60 * 1000
    ).toISOString();

    try {
        await db.batch([
            db.prepare(`
                DELETE FROM aica_sessions
                WHERE id IN (
                    SELECT id FROM aica_sessions
                    WHERE expires_at <= ?
                    LIMIT 500
                )
            `).bind(expiredBefore),
            db.prepare(`
                DELETE FROM aica_rate_limits
                WHERE identifier_hash IN (
                    SELECT identifier_hash FROM aica_rate_limits
                    WHERE updated_at <= ?
                    LIMIT 500
                )
            `).bind(staleBefore)
        ]);
    } catch (error) {
        console.error("AUTH_CLEANUP_FAILED:", error?.message || error);
    }
}
export default {
    async scheduled(controller, env) {
        if (!env.DB) return;
        await cleanupExpiredAuthRecords(env.DB);
    },

    async fetch(request, env) {
        try {
            const url = new URL(request.url);
            const isApiRequest = url.pathname === "/api" || url.pathname.startsWith("/api/");

            if (isApiRequest && !env.DB) {
                return json({ success: false, error: "DATABASE_UNAVAILABLE" }, 503);
            }

            const origin = request.headers.get("Origin");

            if (origin && origin !== url.origin) {
                return json({ success: false, error: "ORIGIN_NOT_ALLOWED" }, 403);
            }

            if (
                request.method !== "GET" &&
                request.method !== "HEAD" &&
                request.headers.get("Origin") !== url.origin
            ) {
                return json({ success: false, error: "ORIGIN_REQUIRED" }, 403);
            }

            if (request.method === "OPTIONS") {
                return new Response(null, { status: 204 });
            }

            if (!isApiRequest) {
                if (request.method !== "GET" && request.method !== "HEAD") {
                    return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
                }

                if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
                    return json({ success: false, error: "STATIC_ASSETS_UNAVAILABLE" }, 503);
                }

                return await env.ASSETS.fetch(request);
            }

            const publicDataResponse = await publicDataRoutes(request, url, env.DB, env);
            if (publicDataResponse) return publicDataResponse;

            const ownerAdminResponse = await ownerAdminRoutes(request, url, env.DB, env);
            if (ownerAdminResponse) return ownerAdminResponse;

            const authResponse = await authRoutes(request, url, env.DB, env);
            if (authResponse) return authResponse;

            const user = await authenticate(request, env.DB);
            if (!user) return json({ success: false, error: "UNAUTHENTICATED" }, 401);

            const isSiteOwner = Boolean(env.SITE_OWNER_FIREBASE_UID && user.firebase_uid === env.SITE_OWNER_FIREBASE_UID);
            const dataResponse = await dataRoutes(request, url, env.DB, user, isSiteOwner);
            if (dataResponse) return dataResponse;

            return json({ success: false, error: "NOT_FOUND" }, 404);
        } catch (error) {
            const message = error && error.message;
            if (message === "BODY_TOO_LARGE") {
                return json({ success: false, error: message }, 413);
            }
            if (message === "UNSUPPORTED_CONTENT_TYPE") {
                return json({ success: false, error: message }, 415);
            }
            if (message === "INVALID_JSON" || message === "INVALID_JSON_OBJECT") {
                return json({ success: false, error: message }, 400);
            }
            console.error("WORKER INTERNAL EXCEPTION:", error);
            return json({ success: false, error: "INTERNAL_ERROR" }, 500);
        }
    }
};
