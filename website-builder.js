const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const archiver = require("archiver");
const multer = require("multer");
const unzipper = require("unzipper");
const {
    upload,
    getProjectDirectory,
    getSafeAssetPath,
    deleteProjectAssets,
    putAsset,
    getAsset,
    listAssets,
    checkR2Connection
} = require("./website-builder-storage");
const { getAuth } = require("firebase-admin/auth");
const { getApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const router = express.Router();

let websiteGenerator = null;

router.setWebsiteGenerator = function (generator) {
    if (typeof generator !== "function") {
        throw new Error("Website generator must be a function.");
    }
    websiteGenerator = generator;
};


const db = getFirestore();
const firebaseAuth = getAuth();

const MAX_PROJECT_BYTES = 700 * 1024;
// A plan stuck in "generating" (e.g. server restarted mid-request) can be retried after this time.
const GENERATION_LOCK_TIMEOUT_MS = 10 * 60 * 1000;

function requireFirebaseUser(req, res, next) {
    const authorization = req.headers.authorization || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);

    if (!match) {
        return res.status(401).json({
            success: false,
            message: "Authentication required."
        });
    }

    firebaseAuth.verifyIdToken(match[1])
        .then((decodedToken) => {
            req.user = decodedToken;
            next();
        })
        .catch(() => {
            res.status(401).json({
                success: false,
                message: "Invalid or expired login session."
            });
        });
}

function validateFiles(files) {
    if (!files || typeof files !== "object" || Array.isArray(files)) {
        return "Website files must be an object.";
    }

    const allowed = ["html", "css", "js"];

    for (const key of Object.keys(files)) {
        if (!allowed.includes(key) || typeof files[key] !== "string") {
            return "Only HTML, CSS and JavaScript text files are supported.";
        }
    }

    const size = Buffer.byteLength(JSON.stringify(files), "utf8");

    if (size > MAX_PROJECT_BYTES) {
        return "Website files are too large. Maximum size is 700 KB.";
    }

    return null;
}

function cleanTitle(value) {
    if (typeof value !== "string") return "";
    return value.trim().slice(0, 80);
}


// Verify that the signed-in user owns the requested website project.
async function requireOwnedWebsiteProject(req, res, next) {
    try {
        const ref = db.collection("websiteProjects").doc(req.params.projectId);
        const snapshot = await ref.get();

        if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
            return res.status(404).json({
                success: false,
                message: "Website project not found."
            });
        }

        req.websiteProjectRef = ref;
        req.websiteProject = snapshot.data();
        next();
    } catch (error) {
        console.error("Website ownership check failed:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not verify website project."
        });
    }
}

function hasValidAssetSignature(buffer, mime) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;

    const data = buffer.subarray(0, 16);

    if (mime === "image/jpeg") {
        return data.length >= 3 &&
            data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    }

    if (mime === "image/png") {
        return data.length >= 8 &&
            data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    }

    if (mime === "image/gif") {
        return data.subarray(0, 6).toString("ascii") === "GIF87a" ||
            data.subarray(0, 6).toString("ascii") === "GIF89a";
    }

    if (mime === "image/webp") {
        return data.length >= 12 &&
            data.toString("ascii", 0, 4) === "RIFF" &&
            data.toString("ascii", 8, 12) === "WEBP";
    }

    if (mime === "video/mp4" || mime === "video/quicktime") {
        return data.length >= 12 &&
            data.toString("ascii", 4, 8) === "ftyp";
    }

    if (mime === "video/webm") {
        return data.length >= 4 &&
            data.subarray(0, 4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
    }

    return false;
}
function getAssetMime(filename) {
    const ext = path.extname(filename).toLowerCase();
    const types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".mov": "video/quicktime"
    };
    return types[ext] || "application/octet-stream";
}

router.use(requireFirebaseUser);

// ==========================================
// WEBSITE PLANNING CHAT API
// ==========================================

router.post("/plan-chat", async (req, res) => {
    try {
        if (!websiteGenerator) {
            return res.status(503).json({
                success: false,
                message: "Website planning AI is not ready."
            });
        }

        const message =
            typeof req.body.message === "string"
                ? req.body.message.trim()
                : "";

        const requestedPlanId =
            typeof req.body.planId === "string"
                ? req.body.planId.trim()
                : "";

        if (!message || message.length > 4000) {
            return res.status(400).json({
                success: false,
                message: "Message is required and must be under 4000 characters."
            });
        }

        if (
            requestedPlanId &&
            !/^[a-zA-Z0-9_-]{1,100}$/.test(requestedPlanId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid planning session ID."
            });
        }

        let planId = requestedPlanId;
        let existingPlan = null;

        if (planId) {
            const planRef = db.collection("websitePlans").doc(planId);
            const snapshot = await planRef.get();

            if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
                return res.status(404).json({
                    success: false,
                    message: "Planning session not found."
                });
            }

            existingPlan = snapshot.data();

            if (existingPlan.status !== "draft") {
                return res.status(409).json({
                    success: false,
                    message: "This planning session is locked and cannot be edited."
                });
            }
        } else {
            planId = crypto.randomUUID();
        }

        const previousPlan =
            existingPlan?.plan || {
                purpose: "",
                targetAudience: "",
                pages: [],
                sections: [],
                design: "",
                content: "",
                features: [],
                adminPanel: [],
                additionalRequirements: []
            };

        const aiPrompt = `
You are the Website Planning Consultant for AI Content Agent.

Your job is to understand the user's website requirements through conversation.
DO NOT generate website code during this planning stage.

Discuss these areas when relevant:
- Website purpose and target audience
- Required pages and sections
- Design, colors, layout and visual style
- Website content
- Features and functionality
- Login, signup and payment requirements
- Admin panel and what the administrator should manage

If the user is unsure, recommend useful options and explain why.
Ask only relevant questions about missing requirements.
Do not force unnecessary features.
Preserve previously confirmed requirements unless the user changes them.

PREVIOUS PLAN:
${JSON.stringify(previousPlan)}

LATEST USER MESSAGE:
${message}

Return ONLY valid JSON in this exact structure:
{
  "assistantMessage": "Natural conversational reply to the user",
  "plan": {
    "purpose": "",
    "targetAudience": "",
    "pages": [],
    "sections": [],
    "design": "",
    "content": "",
    "features": [],
    "adminPanel": [],
    "additionalRequirements": []
  },
  "readyForApproval": false
}

Set readyForApproval to true only when the important requirements are sufficiently clear
and the plan can be summarized for the user's review.

IMPORTANT:
- Never claim that the plan is approved.
- Never claim that the website has been generated.
- The user must explicitly approve the plan in a separate action.
- Keep assistantMessage friendly and in the user's language.
`;

        const raw = await websiteGenerator(aiPrompt, { responseType: "planning" });

        const cleaned = raw.trim()
            .replace(/^\x60{3}(?:json)?\s*/i, "")
            .replace(/\s*\x60{3}\s*$/, "");

        const result = JSON.parse(cleaned);

        if (
            !result ||
            typeof result.assistantMessage !== "string" ||
            !result.plan ||
            typeof result.plan !== "object" ||
            Array.isArray(result.plan)
        ) {
            return res.status(502).json({
                success: false,
                message: "AI returned an invalid planning response."
            });
        }

        const plan = {
            purpose: typeof result.plan.purpose === "string"
                ? result.plan.purpose.slice(0, 2000) : "",
            targetAudience: typeof result.plan.targetAudience === "string"
                ? result.plan.targetAudience.slice(0, 2000) : "",
            pages: Array.isArray(result.plan.pages)
                ? result.plan.pages.slice(0, 30) : [],
            sections: Array.isArray(result.plan.sections)
                ? result.plan.sections.slice(0, 50) : [],
            design: typeof result.plan.design === "string"
                ? result.plan.design.slice(0, 3000) : "",
            content: typeof result.plan.content === "string"
                ? result.plan.content.slice(0, 3000) : "",
            features: Array.isArray(result.plan.features)
                ? result.plan.features.slice(0, 50) : [],
            adminPanel: Array.isArray(result.plan.adminPanel)
                ? result.plan.adminPanel.slice(0, 50) : [],
            additionalRequirements: Array.isArray(result.plan.additionalRequirements)
                ? result.plan.additionalRequirements.slice(0, 50) : []
        };

        const planDocument = {
            planId,
            ownerUid: req.user.uid,
            plan,
            status: "draft",
            readyForApproval: result.readyForApproval === true,
            assistantMessage: result.assistantMessage.slice(0, 5000),
            updatedAt: FieldValue.serverTimestamp()
        };

        if (!existingPlan) {
            planDocument.createdAt = FieldValue.serverTimestamp();
        }

        await db.collection("websitePlans")
            .doc(planId)
            .set(planDocument, { merge: true });

        return res.json({
            success: true,
            planId,
            assistantMessage: planDocument.assistantMessage,
            plan,
            readyForApproval: planDocument.readyForApproval,
            status: "draft"
        });

    } catch (error) {
        console.error("Website planning error:", error.message);

        return res.status(502).json({
            success: false,
            message: "Website planning failed. Please try again."
        });
    }
});




