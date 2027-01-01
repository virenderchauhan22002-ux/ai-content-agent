const express = require("express");
const crypto = require("crypto");
const { Resend } = require("resend");
const { createCustomerSiteAuth } = require("../middleware/customer-site-auth");

const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 5;

function normalizeEmail(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;",
        '"': "&quot;", "'": "&#39;"
    })[char]);
}

function createCustomerAuthRouter({
    db,
    securityService,
    accountService,
    sessionService,
    mailer = null,
    clock = () => Date.now()
} = {}) {
    if (!db || !accountService || !sessionService) {
        throw new Error("Customer auth dependencies are required.");
    }

    const router = express.Router({ mergeParams: true });
    const requireSite = createCustomerSiteAuth({ securityService });

    async function getPublishedSiteUrl(req) {
        const snapshot = await db.collection("websiteBuilderRuntimes")
            .doc(req.params.projectId).get();

        if (!snapshot.exists) return null;

        const runtime = snapshot.data() || {};

        if (
            runtime.projectId !== req.params.projectId ||
            runtime.ownerUid !== req.customerSite.ownerUid ||
            runtime.status !== "running" ||
            runtime.healthCheck !== true ||
            typeof runtime.deploymentUrl !== "string"
        ) return null;

        try {
            const url = new URL(runtime.deploymentUrl);
            return url.protocol === "https:" ? url.origin : null;
        } catch {
            return null;
        }
    }

    async function sendEmail(message) {
        if (mailer) return mailer(message);

        if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
            throw new Error("Customer email delivery is not configured.");
        }

        const resend = new Resend(process.env.RESEND_API_KEY);
        const result = await resend.emails.send({
            from: process.env.RESEND_FROM_EMAIL,
            to: message.to,
            subject: message.subject,
            text: message.text,
            html: message.html
        });

        if (result?.error) {
            throw new Error("Customer email delivery failed.");
        }
    }

    async function checkRateLimit(req, action, email) {
        const identity = [
            req.params.projectId,
            action,
            normalizeEmail(email),
            req.ip || "unknown"
        ].join("|");

        const id = crypto.createHash("sha256")
            .update(identity).digest("hex");

        const ref = db.collection("customerWebsiteAuthRateLimits").doc(id);
        const now = clock();

        return db.runTransaction(async transaction => {
            const snapshot = await transaction.get(ref);
            const current = snapshot.exists ? snapshot.data() : {};
            const expired = !current.windowStartedAt ||
                now - current.windowStartedAt >= RATE_WINDOW_MS;

            const count = expired ? 0 : Number(current.count || 0);

            if (count >= RATE_LIMIT) return false;

            transaction.set(ref, {
                projectId: req.params.projectId,
                action,
                windowStartedAt: expired ? now : current.windowStartedAt,
                count: count + 1,
                updatedAt: now
            });

            return true;
        });
    }

    async function limited(req, res, action, email) {
        const allowed = await checkRateLimit(req, action, email);

        if (!allowed) {
            res.status(429).json({
                success: false,
                message: "Too many requests. Please try again later."
            });
            return false;
        }

        return true;
    }

    router.use(requireSite);

    router.post("/register", async (req, res) => {
        try {
            const projectId = req.params.projectId;
            const email = normalizeEmail(req.body?.email);
            const password = req.body?.password;
            const displayName = typeof req.body?.displayName === "string"
                ? req.body.displayName.trim().slice(0, 100)
                : "";

            if (!validEmail(email) || typeof password !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "A valid email and password are required."
                });
            }

            if (!await limited(req, res, "register", email)) return;

            const siteUrl = await getPublishedSiteUrl(req);

            if (!siteUrl) {
                return res.status(503).json({
                    success: false,
                    message: "This website is not published and healthy yet. Registration is temporarily unavailable."
                });
            }

            const result = await accountService.registerCustomerWithVerification({
                projectId,
                ownerUid: req.customerSite.ownerUid,
                email,
                password,
                displayName
            });

            const link = new URL("/verify-email", siteUrl);
            link.searchParams.set("token", result.verificationToken);

            try {
                await sendEmail({
                    to: email,
                    subject: "Verify your website account",
                    text: `Verify your email using this link: ${link.toString()}`,
                    html: `<p>Please verify your email address.</p><p><a href="${escapeHtml(link.toString())}">Verify email</a></p>`
                });
            } catch (error) {
                console.error("Customer verification email failed:", error.message);
                return res.status(503).json({
                    success: false,
                    message: "Verification email could not be sent. Please try again later."
                });
            }

            return res.status(201).json({
                success: true,
                message: "Account created. Please check your email to verify it."
            });
        } catch (error) {
            const duplicate = /already exists|duplicate/i.test(error.message || "");
            return res.status(duplicate ? 409 : 400).json({
                success: false,
                message: duplicate
                    ? "An account already exists for this email."
                    : "Registration could not be completed."
            });
        }
    });

    router.post("/verify-email", async (req, res) => {
        try {
            const token = req.body?.token;

            if (typeof token !== "string" || token.length > 200) {
                return res.status(400).json({
                    success: false,
                    message: "A valid verification token is required."
                });
            }

            const verified = await accountService.verifyEmail({ token });

            if (!verified) {
                return res.status(400).json({
                    success: false,
                    message: "Verification link is invalid or expired."
                });
            }

            return res.json({
                success: true,
                message: "Email verified. You can now log in."
            });
        } catch {
            return res.status(400).json({
                success: false,
                message: "Verification link is invalid or expired."
            });
        }
    });

    router.post("/login", async (req, res) => {
        try {
            const email = normalizeEmail(req.body?.email);
            const password = req.body?.password;

            if (!validEmail(email) || typeof password !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "Email and password are required."
                });
            }

            if (!await limited(req, res, "login", email)) return;

            const account = await accountService.verifyCredentials({
                projectId: req.params.projectId,
                email,
                password
            });

            if (!account) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid credentials or account is not verified."
                });
            }

            const session = await sessionService.createSession({
                projectId: req.params.projectId,
                userId: account.userId,
                role: "customer",
                accountEmail: account.email
            });

            return res.json({
                success: true,
                account,
                sessionToken: session.sessionToken
            });
        } catch (error) {
            console.error("Customer login failed:", error.message);
            return res.status(500).json({
                success: false,
                message: "Login could not be completed."
            });
        }
    });

    router.post("/logout", async (req, res) => {
        try {
            const sessionToken = req.get("x-aica-customer-session");

            if (typeof sessionToken !== "string") {
                return res.status(400).json({
                    success: false,
                    message: "Customer session is required."
                });
            }

            await sessionService.revokeSession({
                projectId: req.params.projectId,
                sessionToken
            });

            return res.json({
                success: true,
                message: "Customer session ended."
            });
        } catch {
            return res.status(400).json({
                success: false,
                message: "Session could not be ended."
            });
        }
    });

    router.post("/forgot-password", async (req, res) => {
        const genericMessage = "If an eligible account exists, password reset instructions will be sent.";

        try {
            const email = normalizeEmail(req.body?.email);

            if (!validEmail(email)) {
                return res.json({ success: true, message: genericMessage });
            }

            if (!await limited(req, res, "forgot-password", email)) return;

            const account = await accountService.getAccount({
                projectId: req.params.projectId,
                email
            });

            if (!account || account.status !== "active") {
                return res.json({ success: true, message: genericMessage });
            }

            const siteUrl = await getPublishedSiteUrl(req);

            if (!siteUrl) {
                return res.json({ success: true, message: genericMessage });
            }

            const reset = await accountService.createPasswordResetToken({
                projectId: req.params.projectId,
                email
            });

            const link = new URL("/reset-password", siteUrl);
            link.searchParams.set("token", reset.token);

            await sendEmail({
                to: email,
                subject: "Reset your website account password",
                text: `Reset your password using this link: ${link.toString()}`,
                html: `<p>A password reset was requested.</p><p><a href="${escapeHtml(link.toString())}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`
            });

            return res.json({ success: true, message: genericMessage });
        } catch (error) {
            console.error("Customer password reset email failed:", error.message);
            return res.json({ success: true, message: genericMessage });
        }
    });

    router.post("/reset-password", async (req, res) => {
        try {
            const token = req.body?.token;
            const newPassword = req.body?.newPassword;

            if (
                typeof token !== "string" ||
                token.length > 200 ||
                typeof newPassword !== "string"
            ) {
                return res.status(400).json({
                    success: false,
                    message: "A valid reset token and new password are required."
                });
            }

            if (!await limited(req, res, "reset-password", token)) return;

            const reset = await accountService.resetPassword({
                token,
                newPassword
            });

            if (!reset) {
                return res.status(400).json({
                    success: false,
                    message: "Password reset link is invalid or expired."
                });
            }

            return res.json({
                success: true,
                message: "Password reset successfully. Please log in again."
            });
        } catch {
            return res.status(400).json({
                success: false,
                message: "Password reset link is invalid, expired, or the password is invalid."
            });
        }
    });

    return router;
}

module.exports = createCustomerAuthRouter;
