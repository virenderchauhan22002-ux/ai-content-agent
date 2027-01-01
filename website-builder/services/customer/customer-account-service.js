const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { getFirestore } = require("firebase-admin/firestore");

const scrypt = promisify(crypto.scrypt);
const PASSWORD_BYTES = 64;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

function normalizeEmail(email) {
    if (typeof email !== "string") return null;

    const normalized = email.trim().toLowerCase();

    if (
        normalized.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
        return null;
    }

    return normalized;
}

function validProjectId(projectId) {
    return typeof projectId === "string" &&
        /^[a-f0-9-]{36}$/i.test(projectId);
}

function accountDocumentId(projectId, email) {
    return crypto.createHash("sha256")
        .update(`${projectId}\0${email}`, "utf8")
        .digest("hex");
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derived = await scrypt(password, salt, PASSWORD_BYTES);

    return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
    try {
        const parts = String(storedHash || "").split(":");
        if (parts.length !== 2) return false;

        const [saltHex, hashHex] = parts;

        if (
            !/^[a-f0-9]{32}$/i.test(saltHex) ||
            !/^[a-f0-9]{128}$/i.test(hashHex)
        ) {
            return false;
        }

        const salt = Buffer.from(saltHex, "hex");
        const expected = Buffer.from(hashHex, "hex");
        const actual = await scrypt(password, salt, PASSWORD_BYTES);

        return expected.length === actual.length &&
            crypto.timingSafeEqual(expected, actual);
    } catch {
        return false;
    }
}

function publicAccount(account) {
    return Object.freeze({
        userId: account.userId,
        projectId: account.projectId,
        email: account.email,
        displayName: account.displayName,
        status: account.status,
        createdAtMs: account.createdAtMs,
        sessionVersion: account.sessionVersion || 0,
        emailVerifiedAtMs: account.emailVerifiedAtMs || null
    });
}

class CustomerAccountService {
    constructor({ db = getFirestore(), clock = () => Date.now() } = {}) {
        if (!db || typeof db.collection !== "function") {
            throw new TypeError("A valid Firestore database is required.");
        }

        this.db = db;
        this.clock = clock;
        this.accounts = db.collection("customerWebsiteAccounts");
        this.authTokens = db.collection("customerWebsiteAuthTokens");
    }

    async registerCustomer({
        projectId,
        email,
        password,
        displayName = ""
    } = {}) {
        if (!validProjectId(projectId)) {
            throw new Error("Invalid project ID.");
        }

        const normalizedEmail = normalizeEmail(email);

        if (!normalizedEmail) {
            throw new Error("A valid email address is required.");
        }

        if (
            typeof password !== "string" ||
            password.length < MIN_PASSWORD_LENGTH ||
            password.length > MAX_PASSWORD_LENGTH
        ) {
            throw new Error(
                `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
            );
        }

        if (
            typeof displayName !== "string" ||
            displayName.trim().length > 80
        ) {
            throw new Error("Invalid display name.");
        }

        const documentId = accountDocumentId(
            projectId,
            normalizedEmail
        );

        const accountRef = this.accounts.doc(documentId);
        const passwordHash = await hashPassword(password);
        const now = this.clock();

        const account = {
            userId: crypto.randomUUID(),
            projectId,
            email: normalizedEmail,
            displayName: displayName.trim(),
            passwordHash,
            status: "pending_verification",
            createdAtMs: now,
            updatedAtMs: now
        };

        try {
            await accountRef.create(account);
        } catch (error) {
            if (
                error.code === 6 ||
                error.code === "already-exists" ||
                error.code === "ALREADY_EXISTS"
            ) {
                throw new Error("An account with this email already exists.");
            }

            throw error;
        }

        return publicAccount(account);
    }

    async getAccount({ projectId, email } = {}) {
        if (!validProjectId(projectId)) return null;

        const normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail) return null;

        const snapshot = await this.accounts
            .doc(accountDocumentId(projectId, normalizedEmail))
            .get();

        if (!snapshot.exists) return null;

        const account = snapshot.data() || {};

        if (
            account.projectId !== projectId ||
            account.email !== normalizedEmail
        ) {
            return null;
        }

        return publicAccount(account);
    }

    async verifyCredentials({ projectId, email, password } = {}) {
        if (
            !validProjectId(projectId) ||
            typeof password !== "string" ||
            password.length > MAX_PASSWORD_LENGTH
        ) {
            return null;
        }

        const normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail) return null;

        const snapshot = await this.accounts
            .doc(accountDocumentId(projectId, normalizedEmail))
            .get();

        if (!snapshot.exists) return null;

        const account = snapshot.data() || {};

        if (
            account.projectId !== projectId ||
            account.email !== normalizedEmail ||
            account.status !== "active"
        ) {
            return null;
        }

        const valid = await verifyPassword(
            password,
            account.passwordHash
        );

        return valid ? publicAccount(account) : null;
    }


    async registerCustomerWithVerification(input = {}) {
        const account = await this.registerCustomer(input);
        const verification = await this.createEmailVerificationToken({
            projectId: account.projectId,
            email: account.email
        });

        return { account, verificationToken: verification.token, expiresAtMs: verification.expiresAtMs };
    }

    async issueAuthToken({ projectId, email, purpose } = {}) {
        if (!validProjectId(projectId)) throw new Error("Invalid project ID.");
        if (!["email_verification", "password_reset"].includes(purpose)) {
            throw new Error("Invalid token purpose.");
        }

        const normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail) throw new Error("A valid email address is required.");

        const account = await this.getAccount({ projectId, email: normalizedEmail });
        if (!account) throw new Error("Account not found.");

        if (purpose === "email_verification" && account.status !== "pending_verification") {
            throw new Error("Account does not require email verification.");
        }
        if (purpose === "password_reset" && account.status !== "active") {
            throw new Error("Account is not active.");
        }

        const token = crypto.randomBytes(32).toString("base64url");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const now = this.clock();
        const expiresAtMs = now + 30 * 60 * 1000;

        await this.authTokens.doc(tokenHash).create({
            projectId,
            email: normalizedEmail,
            purpose,
            createdAtMs: now,
            expiresAtMs
        });

        return { token, expiresAtMs };
    }

    async createEmailVerificationToken(input = {}) {
        return this.issueAuthToken({ ...input, purpose: "email_verification" });
    }

    async createPasswordResetToken(input = {}) {
        return this.issueAuthToken({ ...input, purpose: "password_reset" });
    }

    async verifyEmail({ token } = {}) {
        return this.consumeAuthToken({ token, purpose: "email_verification" });
    }

    async resetPassword({ token, newPassword } = {}) {
        if (
            typeof newPassword !== "string" ||
            newPassword.length < MIN_PASSWORD_LENGTH ||
            newPassword.length > MAX_PASSWORD_LENGTH
        ) {
            throw new Error(
                `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
            );
        }

        const passwordHash = await hashPassword(newPassword);
        return this.consumeAuthToken({
            token,
            purpose: "password_reset",
            passwordHash
        });
    }