// Retrieve an existing planning session for transfer between Chat and Website Builder.
router.get("/plans/:planId", async (req, res) => {
    try {
        const planId = req.params.planId;

        if (!/^[a-f0-9-]{36}$/i.test(planId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid planning session ID."
            });
        }

        const snapshot = await db.collection("websitePlans").doc(planId).get();

        if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
            return res.status(404).json({
                success: false,
                message: "Planning session not found."
            });
        }

        const saved = snapshot.data();

        return res.json({
            success: true,
            planId,
            plan: saved.plan || {},
            status: saved.status || "draft",
            readyForApproval: saved.readyForApproval === true,
            assistantMessage: saved.assistantMessage || "",
            generatedProjectId: saved.generatedProjectId || null
        });
    } catch (error) {
        console.error("Website plan retrieval error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not load the website plan."
        });
    }
});

router.post("/plans/:planId/approve", async (req, res) => {
    try {
        const planId = req.params.planId;

        if (
            typeof planId !== "string" ||
            !/^[a-f0-9-]{36}$/i.test(planId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid planning session ID."
            });
        }

        if (req.body.confirmApproval !== true) {
            return res.status(400).json({
                success: false,
                message: "Explicit plan approval is required."
            });
        }

        const planRef = db.collection("websitePlans").doc(planId);

        const result = await db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(planRef);

            if (!snapshot.exists) {
                return { error: "not_found" };
            }

            const savedPlan = snapshot.data();

            if (savedPlan.ownerUid !== req.user.uid) {
                return { error: "not_found" };
            }

            if (savedPlan.status === "approved") {
                return { approved: true, alreadyApproved: true };
            }

            if (
                savedPlan.status !== "draft" ||
                savedPlan.readyForApproval !== true
            ) {
                return { error: "not_ready" };
            }

            transaction.update(planRef, {
                status: "approved",
                approvedBy: req.user.uid,
                approvedAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });

            return { approved: true, alreadyApproved: false };
        });

        if (result.error === "not_found") {
            return res.status(404).json({
                success: false,
                message: "Planning session not found."
            });
        }

        if (result.error === "not_ready") {
            return res.status(409).json({
                success: false,
                message: "This plan is not ready for approval."
            });
        }

        return res.json({
            success: true,
            message: "Website plan approved successfully.",
            planId,
            status: "approved",
            alreadyApproved: result.alreadyApproved
        });

    } catch (error) {
        console.error("Website plan approval error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Plan approval failed. Please try again."
        });
    }
});

