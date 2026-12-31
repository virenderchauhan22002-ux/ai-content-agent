const express = require("express");
const crypto = require("crypto");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");
const { Resend } = require("resend");

const router = express.Router();
const auth = getAuth();
const db = getFirestore();

const resendConfigured = Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM_EMAIL);
const resend = resendConfigured ? new Resend(process.env.RESEND_API_KEY) : null;
const INVITE_WINDOW_MS = 60 * 60 * 1000;
const INVITE_MAX = 5;
const TEMP_PASSWORD_TTL_MS = 24 * 60 * 60 * 1000;

function getBearerToken(req) {
    const header = String(req.headers.authorization || "");
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : "";
}

function isExpired(value) {
    if (!value) return false;
    const millis = typeof value.toMillis === "function"
        ? value.toMillis()
        : new Date(value).getTime();
    return !Number.isFinite(millis) || millis <= Date.now();
}

async function requirePlatformAdmin(req, res, next) {
    try {
        const token = getBearerToken(req);
        if (!token) {
            return res.status(401).json({ success: false, message: "Authentication required." });
        }

        const decoded = await auth.verifyIdToken(token, true);
        const snapshot = await db.collection("admins").doc(decoded.uid).get();

        if (!snapshot.exists) {
            return res.status(403).json({ success: false, message: "Admin access denied." });
        }

        const data = snapshot.data() || {};
        if (
            String(data.role || "").trim().toLowerCase() !== "admin" ||
            data.mustChangePassword === true ||
            isExpired(data.temporaryPasswordExpiresAt)
        ) {
            return res.status(403).json({ success: false, message: "An active permanent Admin account is required." });
        }

        req.platformAdmin = decoded;
        next();
    } catch {
        return res.status(401).json({ success: false, message: "Authentication could not be verified." });
    }
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
}

async function consumeInviteRateLimit(adminUid, ip) {
    const now = Date.now();

    const identifiers = [
        crypto.createHash("sha256").update(`admin:${adminUid}`).digest("hex"),
        crypto.createHash("sha256").update(`ip:${ip}`).digest("hex")
    ];

    const refs = identifiers.map(id =>
        db.collection("adminInviteRateLimits").doc(id)
    );

    return db.runTransaction(async transaction => {
        const snapshots = await Promise.all(
            refs.map(ref => transaction.get(ref))
        );

        const updates = snapshots.map(snapshot => {
            const data = snapshot.exists ? snapshot.data() : {};
            const previousStart = data.windowStartedAt?.toMillis?.() ?? 0;
            const previousCount = Number(data.count) || 0;

            const expired =
                !Number.isFinite(previousStart) ||
                previousStart <= 0 ||
                now - previousStart >= INVITE_WINDOW_MS;

            return {
                startedAt: expired ? now : previousStart,
                count: expired ? 0 : previousCount
            };
        });

        if (updates.some(item => item.count >= INVITE_MAX)) {
            return false;
        }

        refs.forEach((ref, index) => {
            const item = updates[index];

            transaction.set(ref, {
                windowStartedAt: Timestamp.fromMillis(item.startedAt),
                count: item.count + 1,
                updatedAt: Timestamp.fromMillis(now),
                expiresAt: Timestamp.fromMillis(now + (2 * 60 * 60 * 1000))
            });
        });

        return true;
    });
}
router.post("/invitations", requirePlatformAdmin, async (req, res) => {
  if (!resendConfigured) {
    return res.status(503).json({
      success: false,
      message: "Admin email invitations are not configured on this server."
    });
  }

    let createdUser = null;
    let adminRef = null;

    try {
        const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
        const allowed = await consumeInviteRateLimit(req.platformAdmin.uid, ip);

        if (!allowed) {
            return res.status(429).json({
                success: false,
                message: "Admin invite limit reached. Try again later."
            });
        }

        const email = String(req.body?.email || "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
            return res.status(400).json({ success: false, message: "Enter a valid email address." });
        }

        try {
            await auth.getUserByEmail(email);
            return res.status(409).json({ success: false, message: "An account already exists with this email." });
        } catch (error) {
            if (error.code !== "auth/user-not-found") throw error;
        }

        const temporaryPassword = crypto.randomBytes(24).toString("base64url");
        const expiresAt = Date.now() + TEMP_PASSWORD_TTL_MS;

        createdUser = await auth.createUser({
            email,
            password: temporaryPassword,
            emailVerified: false,
            disabled: false
        });

        adminRef = db.collection("admins").doc(createdUser.uid);
        const temporaryPasswordCreatedAt = Date.now();
        await adminRef.create({
            temporaryPasswordCreatedAt: Timestamp.fromMillis(temporaryPasswordCreatedAt),
            role: "admin",
            email,
            mustChangePassword: true,
            temporaryPasswordExpiresAt: Timestamp.fromMillis(expiresAt),
            createdAt: Timestamp.now(),
            createdBy: req.platformAdmin.uid
        });

        const result = await resend.emails.send({
            from: process.env.RESEND_FROM_EMAIL,
            to: [email],
            subject: "AI Content Agent ΓÇö Temporary Admin access",
            html: `
              <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
                <h2>AI Content Agent Admin invitation</h2>
                <p>Your temporary Admin login has been created.</p>
                <p><b>Admin ID:</b> ${escapeHtml(email)}</p>
                <p><b>Temporary password:</b></p>
                <p style="padding:12px;background:#f3f4f6;font-family:monospace;word-break:break-all">${escapeHtml(temporaryPassword)}</p>
                <p>This password expires in 24 hours. After login, you must set a new password before accessing Admin features.</p>
                <p>If you were not expecting this invitation, contact the platform owner.</p>
              </div>`
        });

        if (result.error) {
            throw new Error("Temporary Admin invitation email could not be sent.");
        }

        return res.status(201).json({
            success: true,
            message: "Temporary Admin invitation sent. The password was not returned to the browser."
        });
    } catch (error) {
        if (adminRef) {
            try { await adminRef.delete(); } catch {}
        }
        if (createdUser) {
            try { await auth.deleteUser(createdUser.uid); } catch {}
        }

        console.error("Platform Admin invitation failed:", error.message || "Unknown error");
        return res.status(500).json({
            success: false,
            message: "Unable to create the Admin invitation. No temporary credentials were retained."
        });
    }
});

