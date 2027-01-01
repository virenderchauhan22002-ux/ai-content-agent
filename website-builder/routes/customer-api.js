const express = require("express");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const {
    CustomerProjectSecurityService
} = require("../services/customer/project-security-service");

const {
    CustomerSessionService
} = require("../services/customer/customer-session-service");

const {
    CustomerAccountService
} = require("../services/customer/customer-account-service");

const createCustomerAuthRouter = require("./customer-auth");

const {
    createCustomerSiteAuth
} = require("../middleware/customer-site-auth");

const MAX_RECORD_BYTES = 64 * 1024;

function isSafeObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }

    if (Object.getPrototypeOf(value) !== Object.prototype) {
        return false;
    }

    const forbidden = new Set(["__proto__", "prototype", "constructor"]);

    function inspect(item) {
        if (Array.isArray(item)) return item.every(inspect);
        if (!item || typeof item !== "object") return true;

        return Object.entries(item).every(([key, child]) =>
            !forbidden.has(key) && inspect(child)
        );
    }

    return inspect(value);
}

function validRecordId(value) {
    return typeof value === "string" &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function createCustomerApiRouter({
    db = getFirestore(),
    securityService = new CustomerProjectSecurityService({ db }),
    accountService = null,
    sessionService = null
} = {}) {
    const router = express.Router();

    const effectiveAccountService =
        accountService || new CustomerAccountService({ db });

    const effectiveSessionService =
        sessionService || new CustomerSessionService({
            db,
            accountService: effectiveAccountService
        });

    const requireSite = createCustomerSiteAuth({ securityService });

    router.use("/:projectId/auth", createCustomerAuthRouter({
        db,
        securityService,
        accountService: effectiveAccountService,
        sessionService: effectiveSessionService
    }));

    async function requireSession(req, res, next) {
        try {
            const sessionToken = req.get("x-aica-customer-session");

            const identity = await effectiveSessionService.verifySession({
                projectId: req.params.projectId,
                sessionToken
            });

            if (!identity) {
                return res.status(401).json({
                    success: false,
                    message: "Customer session is invalid or expired."
                });
            }

            req.customerIdentity = identity;
            return next();
        } catch (error) {
            console.error("Customer session verification failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Customer session verification failed."
            });
        }
    }

    function recordsFor(projectId) {
        return db.collection("customerWebsiteData")
            .doc(projectId)
            .collection("records");
    }

    function canAccessRecord(identity, record) {
        return identity.role === "admin" ||
            record.userId === identity.userId;
    }

    router.get("/:projectId/health", requireSite, (req, res) => {
        return res.json({
            success: true,
            service: "aica-customer-api",
            projectId: req.customerSite.projectId,
            authenticated: true
        });
    });

    router.use("/:projectId/records", requireSite, requireSession);

    router.get("/:projectId/records", async (req, res) => {
        try {
            const identity = req.customerIdentity;
            let query = recordsFor(identity.projectId);

            if (identity.role !== "admin") {
                query = query.where("userId", "==", identity.userId);
            }

            const snapshot = await query.get();

            return res.json({
                success: true,
                records: snapshot.docs.map(doc => ({
                    id: doc.id,
                    ...doc.data()
                }))
            });
        } catch (error) {
            console.error("Customer records read failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Records could not be loaded."
            });
        }
    });

    router.post("/:projectId/records", async (req, res) => {
        try {
            const data = req.body?.data;
            const identity = req.customerIdentity;

            if (!isSafeObject(data)) {
                return res.status(400).json({
                    success: false,
                    message: "Record data must be a valid JSON object."
                });
            }

            if (Buffer.byteLength(JSON.stringify(data), "utf8") > MAX_RECORD_BYTES) {
                return res.status(413).json({
                    success: false,
                    message: "Record data exceeds the 64 KB limit."
                });
            }

            const ref = recordsFor(identity.projectId).doc();

            await ref.set({
                projectId: identity.projectId,
                userId: identity.userId,
                data,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            return res.status(201).json({
                success: true,
                recordId: ref.id
            });
        } catch (error) {
            console.error("Customer record creation failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Record could not be created."
            });
        }
    });

    router.get("/:projectId/records/:recordId", async (req, res) => {
        try {
            if (!validRecordId(req.params.recordId)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid record ID."
                });
            }

            const snapshot = await recordsFor(req.customerIdentity.projectId)
                .doc(req.params.recordId)
                .get();

            if (!snapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Record not found."
                });
            }

            const record = snapshot.data();

            if (!canAccessRecord(req.customerIdentity, record)) {
                return res.status(403).json({
                    success: false,
                    message: "You cannot access this record."
                });
            }

            return res.json({
                success: true,
                record: { id: snapshot.id, ...record }
            });
        } catch (error) {
            console.error("Customer record read failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Record could not be loaded."
            });
        }
    });

    router.patch("/:projectId/records/:recordId", async (req, res) => {
        try {
            if (!validRecordId(req.params.recordId) ||
                !isSafeObject(req.body?.data)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid record ID or record data."
                });
            }

            const data = req.body.data;

            if (Buffer.byteLength(JSON.stringify(data), "utf8") > MAX_RECORD_BYTES) {
                return res.status(413).json({
                    success: false,
                    message: "Record data exceeds the 64 KB limit."
                });
            }

            const ref = recordsFor(req.customerIdentity.projectId)
                .doc(req.params.recordId);

            const snapshot = await ref.get();

            if (!snapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Record not found."
                });
            }

            const record = snapshot.data();

            if (!canAccessRecord(req.customerIdentity, record)) {
                return res.status(403).json({
                    success: false,
                    message: "You cannot modify this record."
                });
            }

            await ref.update({
                data,
                updatedAt: FieldValue.serverTimestamp()
            });

            return res.json({
                success: true,
                message: "Record updated."
            });
        } catch (error) {
            console.error("Customer record update failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Record could not be updated."
            });
        }
    });

    router.delete("/:projectId/records/:recordId", async (req, res) => {
        try {
            if (!validRecordId(req.params.recordId)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid record ID."
                });
            }

            const ref = recordsFor(req.customerIdentity.projectId)
                .doc(req.params.recordId);

            const snapshot = await ref.get();

            if (!snapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Record not found."
                });
            }

            if (!canAccessRecord(req.customerIdentity, snapshot.data())) {
                return res.status(403).json({
                    success: false,
                    message: "You cannot delete this record."
                });
            }

            await ref.delete();

            return res.json({
                success: true,
                message: "Record deleted."
            });
        } catch (error) {
            console.error("Customer record deletion failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Record could not be deleted."
            });
        }
    });

    return router;
}

module.exports = createCustomerApiRouter;