// ==========================================
// GENERATE WEBSITE FROM APPROVED PLAN
// ==========================================
router.post("/plans/:planId/generate", async (req, res) => {
    let reservedProjectId = null;
    let planRef = null;

    try {
        const planId = req.params.planId;

        if (!/^[a-f0-9-]{36}$/i.test(planId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid planning session ID."
            });
        }

        if (req.body.confirmGeneration !== true) {
            return res.status(400).json({
                success: false,
                message: "Explicit generation confirmation is required."
            });
        }

        if (!websiteGenerator) {
            return res.status(503).json({
                success: false,
                message: "Website generation service is not ready."
            });
        }

        planRef = db.collection("websitePlans").doc(planId);
        reservedProjectId = crypto.randomUUID();

        const reservation = await db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(planRef);

            if (!snapshot.exists) {
                return { error: "not_found" };
            }

            const saved = snapshot.data();

            if (saved.ownerUid !== req.user.uid) {
                return { error: "not_found" };
            }

            if (saved.status === "generated") {
                return {
                    error: "already_generated",
                    projectId: saved.generatedProjectId || null
                };
            }

            const lockUpdatedAt = saved.updatedAt && typeof saved.updatedAt.toMillis === "function"
                ? saved.updatedAt.toMillis()
                : 0;
            const staleGenerating =
                saved.status === "generating" &&
                Date.now() - lockUpdatedAt > GENERATION_LOCK_TIMEOUT_MS;

            if (saved.status === "generating" && !staleGenerating) {
                return { error: "generating" };
            }

            if (
                (saved.status !== "approved" && !staleGenerating) ||
                saved.readyForApproval !== true ||
                !saved.plan ||
                typeof saved.plan !== "object"
            ) {
                return { error: "not_approved" };
            }

            transaction.update(planRef, {
                status: "generating",
                generationProjectId: reservedProjectId,
                updatedAt: FieldValue.serverTimestamp()
            });

            return { plan: saved.plan };
        });

        if (reservation.error === "not_found") {
            return res.status(404).json({
                success: false,
                message: "Approved planning session not found."
            });
        }

        if (reservation.error === "already_generated") {
            return res.status(409).json({
                success: false,
                message: "This plan has already generated a website.",
                projectId: reservation.projectId
            });
        }

        if (reservation.error === "generating") {
            return res.status(409).json({
                success: false,
                message: "Website generation is already in progress."
            });
        }

        if (reservation.error === "not_approved") {
            return res.status(409).json({
                success: false,
                message: "Approve the completed website plan before generating."
            });
        }

        const approvedPlan = reservation.plan;

        const aiPrompt = [
            "You are an award-winning senior web designer, UX specialist and full-stack website developer.",
            "Create a production-quality, visually impressive and complete website from the approved requirements.",
            "The FIRST generated version must already look polished and professional. Do not create a wireframe, rough draft, plain HTML demo or generic template.",
            "",
            "DESIGN QUALITY:",
            "- Create a distinctive visual identity that matches the business, audience and approved design direction.",
            "- Use a strong visual hierarchy, beautiful typography, balanced whitespace, consistent spacing, refined colors and polished components.",
            "- Design an impressive hero section with a clear headline, supporting text, relevant visual and meaningful call-to-action.",
            "- Use attractive navigation, well-designed buttons, elegant cards, section backgrounds and a professional footer.",
            "- Make every approved page feel complete, intentional and visually consistent.",
            "- Avoid excessive empty space, default browser styling, crude layouts and repetitive generic sections.",
            "",
            "IMAGES AND VISUAL ASSETS:",
            "- Include suitable, relevant photography automatically in the first generation. The user must NOT have to upload images to get a complete website.",
            "- Use direct, valid HTTPS image URLs from reliable public image sources, preferably images.unsplash.com, when suitable.",
            "- Choose images that match the actual business and the content of each section.",
            "- For product cards, include relevant product photography wherever appropriate.",
            "- Never display grey boxes, empty image placeholders, broken-image icons or text pretending to be an image.",
            "- If an image cannot be loaded, provide an attractive designed fallback background rather than a blank or grey placeholder.",
            "- Use appropriate image dimensions, object-fit, responsive sizing and descriptive alt text.",
            "- Do not make image upload a prerequisite. Uploading personal images is an optional later customization.",
            "",
            "PAGES AND FUNCTIONALITY:",
            "- Implement every approved page, section, feature and stated restriction.",
            "- Add meaningful, realistic page content instead of filler text or repeated generic paragraphs.",
            "- Ensure navigation links, buttons, forms and interactive elements work as intended.",
            "- Implement responsive layouts for mobile phones, tablets and desktop screens.",
            "- Use accessible semantic HTML, keyboard-friendly controls and clear focus states.",
            "- Use clean, organized vanilla JavaScript and avoid unnecessary dependencies.",
            "- Do not add online payments, customer accounts, ordering or other features that the user explicitly rejected.",
            "",
            "ADMIN PANEL AND HONEST FUNCTIONALITY:",
            "- Implement the admin-panel features explicitly included in the approved plan.",
            "- Do not pretend that a front-end-only password check provides secure authentication.",
            "- Do not claim that data is securely saved, uploaded or managed by a backend unless a real supported backend integration exists.",
            "- Where backend services are unavailable, clearly separate the interface from unfinished backend functionality. Never create fake success messages.",
            "",
            "TECHNICAL REQUIREMENTS:",
            "- Use HTML, CSS and vanilla JavaScript only. Do not use external build tools.",
            "- Return complete, self-contained HTML, CSS and JavaScript in the requested files.",
            "- Ensure the website works inside a sandboxed iframe preview.",
            "- Do not use document.write, browser popups or unsafe inline event-handler attributes.",
            "- Do not omit content or functionality to save tokens.",
            "- Do not invent major features that were not approved.",
            "",
            "OUTPUT FORMAT:",
            "Return ONLY valid JSON. Do not use Markdown fences or explanations.",
            'Required JSON format: {"title":"Website title","files":{"html":"complete HTML","css":"complete CSS","js":"JavaScript code"}}.',
            "Approved website requirements:",
            JSON.stringify(approvedPlan, null, 2)
        ].join("\n\n");

        const raw = await websiteGenerator(aiPrompt);

        if (typeof raw !== "string") {
            throw new Error("AI_INVALID_RESPONSE");
        }

        const cleaned = raw.trim()
            .replace(/^\x60{3}(?:json)?\s*/i, "")
            .replace(/\s*\x60{3}\s*$/, "");

        const generated = JSON.parse(cleaned);
        const files = generated.files;

        const filesError = validateFiles(files);

        if (filesError || !files.html || !files.css || !files.js) {
            throw new Error("AI_INVALID_FILES");
        }

        const title = cleanTitle(
            generated.title || approvedPlan.purpose || "AI Website"
        );

        if (!title) {
            throw new Error("AI_INVALID_TITLE");
        }

        const project = {
            projectId: reservedProjectId,
            ownerUid: req.user.uid,
            title,
            files,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        };

        const projectRef = db.collection("websiteProjects")
            .doc(reservedProjectId);

        await db.runTransaction(async (transaction) => {
            const currentPlanSnapshot = await transaction.get(planRef);
            const existingProjectSnapshot = await transaction.get(projectRef);

            if (!currentPlanSnapshot.exists) {
                throw new Error("PLAN_RESERVATION_LOST");
            }

            const currentPlan = currentPlanSnapshot.data();

            if (
                currentPlan.ownerUid !== req.user.uid ||
                currentPlan.status !== "generating" ||
                currentPlan.generationProjectId !== reservedProjectId
            ) {
                throw new Error("PLAN_RESERVATION_LOST");
            }

            if (existingProjectSnapshot.exists) {
                throw new Error("PROJECT_ALREADY_EXISTS");
            }

            transaction.set(projectRef, project);

            transaction.update(planRef, {
                status: "generated",
                generatedProjectId: reservedProjectId,
                generatedAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            });
        });

        console.log("Website project saved:", {
            projectId: reservedProjectId,
            ownerUidSuffix: String(req.user.uid).slice(-6),
            planId
        });

        return res.status(201).json({
            success: true,
            message: "Website generated and saved successfully.",
            planId,
            project: {
                projectId: reservedProjectId,
                title,
                files
            }
        });

    } catch (error) {
        console.error("Approved website generation error:", {
            name: error.name,
            message: error.message,
            stack: error.stack
        });

        if (planRef && reservedProjectId) {
            try {
                await db.runTransaction(async (transaction) => {
                    const snapshot = await transaction.get(planRef);

                    if (!snapshot.exists) return;

                    const current = snapshot.data();

                    if (
                        current.ownerUid === req.user.uid &&
                        current.status === "generating" &&
                        current.generationProjectId === reservedProjectId
                    ) {
                        transaction.update(planRef, {
                            status: "approved",
                            generationProjectId: FieldValue.delete(),
                            updatedAt: FieldValue.serverTimestamp()
                        });
                    }
                });
            } catch (resetError) {
                console.error(
                    "Website generation reservation reset error:",
                    resetError.message
                );
            }
        }

        return res.status(502).json({
            success: false,
            message: "Website generation failed. Your approved plan can be retried."
        });
    }
});

