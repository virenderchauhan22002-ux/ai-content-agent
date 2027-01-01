const express = require("express");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { requireOwnerAdmin } = require("./owner-admin");

const router = express.Router();
const db = getFirestore();

const MAX_RECORD_BYTES = 64 * 1024;
const MAX_LIST_SIZE = 100;

function validCollectionName(value) {
    return /^[a-z][a-z0-9_-]{0,47}$/.test(String(value || ""));
}

function validRecordId(value) {
    return /^[A-Za-z0-9_-]{1,128}$/.test(String(value || ""));
}

function validateRecord(data) {
    if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        Object.getPrototypeOf(data) !== Object.prototype
    ) {
        return "Record data must be a JSON object.";
    }

    let serialized;

    try {
        serialized = JSON.stringify(data);
    } catch {
        return "Record data is invalid.";
    }

    if (!serialized || Buffer.byteLength(serialized, "utf8") > MAX_RECORD_BYTES) {
        return "Record data exceeds the 64 KB limit.";
    }

    function inspect(value, depth = 0) {
        if (depth > 8) return false;

        if (Array.isArray(value)) {
            return value.length <= 500 &&
                value.every(item => inspect(item, depth + 1));
        }

        if (value && typeof value === "object") {
            if (Object.getPrototypeOf(value) !== Object.prototype) {
                return false;
            }

            return Object.entries(value).every(([key, item]) => {
                if (
                    !key ||
                    ["__proto__", "prototype", "constructor"].includes(key) ||
                    key.length > 128
                ) {
                    return false;
                }

                return inspect(item, depth + 1);
            });
        }

        return value === null ||
            typeof value === "string" ||
            typeof value === "boolean" ||
            (typeof value === "number" && Number.isFinite(value));
    }

    return inspect(data) ? null : "Record contains unsupported or unsafe values.";
}

function getRecordsCollection(projectId, collectionName) {
    return db.collection("websiteBuilderProjects")
        .doc(projectId)
        .collection("ownerAdminData")
        .doc(collectionName)
        .collection("records");
}

function requireCompletedPasswordChange(req, res, next) {
    if (req.ownerAdmin?.mustChangePassword === true) {
        return res.status(403).json({
            success: false,
            message: "Change your temporary password before managing website data."
        });
    }

    return next();
}

function serializeRecord(snapshot) {
    const record = snapshot.data() || {};

    return {
        id: snapshot.id,
        data: record.data || {},
        createdAt: record.createdAt?.toDate?.()?.toISOString() || null,
        updatedAt: record.updatedAt?.toDate?.()?.toISOString() || null
    };
}

router.post(
    "/:projectId/data/:collectionName",
    requireOwnerAdmin,
    requireCompletedPasswordChange,
    async (req, res) => {
        try {
            const { projectId, collectionName } = req.params;

            if (!validCollectionName(collectionName)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid data collection name."
                });
            }

            const validationError = validateRecord(req.body?.data);

            if (validationError) {
                return res.status(400).json({
                    success: false,
                    message: validationError
                });
            }

            const collection = getRecordsCollection(projectId, collectionName);
            const recordRef = collection.doc();

            await recordRef.create({
                data: req.body.data,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            return res.status(201).json({
                success: true,
                record: {
                    id: recordRef.id,
                    data: req.body.data
                }
            });
        } catch (error) {
            console.error("Owner Admin record creation error:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not create website record."
            });
        }
    }
);

router.get(
    "/:projectId/data/:collectionName",
    requireOwnerAdmin,
    requireCompletedPasswordChange,
    async (req, res) => {
        try {
            const { projectId, collectionName } = req.params;

            if (!validCollectionName(collectionName)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid data collection name."
                });
            }

            const snapshot = await getRecordsCollection(
                projectId,
                collectionName
            ).limit(MAX_LIST_SIZE).get();

            return res.json({
                success: true,
                records: snapshot.docs.map(serializeRecord),
                count: snapshot.size,
                limit: MAX_LIST_SIZE
            });
        } catch (error) {
            console.error("Owner Admin record listing error:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not retrieve website records."
            });
        }
    }
);

router.get(
    "/:projectId/data/:collectionName/:recordId",
    requireOwnerAdmin,
    requireCompletedPasswordChange,
    async (req, res) => {
        try {
            const { projectId, collectionName, recordId } = req.params;

            if (
                !validCollectionName(collectionName) ||
                !validRecordId(recordId)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid collection or record ID."
                });
            }

            const snapshot = await getRecordsCollection(
                projectId,
                collectionName
            ).doc(recordId).get();

            if (!snapshot.exists) {
                return res.status(404).json({
                    success: false,
                    message: "Website record not found."
                });
            }

            return res.json({
                success: true,
                record: serializeRecord(snapshot)
            });
        } catch (error) {
            console.error("Owner Admin record retrieval error:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not retrieve website record."
            });
        }
    }
);

router.patch(
    "/:projectId/data/:collectionName/:recordId",
    requireOwnerAdmin,
    requireCompletedPasswordChange,
    async (req, res) => {
        try {
            const { projectId, collectionName, recordId } = req.params;

            if (
                !validCollectionName(collectionName) ||
                !validRecordId(recordId)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid collection or record ID."
                });
            }

            const validationError = validateRecord(req.body?.data);

            if (validationError) {
                return res.status(400).json({
                    success: false,
                    message: validationError
                });
            }

            const recordRef = getRecordsCollection(
                projectId,
                collectionName
            ).doc(recordId);

            const updated = await db.runTransaction(async transaction => {
                const snapshot = await transaction.get(recordRef);

                if (!snapshot.exists) return null;

                const current = snapshot.data() || {};

                const nextData = {
                    ...(current.data || {}),
                    ...req.body.data
                };

                transaction.set(recordRef, {
                    data: nextData,
                    createdAt: current.createdAt || FieldValue.serverTimestamp(),
                    updatedAt: FieldValue.serverTimestamp()
                });

                return nextData;
            });

            if (!updated) {
                return res.status(404).json({
                    success: false,
                    message: "Website record not found."
                });
            }

            return res.json({
                success: true,
                record: {
                    id: recordId,
                    data: updated
                }
            });
        } catch (error) {
            console.error("Owner Admin record update error:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not update website record."
            });
        }
    }
);

router.delete(
    "/:projectId/data/:collectionName/:recordId",
    requireOwnerAdmin,
    requireCompletedPasswordChange,
    async (req, res) => {
        try {
            const { projectId, collectionName, recordId } = req.params;

            if (
                !validCollectionName(collectionName) ||
                !validRecordId(recordId)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid collection or record ID."
                });
            }

            const recordRef = getRecordsCollection(
                projectId,
                collectionName
            ).doc(recordId);

            const deleted = await db.runTransaction(async transaction => {
                const snapshot = await transaction.get(recordRef);

                if (!snapshot.exists) return false;

                transaction.delete(recordRef);
                return true;
            });

            if (!deleted) {
                return res.status(404).json({
                    success: false,
                    message: "Website record not found."
                });
            }

            return res.json({
                success: true,
                deleted: true,
                recordId
            });
        } catch (error) {
            console.error("Owner Admin record deletion error:", error.message);
            return res.status(500).json({
                success: false,
                message: "Could not delete website record."
            });
        }
    }
);

module.exports = router;
