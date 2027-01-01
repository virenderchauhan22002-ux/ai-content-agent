const express = require("express");
const crypto = require("crypto");
const { promisify } = require("util");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { requireBuilderUser } = require("../middleware/auth");

const router = express.Router();
const db = getFirestore();
const scrypt = promisify(crypto.scrypt);

const projects = db.collection("websiteBuilderProjects");
const ownerAdmins = db.collection("websiteOwnerAdmins");
const sessions = db.collection("websiteOwnerAdminSessions");
const rateLimits = db.collection("websiteOwnerAdminRateLimits");

const SESSION_HOURS = 12;
const INVITATION_HOURS = 24;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;

function validProjectId(value) {
    return /^[a-f0-9-]{36}$/i.test(String(value || ""));
}

function normalizeEmail(value) {
    return String(value || "").trim().toLowerCase();
}

function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function accountId(projectId, email) {
    return crypto.createHash("sha256")
        .update(`${projectId}:${normalizeEmail(email)}`)
        .digest("hex");
}

function hashToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derived = await scrypt(password, salt, 64);
    return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
    try {
        const [saltHex, hashHex] = String(storedHash || "").split(":");
        if (!saltHex || !hashHex) return false;

        const expected = Buffer.from(hashHex, "hex");
        const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);

        return expected.length === actual.length &&
            crypto.timingSafeEqual(expected, actual);
    } catch {
        return false;
    }
}

async function consumeRateLimit(key, maxAttempts, windowMs) {
    const ref = rateLimits.doc(hashToken(key));
    const now = Date.now();

    return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        const data = snapshot.exists ? snapshot.data() : {};
        const startedAt = data.windowStartedAt?.toMillis?.() || 0;

        const expired = !startedAt || now - startedAt >= windowMs;
        const count = expired ? 1 : Number(data.count || 0) + 1;
        const windowStartedAt = expired ? now : startedAt;

        transaction.set(ref, {
            count,
            windowStartedAt: Timestamp.fromMillis(windowStartedAt),
            updatedAt: FieldValue.serverTimestamp()
        });

        return count <= maxAttempts;
    });
}

async function getProject(projectId) {
    if (!validProjectId(projectId)) return null;

    const ref = projects.doc(projectId);
    const snapshot = await ref.get();

    if (!snapshot.exists) return null;

    return { ref, data: snapshot.data() || {} };
}

function getBearerToken(req) {
    const header = String(req.headers.authorization || "");
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : "";
}

// Verify a separate Customer Owner Admin session.
async function requireOwnerAdmin(req, res, next) {
    try {
        const projectId = req.params.projectId;
        const token = getBearerToken(req);

        if (!validProjectId(projectId) || !token || token.length > 500) {
            return res.status(401).json({
                success: false,
                message: "Owner Admin authentication required."
            });
        }

        const sessionRef = sessions.doc(hashToken(token));
        const sessionSnapshot = await sessionRef.get();

        if (!sessionSnapshot.exists) {
            return res.status(401).json({
                success: false,
                message: "Owner Admin session is invalid or expired."
            });
        }

        const session = sessionSnapshot.data() || {};
        const expiresAt = session.expiresAt?.toMillis?.() || 0;

        if (
            session.projectId !== projectId ||
            session.revoked === true ||
            expiresAt <= Date.now()
        ) {
            return res.status(401).json({
                success: false,
                message: "Owner Admin session is invalid or expired."
            });
        }

        const projectSnapshot = await projects.doc(projectId).get();
        const project = projectSnapshot.exists ? projectSnapshot.data() || {} : {};

        if (!projectSnapshot.exists || project.ownerAdminEnabled !== true) {
            return res.status(401).json({
                success: false,
                message: "Owner Admin access is disabled or the project is unavailable."
            });
        }

        const accountRef = ownerAdmins.doc(session.adminId);
        const accountSnapshot = await accountRef.get();

        const account = accountSnapshot.exists ? accountSnapshot.data() || {} : {};
        const invitationExpiry = account.temporaryPasswordExpiresAt?.toMillis?.() || 0;
        const validFirstLogin =
            account.status === "invited" &&
            account.mustChangePassword === true &&
            invitationExpiry > Date.now();

        if (!accountSnapshot.exists || account.projectId !== projectId || (account.status !== "active" && !validFirstLogin)) {
            return res.status(401).json({
                success: false,
                message: "Owner Admin account is unavailable."
            });
        }

        req.ownerAdmin = {
            projectId,
            adminId: session.adminId,
            email: accountSnapshot.data().email,
            mustChangePassword: accountSnapshot.data().mustChangePassword === true,
            sessionRef
        };

        return next();
    } catch (error) {
        console.error("Owner Admin session verification error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not verify Owner Admin session."
        });
    }
}