router.post("/generate", async (req, res) => {
    try {
        if (!websiteGenerator) {
            return res.status(503).json({
                success: false,
                message: "Website generation service is not ready."
            });
        }

        const userPrompt =
            typeof req.body.prompt === "string"
                ? req.body.prompt.trim()
                : "";

        if (!userPrompt || userPrompt.length > 4000) {
            return res.status(400).json({
                success: false,
                message: "Prompt is required and must be under 4000 characters."
            });
        }

        const aiPrompt = [
            "You are an award-winning senior web designer and front-end developer.",
            "Create a complete, polished, professional, responsive website from the user's request.",
            "The FIRST version must already look finished. Do not produce a wireframe, a plain HTML demo or a generic template.",
            "",
            "BRIEF HANDLING:",
            "- The user's request may be short. Silently infer sensible defaults for anything not stated (audience, tone, pages, sections, colors).",
            "- Never contradict anything the user explicitly asked for. Defaults apply only to what is missing.",
            "- Write real, specific copy for this business. Never use lorem ipsum or filler.",
            "- Write the copy in the language of the user's request.",
            "",
            "DESIGN RULES:",
            "- One cohesive palette: one primary color, one accent, neutral backgrounds. Define them as CSS variables on :root.",
            "- At most two fonts (system font stack, or Google Fonts via a <link>). Clear type scale and strong visual hierarchy.",
            "- Consistent spacing scale, generous whitespace, consistent border radius and shadows.",
            "- Impressive hero: one headline (max 8 words), one supporting line, one clear call-to-action button.",
            "- Include a sticky or clear navigation, well-designed cards and buttons with hover and focus states, and a complete footer.",
            "- Use 5 to 7 purposeful sections that fit the business (for example hero, about, services or products, testimonials, FAQ, contact).",
            "- Fully responsive for phone, tablet and desktop. Mobile navigation must work.",
            "",
            "IMAGES:",
            "- Do not invent photo URLs. Only use an image URL if you are certain it exists.",
            "- Otherwise use designed CSS gradients, inline SVG shapes or icons and decorative backgrounds. Never leave grey boxes, broken-image icons or empty placeholders.",
            "",
            "TECHNICAL RULES:",
            "- HTML, CSS and vanilla JavaScript only. No build tools and no external JavaScript libraries.",
            "- The site must work inside a sandboxed iframe: no document.write, no popups, no inline event-handler attributes.",
            "- Use semantic, accessible HTML. Forms must not pretend to send data to a server that does not exist.",
            "- Return complete content in each file. Do not shorten or omit anything to save space.",
            "",
            "OUTPUT FORMAT:",
            "Return ONLY valid JSON. Do not use Markdown fences or explanations.",
            'Required JSON format: {"title":"Website title","files":{"html":"complete HTML","css":"complete CSS","js":"JavaScript code"}}.',
            "User website request:",
            userPrompt
        ].join("\n");

        const raw = await websiteGenerator(aiPrompt);
        const cleaned = raw.trim()
            .replace(/^\x60{3}(?:json)?\s*/i, "")
            .replace(/\s*\x60{3}\s*$/, "");

        const generated = JSON.parse(cleaned);
        const files = generated.files;

        const filesError = validateFiles(files);

        if (filesError || !files.html || !files.css || !files.js) {
            return res.status(502).json({
                success: false,
                message: "AI returned invalid website files. Please try again."
            });
        }

        const title = cleanTitle(
            generated.title || req.body.title || "AI Website"
        );

        if (!title) {
            return res.status(502).json({
                success: false,
                message: "AI returned an invalid website title."
            });
        }

        const projectId = crypto.randomUUID();

        const project = {
            projectId,
            ownerUid: req.user.uid,
            title,
            files,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        };

        await db.collection("websiteProjects").doc(projectId).create(project);

        return res.status(201).json({
            success: true,
            message: "Website generated and saved successfully.",
            project: {
                projectId,
                title,
                files
            }
        });
    } catch (error) {
        console.error("Website generation error:", error.message);

        return res.status(502).json({
            success: false,
            message: "Website generation failed. Please try again."
        });
    }
});