    async consumeAuthToken({ token, purpose, passwordHash } = {}) {
        if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
            return false;
        }
        if (!["email_verification", "password_reset"].includes(purpose)) {
            return false;
        }
        if (purpose === "password_reset" && typeof passwordHash !== "string") {
            return false;
        }
        if (typeof this.db.runTransaction !== "function") {
            throw new Error("Firestore transactions are required for token consumption.");
        }

        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const tokenRef = this.authTokens.doc(tokenHash);

        return this.db.runTransaction(async (transaction) => {
            const tokenSnapshot = await transaction.get(tokenRef);
            if (!tokenSnapshot.exists) return false;

            const tokenData = tokenSnapshot.data() || {};
            if (
                tokenData.purpose !== purpose ||
                !validProjectId(tokenData.projectId) ||
                typeof tokenData.email !== "string" ||
                !Number.isFinite(tokenData.expiresAtMs) ||
                tokenData.expiresAtMs <= this.clock()
            ) {
                return false;
            }

            const accountRef = this.accounts.doc(
                accountDocumentId(tokenData.projectId, tokenData.email)
            );
            const accountSnapshot = await transaction.get(accountRef);
            if (!accountSnapshot.exists) return false;

            const account = accountSnapshot.data() || {};
            if (
                account.projectId !== tokenData.projectId ||
                account.email !== tokenData.email
            ) {
                return false;
            }

            if (purpose === "email_verification") {
                if (account.status !== "pending_verification") return false;
                transaction.update(accountRef, {
                    status: "active",
                    emailVerifiedAtMs: this.clock(),
                    updatedAtMs: this.clock()
                });
            } else {
                if (account.status !== "active") return false;
                transaction.update(accountRef, {
                    passwordHash,
                    sessionVersion: (account.sessionVersion || 0) + 1,
                    updatedAtMs: this.clock()
                });
            }

            transaction.delete(tokenRef);
            return true;
        });
    }
    async setAccountStatus({ projectId, email, status } = {}) {
        if (!validProjectId(projectId)) {
            throw new Error("Invalid project ID.");
        }

        if (!["active", "suspended"].includes(status)) {
            throw new Error("Invalid account status.");
        }

        const normalizedEmail = normalizeEmail(email);

        if (!normalizedEmail) {
            throw new Error("A valid email address is required.");
        }

        const accountRef = this.accounts.doc(
            accountDocumentId(projectId, normalizedEmail)
        );

        const snapshot = await accountRef.get();

        if (!snapshot.exists) return false;

        const account = snapshot.data() || {};

        if (account.projectId !== projectId) return false;

        await accountRef.update({
            status,
            updatedAtMs: this.clock()
        });

        return true;
    }
}

module.exports = {
    CustomerAccountService,
    normalizeEmail,
    hashPassword,
    verifyPassword
};


