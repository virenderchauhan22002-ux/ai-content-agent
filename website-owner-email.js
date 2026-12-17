const crypto = require("crypto");
const { Resend } = require("resend");

if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
    throw new Error("Owner Admin email configuration is missing.");
}

const resend = new Resend(process.env.RESEND_API_KEY);

async function sendOwnerAdminOtp({ email, otp, purpose }) {
    const normalizedEmail = String(email || "").trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw new Error("INVALID_OWNER_ADMIN_EMAIL");
    }

    if (!/^\d{6}$/.test(String(otp || ""))) {
        throw new Error("INVALID_OWNER_ADMIN_OTP");
    }

    if (!["activation", "recovery"].includes(purpose)) {
        throw new Error("INVALID_OWNER_ADMIN_OTP_PURPOSE");
    }

    const subject = purpose === "activation"
        ? "Website Owner Admin Activation OTP"
        : "Website Owner Admin Password Recovery OTP";

    const result = await resend.emails.send({
        from: process.env.RESEND_FROM_EMAIL,
        to: normalizedEmail,
        subject,
        html: `
            <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto">
                <h2>Website Owner Admin</h2>
                <p>Your verification code is:</p>
                <h1 style="letter-spacing:8px">${otp}</h1>
                <p>This code expires in 5 minutes.</p>
                <p>If you did not request this code, ignore this email.</p>
            </div>
        `
    });

    if (result?.error) {
        throw new Error("OWNER_ADMIN_EMAIL_DELIVERY_FAILED");
    }

    return { success: true };
}

module.exports = { sendOwnerAdminOtp };
