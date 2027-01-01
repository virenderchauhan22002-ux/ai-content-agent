const crypto = require("node:crypto");
const { getFirestore } = require("firebase-admin/firestore");

const KEY_PREFIX = "aica_cw_";
const KEY_HEADER = "x-aica-site-key";

function hashKey(key) {
    return crypto.createHash("sha256").update(key, "utf8").digest("hex");
}

function safeCompareHex(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    if (!/^[a-f0-9]{64}$/.test(a) || !/^[a-f0-9]{64}$/.test(b)) {
        return false;
    }

    return crypto.timingSafeEqual(
        Buffer.from(a, "hex"),
        Buffer.from(b, "hex")
    );
}

class CustomerProjectSecurityService {
    constructor({ db = getFirestore() } = {}) {
        if (!db || typeof db.collection !== "function") {
            throw new TypeError("A valid Firestore database is required.");
        }

        this.db = db;
        this.projects = db.collection("websiteBuilderProjects");
        this.credentials = db.collection("customerWebsiteCredentials");
    }

    async provisionProjectKey({ projectId, ownerUid } = {}) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId)
        ) {
            throw new Error("Invalid project ID.");
        }

        if (typeof ownerUid !== "string" || !ownerUid.trim()) {
            throw new Error("A valid project owner is required.");
        }

        const projectRef = this.projects.doc(projectId);
        const credentialRef = this.credentials.doc(projectId);

        const existing = await credentialRef.get();

        if (existing.exists && existing.data()?.enabled === true) {
            throw new Error(
                "A project key already exists. Use the dedicated rotation flow."
            );
        }

        const rawKey = KEY_PREFIX + crypto.randomBytes(32).toString("base64url");
        const keyHash = hashKey(rawKey);
        const now = new Date().toISOString();

        await this.db.runTransaction(async transaction => {
            const projectSnapshot = await transaction.get(projectRef);
            const credentialSnapshot = await transaction.get(credentialRef);

            if (!projectSnapshot.exists) {
                throw new Error("Project not found.");
            }

            const project = projectSnapshot.data() || {};

            if (project.ownerUid !== ownerUid) {
                throw new Error("Project access denied.");
            }

            if (
                credentialSnapshot.exists &&
                credentialSnapshot.data()?.enabled === true
            ) {
                throw new Error("A project key already exists.");
            }

            transaction.set(credentialRef, {
                projectId,
                ownerUid,
                keyHash,
                keyVersion: 1,
                enabled: true,
                createdAt: now,
                updatedAt: now
            });
        });

        return {
            projectId,
            apiKey: rawKey,
            headerName: KEY_HEADER,
            createdAt: now
        };
    }

    async rotateProjectKey({ projectId, ownerUid } = {}) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId)
        ) {
            throw new Error("Invalid project ID.");
        }

        if (typeof ownerUid !== "string" || !ownerUid.trim()) {
            throw new Error("A valid project owner is required.");
        }

        const projectRef = this.projects.doc(projectId);
        const credentialRef = this.credentials.doc(projectId);

        const rawKey = KEY_PREFIX + crypto.randomBytes(32).toString("base64url");
        const keyHash = hashKey(rawKey);
        const now = new Date().toISOString();
        let nextVersion = 1;

        await this.db.runTransaction(async transaction => {
            const projectSnapshot = await transaction.get(projectRef);
            const credentialSnapshot = await transaction.get(credentialRef);

            if (!projectSnapshot.exists) {
                throw new Error("Project not found.");
            }

            if (!credentialSnapshot.exists) {
                throw new Error("No project key exists to rotate.");
            }

            const project = projectSnapshot.data() || {};
            const credential = credentialSnapshot.data() || {};

            if (project.ownerUid !== ownerUid) {
                throw new Error("Project access denied.");
            }

            if (
                credential.projectId !== projectId ||
                credential.ownerUid !== ownerUid
            ) {
                throw new Error("Project credential ownership mismatch.");
            }

            nextVersion = Number.isInteger(credential.keyVersion)
                ? credential.keyVersion + 1
                : 2;

            transaction.set(credentialRef, {
                projectId,
                ownerUid,
                keyHash,
                keyVersion: nextVersion,
                enabled: true,
                createdAt: credential.createdAt || now,
                updatedAt: now,
                rotatedAt: now
            });
        });

        return {
            projectId,
            apiKey: rawKey,
            headerName: KEY_HEADER,
            keyVersion: nextVersion,
            rotatedAt: now
        };
    }
    async verifyProjectKey({ projectId, apiKey } = {}) {
        if (
            typeof projectId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(projectId) ||
            typeof apiKey !== "string" ||
            !apiKey.startsWith(KEY_PREFIX) ||
            apiKey.length > 100
        ) {
            return null;
        }

        const [projectSnapshot, credentialSnapshot] = await Promise.all([
            this.projects.doc(projectId).get(),
            this.credentials.doc(projectId).get()
        ]);

        if (!projectSnapshot.exists || !credentialSnapshot.exists) {
            return null;
        }

        const project = projectSnapshot.data() || {};
        const credential = credentialSnapshot.data() || {};

        if (
            credential.enabled !== true ||
            credential.projectId !== projectId ||
            credential.ownerUid !== project.ownerUid ||
            !safeCompareHex(hashKey(apiKey), credential.keyHash)
        ) {
            return null;
        }

        return {
            projectId,
            ownerUid: credential.ownerUid,
            keyVersion: credential.keyVersion || 1
        };
    }
}

module.exports = {
    CustomerProjectSecurityService,
    KEY_HEADER
};