router.post("/complete-password-change", async (req, res) => {
    try {
        const token = getBearerToken(req);
        if (!token) {
            return res.status(401).json({ success: false, message: "Authentication required." });
        }

        const decoded = await auth.verifyIdToken(token, true);
        const ref = db.collection("admins").doc(decoded.uid);
        const snapshot = await ref.get();

        if (!snapshot.exists) {
            return res.status(403).json({ success: false, message: "Admin access denied." });
        }

        const data = snapshot.data() || {};
        if (
            String(data.role || "").trim().toLowerCase() !== "admin" ||
            data.mustChangePassword !== true ||
            !data.temporaryPasswordExpiresAt ||
            isExpired(data.temporaryPasswordExpiresAt)
        ) {
            return res.status(403).json({ success: false, message: "Temporary Admin access is invalid or expired." });
        }

        const firebaseUser = await auth.getUser(decoded.uid);
        const passwordUpdatedAt = Date.parse(firebaseUser.metadata.passwordUpdatedAt || "");

        const temporaryCreatedAt = data.temporaryPasswordCreatedAt?.toMillis?.()
            ?? new Date(data.temporaryPasswordCreatedAt).getTime();

        if (
            !Number.isFinite(passwordUpdatedAt) ||
            !Number.isFinite(temporaryCreatedAt) ||
            passwordUpdatedAt <= temporaryCreatedAt
        ) {
            return res.status(403).json({
                success: false,
                message: "Set a new permanent password before continuing."
            });
        }

        await ref.update({
            mustChangePassword: false,
            temporaryPasswordExpiresAt: null,
            passwordChangedAt: Timestamp.now()
        });

        return res.json({ success: true, message: "Admin password change confirmed." });
    } catch {
        return res.status(401).json({ success: false, message: "Password change confirmation failed." });
    }
});

module.exports = router;