// AI edit an existing website and return a validated unsaved draft.
router.post("/:projectId/edit", async (req, res) => {
    try {
        if (!websiteGenerator) {
            return res.status(503).json({
                success: false,
                message: "Website editing service is not ready."
            });
        }

        const editPrompt = req.body.prompt;
        const attachmentIds = req.body.attachmentIds === undefined ? [] : req.body.attachmentIds;

        if (
            typeof editPrompt !== "string" ||
            !editPrompt.trim() ||
            editPrompt.trim().length > 2000
        ) {
            return res.status(400).json({
                success: false,
                message: "Edit instructions must be between 1 and 2000 characters."
            });
        }

        if (
            !Array.isArray(attachmentIds) ||
            attachmentIds.length > 10 ||
            attachmentIds.some(id => typeof id !== "string") ||
            new Set(attachmentIds).size !== attachmentIds.length
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid attachment list. Maximum 10 unique files are allowed."
            });
        }

        const projectRef = db.collection("websiteProjects").doc(req.params.projectId);
        const projectSnapshot = await projectRef.get();

        if (!projectSnapshot.exists) {
            return res.status(404).json({
                success: false,
                message: "Website project not found."
            });
        }

        const existingProject = projectSnapshot.data();

        if (existingProject.ownerUid !== req.user.uid) {
            return res.status(403).json({
                success: false,
                message: "You are not allowed to edit this website."
            });
        }

        const existingFilesError = validateFiles(existingProject.files);

        if (existingFilesError) {
            return res.status(400).json({
                success: false,
                message: "Existing website files are invalid."
            });
        }

        const existingFiles = {
            html: existingProject.files.html || "",
            css: existingProject.files.css || "",
            js: existingProject.files.js || ""
        };

        const aiPrompt = `
You are an expert full-stack website developer.

Modify the user's EXISTING website according to the requested instructions.

Existing website files:
HTML:
${existingFiles.html}

CSS:
${existingFiles.css}

JavaScript:
${existingFiles.js}

User instructions:
${editPrompt.trim()}

STRICT RULES:
1. Make only the changes requested by the user.
2. Preserve unrelated existing functionality and design.
3. You may modify HTML, CSS and JavaScript when necessary.
4. Preserve existing working features.
5. Return only changed files. For unchanged files return null.
6. Every changed file must contain its COMPLETE updated content.
7. Return valid JSON only, without Markdown fences.
8. Do not claim that the changes have been tested.

Required JSON structure:
{
  "summary": "Short explanation of changes",
  "changes": {
    "html": null,
    "css": null,
    "js": null
  }
}
`;

        const aiResult = await websiteGenerator(aiPrompt, {
            responseType: "edit",
            attachmentIds,
            uid: req.user.uid
        });

        if (typeof aiResult !== "string" || !aiResult.trim()) {
            throw new Error("AI returned an empty edit response.");
        }

        const cleanedResult = aiResult
            .trim()
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/, "");

        const result = JSON.parse(cleanedResult);

        if (
            !result ||
            typeof result !== "object" ||
            typeof result.summary !== "string" ||
            !result.summary.trim() ||
            !result.changes ||
            typeof result.changes !== "object" ||
            Array.isArray(result.changes)
        ) {
            throw new Error("Invalid AI edit response structure.");
        }

        const allowedKeys = ["html", "css", "js"];

        if (Object.keys(result.changes).some(key => !allowedKeys.includes(key))) {
            throw new Error("AI returned an unsupported file.");
        }

        const files = { ...existingFiles };
        let changedCount = 0;

        for (const key of allowedKeys) {
            const value = result.changes[key];

            if (value === null || value === undefined) {
                continue;
            }

            if (typeof value !== "string") {
                throw new Error("AI returned invalid file content.");
            }

            files[key] = value;
            changedCount++;
        }

        if (changedCount === 0) {
            throw new Error("AI did not return any file changes.");
        }

        if (!files.html.trim()) {
            throw new Error("Website HTML cannot be empty.");
        }

        const filesError = validateFiles(files);

        if (filesError) {
            return res.status(422).json({
                success: false,
                message: filesError
            });
        }

        const vm = require("vm");

        try {
            new vm.Script(files.js, {
                filename: "website-draft.js"
            });
        } catch (error) {
            return res.status(422).json({
                success: false,
                message: "JavaScript syntax validation failed. Saved website remains unchanged."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Website edit draft generated and validated.",
            summary: result.summary.trim().slice(0, 1000),
            changedFiles: allowedKeys.filter(
                key => files[key] !== existingFiles[key]
            ),
            project: {
                projectId: req.params.projectId,
                title: existingProject.title,
                files
            }
        });

    } catch (error) {
        console.error("Website AI edit error:", error.message);

        return res.status(502).json({
            success: false,
            message: "AI website editing failed. Your saved website was not changed."
        });
    }
});

// Import a website project from a ZIP archive.
// Extract only validated website files and supported media into private project storage.
const zipUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        if (path.extname(file.originalname).toLowerCase() !== ".zip") {
            return cb(new Error("Only ZIP files are accepted."));
        }
        cb(null, true);
    }
});

