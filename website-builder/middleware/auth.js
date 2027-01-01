const { getAuth } = require("firebase-admin/auth");

function getBearerToken(req) {
    const header = String(req.headers.authorization || "");
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : "";
}

async function requireBuilderUser(req, res, next) {
    try {
        const token = getBearerToken(req);

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Please sign in to use Website Builder."
            });
        }

        const decoded = await getAuth().verifyIdToken(token, true);

        req.builderUser = {
            uid: decoded.uid,
            email: decoded.email || null
        };

        return next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Your session is invalid or expired. Please sign in again."
        });
    }
}

module.exports = { requireBuilderUser };
