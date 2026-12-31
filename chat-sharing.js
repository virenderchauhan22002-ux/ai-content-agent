"use strict";

const express = require("express");
const crypto = require("crypto");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const router = express.Router();
const auth = getAuth();
const db = getFirestore();
const SHARE_COLLECTION = "chatShares";
const MAX_MESSAGES = 100;
const MAX_MESSAGE_CHARS = 20000;
const MAX_TOTAL_CHARS = 300000;

function hashToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

async function requireUser(req, res, next) {
    try {
        const header = String(req.headers.authorization || "");
        const match = header.match(/^Bearer\s+(.+)$/i);
        if (!match) return res.status(401).json({ success: false, message: "Login required." });
        const decoded = await auth.verifyIdToken(match[1]);
        req.user = decoded;
        next();
    } catch {
        return res.status(401).json({ success: false, message: "Your session is invalid. Please sign in again." });
    }
}

function safeSnapshot(data) {
    if (!data || !Array.isArray(data.messages)) throw new Error("Chat history was not found.");
    let total = 0;
    const messages = data.messages.slice(-MAX_MESSAGES).map(message => {
        if (!message || !["user", "assistant"].includes(message.role)) return null;
        const content = String(message.content || "").slice(0, MAX_MESSAGE_CHARS);
        total += content.length;
        if (total > MAX_TOTAL_CHARS) throw new Error("This chat is too large to share. Please shorten it first.");
        // Deliberately exclude attachments and all other metadata.
        return { role: message.role, content };
    }).filter(Boolean);
    if (!messages.length) throw new Error("There are no messages to share yet.");
    const firstUser = messages.find(message => message.role === "user");
    const title = String(data.title || firstUser?.content || "Shared Chat").slice(0, 100);
    return { title, messages };
}

router.post("/create", requireUser, async (req, res) => {
    try {
        const chatId = String(req.body?.chatId || "");
        if (!/^[A-Za-z0-9_-]{1,150}$/.test(chatId)) {
            return res.status(400).json({ success: false, message: "Invalid chat ID." });
        }
        const chatRef = db.collection("users").doc(req.user.uid).collection("chatHistory").doc(chatId);
        const chatSnap = await chatRef.get();
        if (!chatSnap.exists) return res.status(404).json({ success: false, message: "Saved chat not found." });
        const snapshot = safeSnapshot(chatSnap.data());
        const shares = db.collection(SHARE_COLLECTION);
        const userShares = await shares.where("uid", "==", req.user.uid).get();
        const existing = userShares.docs.find(doc => doc.get("chatId") === chatId && doc.get("revoked") === false);
        let token;
        let shareRef;
        if (existing && existing.get("token")) {
            shareRef = existing.ref;
            token = existing.get("token");
            await shareRef.update({ title: snapshot.title, messages: snapshot.messages, updatedAt: new Date().toISOString() });
        } else {
            token = crypto.randomBytes(32).toString("base64url");
            shareRef = shares.doc(hashToken(token));
            await shareRef.set({ uid: req.user.uid, chatId, token, title: snapshot.title, messages: snapshot.messages, revoked: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        }
        res.json({ success: true, shareUrl: `${(req.get("x-forwarded-proto") || req.protocol).split(",")[0].trim()}://${req.get("host")}/shared-chat.html?token=${encodeURIComponent(token)}` });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message || "Could not create share link." });
    }
});

router.get("/status/:chatId", requireUser, async (req, res) => {
    try {
        const chatId = String(req.params.chatId || "");
        if (!/^[A-Za-z0-9_-]{1,150}$/.test(chatId)) return res.status(400).json({ success: false, message: "Invalid chat ID." });
        const userShares = await db.collection(SHARE_COLLECTION).where("uid", "==", req.user.uid).get();
        const found = userShares.docs.find(doc => doc.get("chatId") === chatId && doc.get("revoked") === false && doc.get("token"));
        if (!found) return res.json({ success: true, active: false, shareUrl: "" });
        const token = found.get("token");
        res.json({ success: true, active: true, shareUrl: `${(req.get("x-forwarded-proto") || req.protocol).split(",")[0].trim()}://${req.get("host")}/shared-chat.html?token=${encodeURIComponent(token)}` });
    } catch {
        res.status(500).json({ success: false, message: "Could not check sharing status." });
    }
});

router.post("/revoke/:chatId", requireUser, async (req, res) => {
    try {
        const chatId = String(req.params.chatId || "");
        if (!/^[A-Za-z0-9_-]{1,150}$/.test(chatId)) return res.status(400).json({ success: false, message: "Invalid chat ID." });
        const userShares = await db.collection(SHARE_COLLECTION).where("uid", "==", req.user.uid).get();
        const found = userShares.docs.filter(doc => doc.get("chatId") === chatId && doc.get("revoked") === false);
        if (found.length) {
            const batch = db.batch();
            found.forEach(doc => batch.update(doc.ref, { revoked: true, token: null, revokedAt: new Date().toISOString() }));
            await batch.commit();
        }
        res.json({ success: true, revoked: true });
    } catch {
        res.status(500).json({ success: false, message: "Could not disable sharing." });
    }
});

router.get("/public/:token", async (req, res) => {
    try {
        const token = String(req.params.token || "");
        if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return res.status(404).json({ success: false, message: "This share link is unavailable." });
        const snap = await db.collection(SHARE_COLLECTION).doc(hashToken(token)).get();
        if (!snap.exists || snap.get("revoked") || snap.get("token") !== token) return res.status(404).json({ success: false, message: "This share link has expired or was disabled." });
        const data = snap.data();
        res.set("Cache-Control", "no-store").json({ success: true, title: data.title || "Shared Chat", messages: Array.isArray(data.messages) ? data.messages : [] });
    } catch {
        res.status(404).json({ success: false, message: "This share link is unavailable." });
    }
});

module.exports = router;