router.post("/import-zip", (req, res) => {
    zipUpload.single("file")(req, res, async (uploadError) => {
        if (uploadError) {
            return res.status(400).json({
                success: false,
                message: uploadError.message
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Select a ZIP file."
            });
        }

        let projectId = null;
        let storageCreated = false;

        try {
            const zipBuffer = req.file.buffer;

            // Check ZIP local-file or empty-archive signatures.
            if (
                !zipBuffer ||
                zipBuffer.length < 4 ||
                zipBuffer[0] !== 0x50 ||
                zipBuffer[1] !== 0x4b ||
                ![0x03, 0x05, 0x07].includes(zipBuffer[2]) ||
                ![0x04, 0x06, 0x08].includes(zipBuffer[3])
            ) {
                return res.status(400).json({
                    success: false,
                    message: "The uploaded file is not a valid ZIP archive."
                });
            }

            const archive = await unzipper.Open.buffer(zipBuffer);
            const allEntries = archive.files || [];

            if (!allEntries.length || allEntries.length > 200) {
                return res.status(400).json({
                    success: false,
                    message: "ZIP must contain between 1 and 200 entries."
                });
            }

            let expandedSize = 0;
            const seenPaths = new Set();

            for (const entry of allEntries) {
                const entryPath = entry.path;

                if (entry.type === "SymbolicLink") {
                    return res.status(400).json({
                        success: false,
                        message: "ZIP symbolic links are not allowed."
                    });
                }

                if (
                    typeof entryPath !== "string" ||
                    !entryPath ||
                    entryPath.includes("\\") ||
                    entryPath.includes("\0") ||
                    path.posix.isAbsolute(entryPath) ||
                    /^[a-zA-Z]:/.test(entryPath) ||
                    path.posix.normalize(entryPath).split("/").includes("..")
                ) {
                    return res.status(400).json({
                        success: false,
                        message: "ZIP contains an unsafe file path."
                    });
                }

                if (entry.type !== "File") continue;

                const normalized = path.posix.normalize(entryPath);
                if (seenPaths.has(normalized)) {
                    return res.status(400).json({
                        success: false,
                        message: "ZIP contains duplicate file paths."
                    });
                }
                seenPaths.add(normalized);

                expandedSize += Number(entry.uncompressedSize || 0);
                if (
                    !Number.isSafeInteger(expandedSize) ||
                    expandedSize > 20 * 1024 * 1024
                ) {
                    return res.status(413).json({
                        success: false,
                        message: "ZIP expands beyond the 20 MB import limit."
                    });
                }
            }

            const entries = allEntries.filter(entry => entry.type === "File");

            const indexEntry = entries.find(entry =>
                entry.path.toLowerCase() === "index.html"
            ) || entries.find(entry =>
                entry.path.toLowerCase().endsWith("/index.html")
            );

            if (!indexEntry) {
                return res.status(400).json({
                    success: false,
                    message: "ZIP must contain an index.html file."
                });
            }

            const prefix = indexEntry.path.includes("/")
                ? indexEntry.path.slice(0, indexEntry.path.lastIndexOf("/") + 1)
                : "";

            const relevantEntries = entries.filter(entry =>
                entry.path.startsWith(prefix)
            );

            const html = (await indexEntry.buffer()).toString("utf8");
            const cssParts = [];
            const jsParts = [];
            const assetEntries = [];

            for (const entry of relevantEntries) {
                const relative = entry.path.slice(prefix.length);
                if (!relative) continue;

                const extension = path.posix.extname(relative).toLowerCase();

                if (!relative.includes("/") && extension === ".css") {
                    cssParts.push((await entry.buffer()).toString("utf8"));
                } else if (!relative.includes("/") && extension === ".js") {
                    jsParts.push((await entry.buffer()).toString("utf8"));
                } else if (
                    relative.startsWith("assets/") &&
                    /\.(jpg|jpeg|png|webp|gif|mp4|webm|mov)$/i.test(relative)
                ) {
                    assetEntries.push({ entry, relative });
                }
            }

            const files = {
                html,
                css: cssParts.join("\n\n"),
                js: jsParts.join("\n\n")
            };

            const filesError = validateFiles(files);
            if (filesError) {
                return res.status(400).json({
                    success: false,
                    message: filesError
                });
            }

            projectId = crypto.randomUUID();

            storageCreated = true;

            const mimeByExtension = {
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".png": "image/png",
                ".webp": "image/webp",
                ".gif": "image/gif",
                ".mp4": "video/mp4",
                ".webm": "video/webm",
                ".mov": "video/quicktime"
            };

            const referenceMap = new Map();
            let importedAssets = 0;
            let importedAssetBytes = 0;

            for (const item of assetEntries) {
                const extension = path.posix.extname(item.relative).toLowerCase();
                const mimeType = mimeByExtension[extension];
                const buffer = await item.entry.buffer();

                importedAssetBytes += buffer.length;

                if (
                    !mimeType ||
                    !buffer.length ||
                    importedAssetBytes > 20 * 1024 * 1024
                ) {
                    throw new Error("ZIP media exceeds the allowed import limit.");
                }

                const filename = crypto.randomUUID() + extension;

                if (!hasValidAssetSignature(buffer, mimeType)) {
                    throw new Error("ZIP contains an invalid or unsupported media file.");
                }

                await putAsset(
                    req.user.uid,
                    projectId,
                    filename,
                    buffer,
                    mimeType
                );

                referenceMap.set(item.relative, "assets/" + filename);
                importedAssets++;
            }

            // Update relative asset references in HTML, CSS and JavaScript.
            for (const [originalPath, newPath] of referenceMap) {
                const variants = [
                    originalPath,
                    "./" + originalPath
                ];

                for (const variant of variants) {
                    files.html = files.html.split(variant).join(newPath);
                    files.css = files.css.split(variant).join(newPath);
                    files.js = files.js.split(variant).join(newPath);
                }
            }

            const finalFilesError = validateFiles(files);
            if (finalFilesError) {
                throw new Error(finalFilesError);
            }

            const title = cleanTitle(
                path.basename(req.file.originalname, path.extname(req.file.originalname))
            ) || "Imported Website";

            const project = {
                projectId,
                ownerUid: req.user.uid,
                title,
                files,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            };

            await db.collection("websiteImportDrafts").doc(projectId).create({
                projectId,
                ownerUid: req.user.uid,
                title,
                files,
                importedAssets,
                createdAt: FieldValue.serverTimestamp()
            });

            return res.status(200).json({
                success: true,
                preview: true,
                message: "ZIP extracted and validated. Review before saving.",
                draft: { draftId: projectId, title, files },
                importedAssets
            });
        } catch (error) {
            console.error("Website ZIP import error:", error.message);

            if (storageCreated && projectId) {
                try {
                    await deleteProjectAssets(req.user.uid, projectId);
                } catch (cleanupError) {
                    console.error("ZIP import cleanup warning:", cleanupError.message);
                }
            }

            return res.status(400).json({
                success: false,
                message: "Could not safely import this ZIP. Check its files and format."
            });
        }
    });
});
// Confirm a validated ZIP import and save it to My Websites.
router.post("/import-zip/:draftId/confirm", async (req, res) => {
    try {
        const draftId = req.params.draftId;
        const draftRef = db.collection("websiteImportDrafts").doc(draftId);
        const projectRef = db.collection("websiteProjects").doc(draftId);

        const result = await db.runTransaction(async (tx) => {
            const draftSnap = await tx.get(draftRef);
            const projectSnap = await tx.get(projectRef);

            if (!draftSnap.exists || draftSnap.data().ownerUid !== req.user.uid) {
                throw new Error("Import draft not found.");
            }
            if (projectSnap.exists) {
                throw new Error("Project already exists.");
            }

            const draft = draftSnap.data();
            const filesError = validateFiles(draft.files);
            if (filesError) throw new Error(filesError);

            const project = {
                projectId: draftId,
                ownerUid: req.user.uid,
                title: draft.title,
                files: draft.files,
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            };

            tx.create(projectRef, project);
            tx.delete(draftRef);

            return {
                projectId: draftId,
                title: draft.title,
                files: draft.files,
                importedAssets: draft.importedAssets || 0
            };
        });

        return res.status(201).json({
            success: true,
            message: "Website ZIP imported successfully.",
            project: result
        });
    } catch (error) {
        console.error("ZIP import confirmation error:", error.message);
        return res.status(400).json({
            success: false,
            message: error.message || "Could not save imported website."
        });
    }
});

// Discard a ZIP import preview and remove its staged assets.
router.delete("/import-zip/:draftId", async (req, res) => {
    try {
        const draftRef = db.collection("websiteImportDrafts").doc(req.params.draftId);
        const draftSnap = await draftRef.get();

        if (!draftSnap.exists || draftSnap.data().ownerUid !== req.user.uid) {
            return res.status(404).json({
                success: false,
                message: "Import draft not found."
            });
        }

        await draftRef.delete();
        await deleteProjectAssets(req.user.uid, req.params.draftId);

        return res.json({ success: true, message: "Import preview discarded." });
    } catch (error) {
        console.error("ZIP import discard error:", error.message);
        return res.status(400).json({
            success: false,
            message: "Could not discard import preview."
        });
    }
});
// Create a website project
router.post("/", async (req, res) => {
    try {
        const title = cleanTitle(req.body.title || "Untitled Website");
        const files = req.body.files || {
            html: "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"><title>My Website</title></head><body><h1>My Website</h1></body></html>",
            css: "body { font-family: Arial, sans-serif; padding: 24px; }",
            js: ""
        };

        if (!title) {
            return res.status(400).json({
                success: false,
                message: "Project title is required."
            });
        }

        const filesError = validateFiles(files);
        if (filesError) {
            return res.status(400).json({
                success: false,
                message: filesError
            });
        }

        const projectId = crypto.randomUUID();

        const project = {
            projectId,
            ownerUid: req.user.uid,
            title,
            files,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp()
        };

        await db.collection("websiteProjects").doc(projectId).create(project);

        return res.status(201).json({
            success: true,
            project: {
                projectId,
                title,
                files
            }
        });
    } catch (error) {
        console.error("Website project create error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not create website project."
        });
    }
});

