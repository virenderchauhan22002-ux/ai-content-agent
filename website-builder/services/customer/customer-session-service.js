const crypto = require("node:crypto");
const { getFirestore } = require("firebase-admin/firestore");

const SESSION_PREFIX = "aica_cs_";
const DEFAULT_CUSTOMER_TTL = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_ADMIN_TTL = 8 * 60 * 60 * 1000;

function hashToken(token) {
    return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

class CustomerSessionService {
    constructor({ db = getFirestore(), clock = () => Date.now() } = {}) {
        if (!db || typeof db.collection !== "function") {
            throw new TypeError("A valid Firestore database is required.");
        }

        this.db = db;
        this.clock = clock;
        this.sessions = db.collection("customerWebsiteSessions");
    }

    async createSession({ projectId, userId, role } = {}) {
        if (typeof projectId !== "string" || !/^[a-f0-9-]{36}$/i.test(projectId)) {
            throw new Error("Invalid project ID.");
        }

        if (typeof userId !== "string" || !userId.trim()) {
            throw new Error("A valid customer user ID is required.");
        }

        if (!["customer", "admin"].includes(role)) {
            throw new Error("Invalid customer session role.");
        }

        const sessionToken =
            SESSION_PREFIX + crypto.randomBytes(32).toString("base64url");

        const tokenHash = hashToken(sessionToken);
        const now = this.clock();
        const ttl = role === "admin"
            ? DEFAULT_ADMIN_TTL
            : DEFAULT_CUSTOMER_TTL;

        const session = {
            projectId,
            userId,
            role,
            createdAtMs: now,
            expiresAtMs: now + ttl,
            revokedAtMs: null
        };

        await this.sessions.doc(tokenHash).set(session);

        return {
            sessionToken,
            projectId,
            userId,
            role,
            expiresAtMs: session.expiresAtMs
        };
    }

    async verifySession({ projectId, sessionToken, requiredRole } = {}) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId) ||
            typeof sessionToken !== "string" ||
            !sessionToken.startsWith(SESSION_PREFIX) ||
            sessionToken.length > 100
        ) {
            return null;
        }

        if (
            requiredRole !== undefined &&
            !["customer", "admin"].includes(requiredRole)
        ) {
            return null;
        }

        const tokenHash = hashToken(sessionToken);
        const snapshot = await this.sessions.doc(tokenHash).get();

        if (!snapshot.exists) return null;

        const session = snapshot.data() || {};

        if (
            session.projectId !== projectId ||
            !session.userId ||
            !["customer", "admin"].includes(session.role) ||
            session.revokedAtMs !== null ||
            !Number.isFinite(session.expiresAtMs) ||
            session.expiresAtMs <= this.clock() ||
            (requiredRole && session.role !== requiredRole)
        ) {
            return null;
        }

        return Object.freeze({
            projectId: session.projectId,
            userId: session.userId,
            role: session.role,
            expiresAtMs: session.expiresAtMs
        });
    }

    async revokeSession({ projectId, sessionToken } = {}) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId) ||
            typeof sessionToken !== "string" ||
            !sessionToken.startsWith(SESSION_PREFIX) ||
            sessionToken.length > 100
        ) {
            return false;
        }

        const sessionRef = this.sessions.doc(hashToken(sessionToken));

        return this.db.runTransaction(async transaction => {
            const snapshot = await transaction.get(sessionRef);

            if (!snapshot.exists) return false;

            const session = snapshot.data() || {};

            if (
                session.projectId !== projectId ||
                session.revokedAtMs !== null
            ) {
                return false;
            }

            transaction.update(sessionRef, {
                revokedAtMs: this.clock()
            });

            return true;
        });
    }
}

module.exports = {
    CustomerSessionService,
    SESSION_PREFIX,
    DEFAULT_CUSTOMER_TTL,
    DEFAULT_ADMIN_TTL
};