// Explicit invitation: only the verified owner of the project can activate it.
router.post("/:projectId/invite", requireBuilderUser, async (req, res) => {
    try {
        const projectId = req.params.projectId;
        const project = await getProject(projectId);

        if (!project || project.data.ownerUid !== req.builderUser.uid) {
            return res.status(404).json({
                success: false,
                message: "Project not found."
            });
        }

        const email = normalizeEmail(req.body?.email);

        if (!validEmail(email)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid Owner Admin email address."
            });
        }

        if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
            return res.status(503).json({
                success: false,
                message: "Owner Admin email delivery is not configured."
            });
        }

        const allowed = await consumeRateLimit(
            `invite:${projectId}:${req.builderUser.uid}`,
            3,
            60 * 60 * 1000
        );

        if (!allowed) {
            return res.status(429).json({
                success: false,
                message: "Too many invitations. Try again later."
            });
        }

        const id = accountId(projectId, email);
        const accountRef = ownerAdmins.doc(id);
        const existing = await accountRef.get();

        if (existing.exists) {
            return res.status(409).json({
                success: false,
                message: "An active Owner Admin account already exists for this email."
            });
        }

        const temporaryPassword = crypto.randomBytes(18).toString("base64url");
        const passwordHash = await hashPassword(temporaryPassword);
        const invitationId = crypto.randomUUID();
        const expiresAt = Timestamp.fromMillis(
            Date.now() + INVITATION_HOURS * 60 * 60 * 1000
        );

        await accountRef.set({
            projectId,
            email,
            passwordHash,
            status: "invited",
            mustChangePassword: true,
            temporaryPasswordExpiresAt: expiresAt,
            invitationId,
            createdByUid: req.builderUser.uid,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        });

        try {
            const { Resend } = require("resend");
            const resend = new Resend(process.env.RESEND_API_KEY);

            const result = await resend.emails.send({
                from: process.env.RESEND_FROM_EMAIL,
                to: email,
                subject: "Your website Owner Admin invitation",
                text:
                    `You have been invited as Owner Admin for ${project.data.name || "a website"}.\n\n` +
                    `Temporary password: ${temporaryPassword}\n\n` +
                    `This password expires in 24 hours. Sign in to your website Owner Admin page and change it immediately.`,
                html:
                    `<p>You have been invited as Owner Admin for <strong>${escapeHtml(project.data.name || "your website")}</strong>.</p>` +
                    `<p>Temporary password:</p>` +
                    `<p><strong>${escapeHtml(temporaryPassword)}</strong></p>` +
                    `<p>This password expires in 24 hours. Change it after your first login.</p>`
            });

            if (result?.error) {
                throw new Error(result.error.message || "Email delivery failed.");
            }
        } catch (emailError) {
            await accountRef.delete().catch(() => {});
            console.error("Owner Admin invitation email error:", emailError.message);

            return res.status(502).json({
                success: false,
                message: "Invitation email could not be delivered. Please try again."
            });
        }

        await project.ref.update({
            ownerAdminEnabled: true,
            ownerAdminEmail: email,
            ownerAdminInvitedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(201).json({
            success: true,
            invited: true,
            message: "Owner Admin invitation sent successfully."
        });
    } catch (error) {
        console.error("Owner Admin invitation error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not create Owner Admin invitation."
        });
    }
});