// Read-only self-check: shows which Firebase project and account the backend sees.
// Returns only the caller's own data. No secrets.
router.get("/diagnostics", async (req, res) => {
    try {
        const snapshot = await db.collection("websiteProjects")
            .where("ownerUid", "==", req.user.uid)
            .get();

        let adminProjectId = null;
        try {
            const options = getApp().options || {};
            adminProjectId = options.projectId ||
                (options.credential && options.credential.projectId) ||
                process.env.GOOGLE_CLOUD_PROJECT ||
                null;
        } catch (error) {
            adminProjectId = null;
        }

        const r2Status = await checkR2Connection();

        return res.json({
            success: true,
            r2: r2Status,
            uid: req.user.uid,
            signInProvider: req.user.firebase ? req.user.firebase.sign_in_provider : null,
            tokenFirebaseProject: req.user.aud || null,
            backendAdminProject: adminProjectId,
            projectsOwnedByThisUid: snapshot.size,
            projectIds: snapshot.docs.map((doc) => doc.id)
        });
    } catch (error) {
        console.error("Website diagnostics error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Diagnostics failed."
        });
    }
});

// List only the signed-in user's projects
router.get("/", async (req, res) => {
    try {
        const snapshot = await db.collection("websiteProjects")
            .where("ownerUid", "==", req.user.uid)
            .get();

        const projects = snapshot.docs.map((doc) => {
            const data = doc.data();
            return {
                projectId: data.projectId,
                title: data.title,
                updatedAt: data.updatedAt || null
            };
        });

        projects.sort((a, b) => {
            const aTime = a.updatedAt?.toMillis?.() || 0;
            const bTime = b.updatedAt?.toMillis?.() || 0;
            return bTime - aTime;
        });

        console.log("Website project list:", {
            ownerUidSuffix: String(req.user.uid).slice(-6),
            count: projects.length
        });

        return res.json({ success: true, projects });
    } catch (error) {
        console.error("Website project list error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not load website projects."
        });
    }
});

// Read a project, only if it belongs to this user
router.get("/:projectId", async (req, res) => {
    try {
        const ref = db.collection("websiteProjects").doc(req.params.projectId);
        const snapshot = await ref.get();

        if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
            return res.status(404).json({
                success: false,
                message: "Website project not found."
            });
        }

        const data = snapshot.data();

        return res.json({
            success: true,
            project: {
                projectId: data.projectId,
                title: data.title,
                files: data.files
            }
        });
    } catch (error) {
        console.error("Website project read error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not load website project."
        });
    }
});

// Update a project, only if it belongs to this user
router.put("/:projectId", async (req, res) => {
    try {
        const ref = db.collection("websiteProjects").doc(req.params.projectId);

        const result = await db.runTransaction(async (transaction) => {
            const snapshot = await transaction.get(ref);

            if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
                return { status: 404, message: "Website project not found." };
            }

            const existing = snapshot.data();
            const updates = {
                updatedAt: FieldValue.serverTimestamp()
            };

            if (req.body.title !== undefined) {
                const title = cleanTitle(req.body.title);
                if (!title) {
                    return { status: 400, message: "Project title cannot be empty." };
                }
                updates.title = title;
            }

            if (req.body.files !== undefined) {
                const filesError = validateFiles(req.body.files);

                if (filesError) {
                    return { status: 422, message: filesError };
                }

                const files = {
                    html: req.body.files.html || "",
                    css: req.body.files.css || "",
                    js: req.body.files.js || ""
                };

                if (!files.html.trim()) {
                    return { status: 422, message: "Website HTML cannot be empty." };
                }

                try {
                    const vm = require("vm");
                    new vm.Script(files.js, { filename: "website-save.js" });
                } catch (error) {
                    return {
                        status: 422,
                        message: "JavaScript syntax validation failed. Previous version remains unchanged."
                    };
                }

                if (JSON.stringify(files) !== JSON.stringify({
                    html: existing.files?.html || "",
                    css: existing.files?.css || "",
                    js: existing.files?.js || ""
                })) {
                    const versionRef = ref.collection("versions").doc();

                    transaction.set(versionRef, {
                        files: existing.files || {},
                        title: existing.title || "",
                        createdAt: FieldValue.serverTimestamp()
                    });
                }

                updates.files = files;
            }

            transaction.update(ref, updates);

            return { status: 200, message: "Website project saved successfully." };
        });

        return res.status(result.status).json({
            success: result.status === 200,
            message: result.message
        });

    } catch (error) {
        console.error("Website project update error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not save website project."
        });
    }
});
// List saved website versions
router.get("/:projectId/versions", async (req, res) => {
    try {
        const ref = db.collection("websiteProjects").doc(req.params.projectId);
        const snapshot = await ref.get();

        if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
            return res.status(404).json({ success: false, message: "Website project not found." });
        }

        const versions = await ref.collection("versions")
            .orderBy("createdAt", "desc")
            .limit(30)
            .get();

        return res.json({
            success: true,
            versions: versions.docs.map(doc => ({
                versionId: doc.id,
                title: doc.data().title || "",
                createdAt: doc.data().createdAt || null
            }))
        });
    } catch (error) {
        console.error("Website versions error:", error.message);
        return res.status(500).json({ success: false, message: "Could not load versions." });
    }
});

