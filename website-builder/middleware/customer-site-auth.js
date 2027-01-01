const {
    CustomerProjectSecurityService,
    KEY_HEADER
} = require("../services/customer/project-security-service");

function createCustomerSiteAuth({
    securityService = new CustomerProjectSecurityService()
} = {}) {
    if (!securityService || typeof securityService.verifyProjectKey !== "function") {
        throw new TypeError("A valid customer project security service is required.");
    }

    return async function requireCustomerSite(req, res, next) {
        try {
            const projectId = req.params?.projectId ||
                req.body?.projectId ||
                req.get?.("x-aica-project-id");

            const apiKey = req.get?.(KEY_HEADER);

            const identity = await securityService.verifyProjectKey({
                projectId,
                apiKey
            });

            if (!identity) {
                return res.status(401).json({
                    success: false,
                    message: "Unauthorized website access."
                });
            }

            req.customerSite = Object.freeze(identity);
            return next();
        } catch (error) {
            console.error("Customer site authentication failed:", error.message);

            return res.status(500).json({
                success: false,
                message: "Website authentication could not be completed."
            });
        }
    };
}

module.exports = { createCustomerSiteAuth };
