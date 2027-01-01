"use strict";

function requestedCustomerAuthDashboard(prompt) {
    const text = String(prompt || "");
    const authRequested = /\b(login|log\s*in|sign[\s-]*up|register|registration|authentication|customer\s+account|user\s+account)\b/i.test(text);
    const dashboardRequested = /\bdashboard\b/i.test(text);
    return authRequested && dashboardRequested;
}

function requestedAdminAuth(prompt) {
    const text = String(prompt || "");
    return /\b(admin|administrator|owner)\b/i.test(text) &&
        /\b(login|log\s*in|sign[\s-]*in|authentication)\b/i.test(text) &&
        /\b(dashboard|panel)\b/i.test(text);
}

function fail(message) {
    const error = new Error(`Generated full-stack authentication is incomplete: ${message}`);
    error.code = "INCOMPLETE_FULLSTACK_AUTH";
    throw error;
}

function validateFullStackAuthContract(prompt, files) {
    if (!requestedCustomerAuthDashboard(prompt)) return true;

    const htmlFiles = files.filter(file => /\.html?$/i.test(file.path));
    const sourceFiles = files.filter(file => /\.(?:js|cjs|mjs|ts)$/i.test(file.path) && !/(?:^|\/)(?:test|tests|node_modules)\//i.test(file.path));
    const allHtml = htmlFiles.map(file => file.content).join("\n");
    const allSource = sourceFiles.map(file => file.content).join("\n");
    const allFrontend = [...htmlFiles, ...sourceFiles].map(file => file.content).join("\n");

    const dashboard = htmlFiles.find(file => /(?:^|\/)(?:customer[-_]?)?dashboard\.html$/i.test(file.path));
    if (!dashboard) fail("a real full-page customer dashboard HTML file is missing (expected dashboard.html or customer-dashboard.html).");
    if (!/<body\b/i.test(dashboard.content) || dashboard.content.length < 250) {
        fail("the customer dashboard file is empty or only a placeholder.");
    }

    const customerLogin = htmlFiles.find(file => file.path.toLowerCase() === "login.html");
   const customerRegister = htmlFiles.find(file => file.path.toLowerCase() === "register.html");
   if (!customerLogin || !customerRegister) {
       fail("separate customer login.html and register.html pages are required.");
   }
   if (!/<form\b[\s\S]*?<\/form>/i.test(customerLogin.content) ||
       !/type\s*=\s*["']password["']/i.test(customerLogin.content)) {
       fail("customer login page must contain its own password form.");
   }
   if (!/<form\b[\s\S]*?<\/form>/i.test(customerRegister.content) ||
       !/type\s*=\s*["']password["']/i.test(customerRegister.content)) {
       fail("customer registration page must contain its own password form.");
   }
   const hasPasswordForm = htmlFiles.some(file =>
        /<form\b[\s\S]*?<\/form>/i.test(file.content) &&
        /<input\b[^>]*(?:type\s*=\s*["']password["']|autocomplete\s*=\s*["'](?:current|new)-password["'])/i.test(file.content)
    );
    if (!hasPasswordForm) fail("a real sign-in/registration form with a password field is missing.");

    const hasLogin = /signInWithEmailAndPassword|signInWithPassword|\/api\/auth\/login|\b(login|sign\s*in)\b/i.test(allFrontend);
    const hasRegistration = /createUserWithEmailAndPassword|signUp|\/api\/auth\/(?:register|signup)|\b(register|registration|sign[\s-]*up)\b/i.test(allFrontend);
    if (!hasLogin || !hasRegistration) {
        fail("the customer frontend must implement both login and registration actions.");
    }

    const redirectsToDashboard = /(?:window\.)?location\s*(?:\.\s*(?:href|assign|replace)\s*(?:=|\()|=)\s*[`"'][^`"']*dashboard(?:\.html|[/?#])/i.test(allFrontend) ||
        /(?:window\.)?location\.(?:assign|replace)\s*\(\s*[`"'][^`"']*dashboard/i.test(allFrontend);
    if (!redirectsToDashboard) {
        fail("successful customer login must navigate in the same tab to the generated dashboard page.");
    }

    const packageFile = files.find(file => file.path.toLowerCase() === "package.json");
    if (!packageFile) fail("package.json for the actual backend runtime is missing.");
    let packageJson;
    try { packageJson = JSON.parse(packageFile.content); }
    catch { fail("package.json is not valid JSON."); }
    if (!packageJson?.scripts?.start) fail("package.json must define a start script for the backend runtime.");

    if (!sourceFiles.length) fail("server-side backend source files are missing.");
    const serverSide = sourceFiles.filter(file => /(?:^|\/)(?:server|app|index|auth|routes?)(?:\.[a-z]+)?\.(?:js|cjs|mjs|ts)$/i.test(file.path) || /(^|\/)(?:backend|server|api|routes)\//i.test(file.path));
    const backend = serverSide.map(file => file.content).join("\n");
    if (!backend || backend.length < 250) fail("backend source is missing or only a documentation stub.");

    const serverVerifiesIdentity = /verifyIdToken|bcrypt\.(?:compare|hash)|argon2\.(?:verify|hash)|scrypt|pbkdf2|jwt\.verify|jose\.[\s\S]{0,80}jwtVerify|session\s*\(/i.test(backend);
    if (!serverVerifiesIdentity) fail("backend does not verify customer identity on the server or securely verify passwords/tokens.");

    const serverProtectsRoutes = /requireAuth|requireUser|authenticate|authMiddleware|verifyToken|isAuthenticated|verifyIdToken/i.test(backend);
    if (!serverProtectsRoutes) fail("protected customer API routes do not have a server-side authentication guard.");

    const hasPersistentStore = /firestore|firebase-admin\/firestore|\bpostgres(?:ql)?\b|\bpg\.|prisma|sqlite|mongoose|mongodb|sequelize|knex|pool\.query|database|db\.collection|db\.query/i.test(backend);
    if (!hasPersistentStore) fail("backend does not show a persistent database integration.");

    if (requestedAdminAuth(prompt)) {
       const adminLogin = htmlFiles.find(file => file.path.toLowerCase() === "owner-admin/login.html");
       const adminDashboard = htmlFiles.find(file => file.path.toLowerCase() === "owner-admin/dashboard.html");

       if (!adminLogin || !adminDashboard) {
           fail("separate owner-admin/login.html and owner-admin/dashboard.html pages are required.");
       }
       if (!/<form\b[\s\S]*?<\/form>/i.test(adminLogin.content) ||
           !/type\s*=\s*["']password["']/i.test(adminLogin.content)) {
           fail("Owner Admin login page must contain its own password form.");
       }
       if (!/<body\b/i.test(adminDashboard.content) || adminDashboard.content.length < 250) {
           fail("Owner Admin dashboard is empty or only a placeholder.");
       }

       const adminFormOutsideLogin = htmlFiles.some(file => {
           if (file.path.toLowerCase() === "owner-admin/login.html") return false;
           return [...file.content.matchAll(/<form\b[\s\S]*?<\/form>/gi)].some(match =>
               /\b(admin|administrator|owner)\b/i.test(match[0]) &&
               /\b(login|sign\s*in|sign-in)\b/i.test(match[0])
           );
       });
       if (adminFormOutsideLogin) {
           fail("separate Owner Admin login URL is required; customer and admin login must use different pages.");
       }

       const hasCustomerRoutes =
           /(?:app|router)\.(?:get|all)\s*\(\s*["']\/login["']/i.test(backend) &&
           /(?:app|router)\.(?:get|all)\s*\(\s*["']\/register["']/i.test(backend) &&
           /(?:app|router)\.(?:get|all)\s*\(\s*["']\/dashboard["']/i.test(backend);
       if (!hasCustomerRoutes) {
           fail("backend must implement actual /login, /register and /dashboard page routes.");
       }

       const hasOwnerAdminRoutes =
           /(?:app|router)\.(?:get|all)\s*\(\s*["']\/owner-admin\/login["']/i.test(backend) &&
           /(?:app|router)\.(?:get|all)\s*\(\s*["']\/owner-admin\/dashboard["']/i.test(backend);
       if (!hasOwnerAdminRoutes) {
           fail("backend must implement actual /owner-admin/login and /owner-admin/dashboard page routes.");
       }

       if (!/\b(admin|administrator|owner|role)\b/i.test(backend)) {
           fail("backend admin authorization/role checks are missing.");
       }
   }
   // A dashboard must be a normal same-tab page navigation, never a popup.
    for (const file of [...htmlFiles, ...sourceFiles]) {
        if (/window\.open\s*\(/i.test(file.content) && /dashboard(?:\.html|[/?#'"])/i.test(file.content)) {
            fail(`dashboard navigation in ${file.path} uses a popup; use same-tab full-page navigation instead.`);
        }
    }

    // The preview sandbox cannot run a customer's backend. Do not accept client-only storage as authentication.
    if (/localStorage\.(?:setItem|getItem)\s*\([^)]*(?:token|auth|session|user)/i.test(allFrontend) &&
        !serverVerifiesIdentity) {
        fail("client-side localStorage is being used as authentication without server-side identity verification.");
    }

    return true;
}

module.exports = {
    requestedCustomerAuthDashboard,
    requestedAdminAuth,
    validateFullStackAuthContract
};