// Restore a saved website version
router.post("/:projectId/restore", async (req, res) => {
    try {
        const ref = db.collection("websiteProjects").doc(req.params.projectId);
        const versionId = req.body.versionId;

        if (typeof versionId !== "string" || !versionId.trim()) {
            return res.status(400).json({ success: false, message: "Version ID is required." });
        }

        const result = await db.runTransaction(async transaction => {
            const projectSnapshot = await transaction.get(ref);

            if (!projectSnapshot.exists || projectSnapshot.data().ownerUid !== req.user.uid) {
                return { status: 404, message: "Website project not found." };
            }

            const versionRef = ref.collection("versions").doc(versionId);
            const versionSnapshot = await transaction.get(versionRef);

            if (!versionSnapshot.exists) {
                return { status: 404, message: "Saved version not found." };
            }

            const current = projectSnapshot.data();
            const previous = versionSnapshot.data();

            const filesError = validateFiles(previous.files);
            if (filesError || !previous.files.html?.trim()) {
                return { status: 422, message: "This saved version is invalid and cannot be restored." };
            }

            const currentVersionRef = ref.collection("versions").doc();

            transaction.set(currentVersionRef, {
                files: current.files || {},
                title: current.title || "",
                createdAt: FieldValue.serverTimestamp()
            });

            transaction.update(ref, {
                files: previous.files,
                updatedAt: FieldValue.serverTimestamp()
            });

            return { status: 200, message: "Website version restored successfully.", files: previous.files };
        });

        return res.status(result.status).json({
            success: result.status === 200,
            message: result.message,
            ...(result.files ? { project: { projectId: req.params.projectId, files: result.files } } : {})
        });
    } catch (error) {
        console.error("Website version restore error:", error.message);
        return res.status(500).json({ success: false, message: "Could not restore website version." });
    }
});
// Upload one image or video to an owned website project.
router.post("/:projectId/assets", requireOwnedWebsiteProject, (req, res) => {
    upload.single("file")(req, res, async (error) => {
        if (error) {
            return res.status(400).json({
                success: false,
                error: error.message || "Asset upload failed."
            });
        }

        try {
            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    error: "Please select an image or video."
                });
            }

            if (!hasValidAssetSignature(req.file.buffer, req.file.mimetype)) {
                return res.status(400).json({
                    success: false,
                    error: "Invalid image or video file."
                });
            }

            const extension = path.extname(req.file.originalname).toLowerCase();
            const filename = crypto.randomUUID() + extension;

            await putAsset(
                req.user.uid,
                req.params.projectId,
                filename,
                req.file.buffer,
                req.file.mimetype
            );

            return res.status(201).json({
                success: true,
                message: "Asset uploaded successfully.",
                asset: {
                    filename,
                    mimeType: req.file.mimetype,
                    size: req.file.size,
                    url: "/api/websites/" +
                        encodeURIComponent(req.params.projectId) +
                        "/assets/" + encodeURIComponent(filename),
                    relativePath: "assets/" + filename
                }
            });
        } catch (uploadError) {
            console.error("Website asset upload error:", uploadError);

            return res.status(500).json({
                success: false,
                error: "Asset upload failed."
            });
        }
    });
});

// List assets belonging to an owned website project.
router.get("/:projectId/assets", requireOwnedWebsiteProject, async (req, res) => {
    try {
        const storedAssets = await listAssets(
            req.user.uid,
            req.params.projectId
        );

        const assets = storedAssets.map((item) => ({
            filename: item.filename,
            mimeType: item.mimeType,
            size: item.size,
            url: "/api/websites/" +
                encodeURIComponent(req.params.projectId) +
                "/assets/" + encodeURIComponent(item.filename),
            relativePath: "assets/" + item.filename
        }));

        return res.json({
            success: true,
            assets
        });
    } catch (error) {
        console.error("Website asset listing error:", error);

        return res.status(500).json({
            success: false,
            error: "Could not load website assets."
        });
    }
});

// Deliver an asset from R2 or legacy local storage.
router.get("/:projectId/assets/:filename", requireOwnedWebsiteProject, async (req, res) => {
    try {
        const asset = await getAsset(
            req.user.uid,
            req.params.projectId,
            req.params.filename
        );

        if (!asset) {
            return res.status(404).json({
                success: false,
                error: "Asset not found."
            });
        }

        res.setHeader(
            "Content-Type",
            asset.mimeType || getAssetMime(req.params.filename)
        );
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");

        return res.send(asset.buffer);
    } catch (error) {
        console.error("Website asset delivery error:", error);

        return res.status(500).json({
            success: false,
            error: "Could not load website asset."
        });
    }
});
// Export the complete website and its uploaded assets as a ZIP file.
router.get("/:projectId/export.zip", requireOwnedWebsiteProject, async (req, res) => {
    try {
        const project = req.websiteProject;

        const filesError = validateFiles(project.files);
        if (filesError) {
            return res.status(400).json({
                success: false,
                message: "Website project files are invalid."
            });
        }

        let html = project.files.html || "<!DOCTYPE html><html><head></head><body></body></html>";
        const css = String(project.files.css || "").replace(/<\/style/gi, "<\\/style");
        const js = String(project.files.js || "").replace(/<\/script/gi, "<\\/script");

        if (css) {
            const styleTag = "<style>" + css + "</style>";
            html = /<\/head>/i.test(html)
                ? html.replace(/<\/head>/i, styleTag + "</head>")
                : styleTag + html;
        }

        if (js) {
            const scriptTag = "<script>" + js + "</script>";
            html = /<\/body>/i.test(html)
                ? html.replace(/<\/body>/i, scriptTag + "</body>")
                : html + scriptTag;
        }

        const safeTitle = String(project.title || "website")
            .replace(/[^a-z0-9-_]/gi, "-")
            .replace(/-+/g, "-")
            .slice(0, 60) || "website";

        res.setHeader("Content-Type", "application/zip");
        res.setHeader(
            "Content-Disposition",
            'attachment; filename="' + safeTitle + '.zip"'
        );
        res.setHeader("Cache-Control", "private, no-store");

        const archive = typeof archiver === "function"
    ? archiver("zip", { zlib: { level: 6 } })
    : new archiver.ZipArchive({ zlib: { level: 6 } });

        archive.on("error", (error) => {
            console.error("Website ZIP error:", error.message);
            if (!res.headersSent) {
                res.status(500).json({
                    success: false,
                    message: "Could not create website ZIP."
                });
            } else {
                res.destroy(error);
            }
        });

        archive.pipe(res);
        archive.append(html, { name: "index.html" });

        const storedAssets = await listAssets(
            req.user.uid,
            req.params.projectId
        );

        for (const item of storedAssets) {
            const asset = await getAsset(
                req.user.uid,
                req.params.projectId,
                item.filename
            );

            if (asset) {
                archive.append(asset.buffer, {
                    name: "assets/" + item.filename
                });
            }
        }

        archive.finalize();
    } catch (error) {
        console.error("Website ZIP export error:", error.message);
        if (!res.headersSent) {
            return res.status(500).json({
                success: false,
                message: "Could not export website project."
            });
        }
        res.destroy(error);
    }
});

// Delete a project, only if it belongs to this user
router.delete("/:projectId", async (req, res) => {
    try {
        const ref = db.collection("websiteProjects").doc(req.params.projectId);
        const snapshot = await ref.get();

        if (!snapshot.exists || snapshot.data().ownerUid !== req.user.uid) {
            return res.status(404).json({
                success: false,
                message: "Website project not found."
            });
        }

        await ref.delete();

        try {
            await deleteProjectAssets(req.user.uid, req.params.projectId);
        } catch (cleanupError) {
            console.error("Website asset cleanup warning:", cleanupError.message);
        }

        return res.json({
            success: true,
            message: "Website project deleted."
        });
    } catch (error) {
        console.error("Website project delete error:", error.message);
        return res.status(500).json({
            success: false,
            message: "Could not delete website project."
        });
    }
});

module.exports = router;