// Customer Owner Admin login. This does not use AICA Platform Login.
router.post("/:projectId/login", async (req, res) => {
    try {
        const projectId = req.params.projectId;
        const email = normalizeEmail(req.body?.email);
        const password = String(req.body?.password || "");

        if (!validProjectId(projectId) || !validEmail(email) || !password || password.length > 256) {
            return res.status(400).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const allowed = await consumeRateLimit(
            `login:${projectId}:${email}:${req.ip || "unknown"}`,
            MAX_LOGIN_ATTEMPTS,
            LOGIN_WINDOW_MS
        );

        if (!allowed) {
            return res.status(429).json({
                success: false,
                message: "Too many login attempts. Try again in 15 minutes."
            });
        }

        const id = accountId(projectId, email);
        const accountRef = ownerAdmins.doc(id);
        const snapshot = await accountRef.get();

        if (!snapshot.exists) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const account = snapshot.data() || {};
        const valid = await verifyPassword(password, account.passwordHash);

        if (!valid || account.status !== "invited" && account.status !== "active") {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        if (account.mustChangePassword === true) {
            const invitationExpiry = account.temporaryPasswordExpiresAt?.toMillis?.() || 0;

            if (!invitationExpiry || invitationExpiry <= Date.now()) {
                return res.status(401).json({
                    success: false,
                    message: "Your temporary password has expired. Ask the website owner to send a new invitation."
                });
            }
        }

        const token = crypto.randomBytes(32).toString("base64url");
        const tokenHash = hashToken(token);
        const expiresAt = Timestamp.fromMillis(
            Date.now() + SESSION_HOURS * 60 * 60 * 1000
        );

        await sessions.doc(tokenHash).create({
            projectId,
            adminId: id,
            expiresAt,
            revoked: false,
            createdAt: FieldValue.serverTimestamp()
        });

        await accountRef.update({
            lastLoginAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        });

        return res.json({
            success: true,
            sessionToken: token,
            expiresAt: expiresAt.toDate().toISOString(),
            email,
            mustChangePassword: account.mustChangePassword === true
        });
    } catch (error) {
        console.error("Owner Admin login error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not sign in to Owner Admin."
        });
    }
});

// Read current Owner Admin session state.
router.get("/:projectId/session", requireOwnerAdmin, async (req, res) => {
    return res.json({
        success: true,
        email: req.ownerAdmin.email,
        projectId: req.ownerAdmin.projectId,
        mustChangePassword: req.ownerAdmin.mustChangePassword
    });
});

// First-login password change and later password updates.
router.post("/:projectId/change-password", requireOwnerAdmin, async (req, res) => {
    try {
        const password = String(req.body?.newPassword || "");

        if (password.length < 12 || password.length > 128) {
            return res.status(400).json({
                success: false,
                message: "New password must contain 12 to 128 characters."
            });
        }

        const passwordHash = await hashPassword(password);
        const accountRef = ownerAdmins.doc(req.ownerAdmin.adminId);

        await accountRef.update({
            passwordHash,
            status: "active",
            mustChangePassword: false,
            temporaryPasswordExpiresAt: null,
            passwordChangedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        });

        return res.json({
            success: true,
            mustChangePassword: false,
            message: "Owner Admin password updated successfully."
        });
    } catch (error) {
        console.error("Owner Admin password update error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not update Owner Admin password."
        });
    }
});

// Revoke the current session.
router.post("/:projectId/logout", requireOwnerAdmin, async (req, res) => {
    try {
        await req.ownerAdmin.sessionRef.update({
            revoked: true,
            revokedAt: FieldValue.serverTimestamp()
        });

        return res.json({ success: true, message: "Signed out successfully." });
    } catch (error) {
        console.error("Owner Admin logout error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not sign out."
        });
    }
});

module.exports = {
    router,
    requireOwnerAdmin
};


