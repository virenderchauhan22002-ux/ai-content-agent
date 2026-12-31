const express = require("express");

module.exports = function createExploreRouter({ firebaseAuth, generateWithFallback }) {
    const router = express.Router();
    const { getFirestore, FieldValue } = require("firebase-admin/firestore");
    const db = getFirestore();

    router.use(async (req, res, next) => {
        try {
            const token = (req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
            if (!token) return res.status(401).json({ success: false, message: "Login required." });
            req.user = await firebaseAuth.verifyIdToken(token[1]);
            next();
        } catch {
            res.status(401).json({ success: false, message: "Invalid login session." });
        }
    });

    const userRef = req => db.collection("users").doc(req.user.uid);

    function dayKey() {
        const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Kolkata",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).formatToParts(new Date());
        const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
        return `${values.year}-${values.month}-${values.day}`;
    }

    function parseAIJson(raw, expected) {
        const cleaned = String(raw || "").replace(/```(?:json)?/gi, "").trim();
        const start = cleaned.indexOf(expected === "array" ? "[" : "{");
        const end = cleaned.lastIndexOf(expected === "array" ? "]" : "}");
        if (start < 0 || end < start) throw new Error("Invalid AI response");
        return JSON.parse(cleaned.slice(start, end + 1));
    }

    router.get("/state", async (req, res) => {
        try {
            const ref = userRef(req);
            const [topics, ideas, drafts] = await Promise.all([
                ref.collection("exploreTopics").orderBy("createdAt", "asc").get(),
                ref.collection("exploreIdeas").where("date", "==", dayKey()).get(),
                ref.collection("exploreDrafts").orderBy("updatedAt", "desc").limit(100).get()
            ]);

            res.json({
                success: true,
                topics: topics.docs.map(d => ({ id: d.id, ...d.data() })),
                ideas: ideas.docs.map(d => ({ id: d.id, ...d.data() })),
                drafts: drafts.docs.map(d => ({ id: d.id, ...d.data() }))
            });
        } catch (e) {
            console.error("Explore state:", e);
            res.status(500).json({ success: false, message: "Could not load Explore." });
        }
    });

    router.post("/topics", async (req, res) => {
        try {
            const topic = String(req.body.topic || "").trim().slice(0, 80);
            if (!topic) return res.status(400).json({ success: false, message: "Enter a topic." });

            const ref = userRef(req).collection("exploreTopics");
            const existing = await ref.get();

            if (existing.size >= 5) {
                return res.status(400).json({ success: false, message: "Maximum 5 topics allowed." });
            }
            if (existing.docs.some(d => String(d.data().topic).toLowerCase() === topic.toLowerCase())) {
                return res.status(409).json({ success: false, message: "Topic already added." });
            }

            const doc = await ref.add({ topic, createdAt: FieldValue.serverTimestamp() });
            res.json({ success: true, id: doc.id, topic });
        } catch (e) {
            console.error("Explore add topic:", e);
            res.status(500).json({ success: false, message: "Could not add topic." });
        }
    });

    router.delete("/topics/:id", async (req, res) => {
        try {
            await userRef(req).collection("exploreTopics").doc(req.params.id).delete();
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ success: false, message: "Could not delete topic." });
        }
    });

    router.post("/ideas/generate", async (req, res) => {
        try {
            const ref = userRef(req);
            const topics = await ref.collection("exploreTopics").get();
            if (topics.empty) {
                return res.status(400).json({ success: false, message: "Add a topic first." });
            }

            const date = dayKey();
            const ideasRef = ref.collection("exploreIdeas");
            const batch = db.batch();
            let added = 0;

            for (const topicDoc of topics.docs) {
                const topic = topicDoc.data().topic;
                const existing = await ideasRef
                    .where("date", "==", date)
                    .where("topicId", "==", topicDoc.id)
                    .get();

                const remaining = Math.max(0, 3 - existing.size);
                if (!remaining) continue;

                const prompt = `Create exactly ${remaining} fresh, useful and specific social media Reel/Shorts ideas for the topic "${topic}". Avoid repeating these existing ideas: ${existing.docs.map(d => d.data().title).join("; ")}. Return ONLY a JSON array of objects with keys: title, hook, angle.`;

                const raw = await generateWithFallback(prompt);
                const parsed = parseAIJson(raw, "array");

                for (const item of parsed.slice(0, remaining)) {
                    const doc = ideasRef.doc();
                    batch.set(doc, {
                        topicId: topicDoc.id,
                        topic,
                        date,
                        title: String(item.title || "Content idea").slice(0, 180),
                        hook: String(item.hook || "").slice(0, 500),
                        angle: String(item.angle || "").slice(0, 1000),
                        createdAt: FieldValue.serverTimestamp()
                    });
                    added++;
                }
            }

            if (added) await batch.commit();
            res.json({ success: true, added, date });
        } catch (e) {
            console.error("Explore idea generation:", e);
            res.status(500).json({ success: false, message: "Idea generation failed. Please try again." });
        }
    });

    router.post("/script", async (req, res) => {
        try {
            const ideaId = String(req.body.ideaId || "");
            const requestedLanguage = String(req.body.language || "hinglish").toLowerCase();
            const language = ["hinglish", "english", "hindi"].includes(requestedLanguage)
                ? requestedLanguage : "hinglish";
            if (!ideaId) return res.status(400).json({ success: false, message: "Idea is required." });

            const ref = userRef(req);
            const ideaDoc = await ref.collection("exploreIdeas").doc(ideaId).get();
            if (!ideaDoc.exists) {
                return res.status(404).json({ success: false, message: "Idea not found." });
            }

            const draftsRef = ref.collection("exploreDrafts");
            const existing = await draftsRef.where("ideaId", "==", ideaId).get();
            const existingDraft = existing.docs.find(d =>
                (d.data().language || "hinglish") === language
            );

            if (existingDraft) {
                res.json({
                    success: true,
                    existing: true,
                    draftId: existingDraft.id,
                    script: existingDraft.data()
                });
                return;
            }

            const idea = ideaDoc.data();
            const languageInstruction = {
                hinglish: "Write naturally in conversational Hinglish using Roman script.",
                english: "Write entirely in natural, fluent English.",
                hindi: "Write entirely in natural Hindi using Devanagari script."
            }[language];

            const prompt = `Create a complete Instagram Reel or YouTube Short.
Idea: ${idea.title}
Hook context: ${idea.hook}
Angle: ${idea.angle}
Language: ${languageInstruction}

Return ONLY valid JSON with keys: hook, script, title, caption, hashtags.
The script must contain complete scene-by-scene visual directions and matching voiceover.
Include a strong opening hook, useful detailed content, a complete ending and clear CTA.
Do not truncate, skip scenes, or end abruptly. Make it ready to record and publish.`;

            const generated = parseAIJson(await generateWithFallback(prompt), "object");
            const draft = {
                ideaId,
                language,
                topicId: idea.topicId || "",
                topic: idea.topic || "",
                ideaTitle: idea.title || "",
                hook: String(generated.hook || idea.hook || "").slice(0, 1000),
                script: String(generated.script || "").slice(0, 12000),
                title: String(generated.title || idea.title || "").slice(0, 180),
                caption: String(generated.caption || "").slice(0, 5000),
                hashtags: String(generated.hashtags || "").slice(0, 2000),
                createdAt: FieldValue.serverTimestamp(),
                updatedAt: FieldValue.serverTimestamp()
            };

            const saved = await draftsRef.add(draft);
            res.json({ success: true, existing: false, draftId: saved.id, script: draft });
        } catch (e) {
            console.error("Explore script:", e);
            res.status(500).json({ success: false, message: "Script generation failed." });
        }
    });

    router.post("/drafts", async (req, res) => {
        try {
            const data = req.body || {};
            const ref = userRef(req);
            const ideaId = String(data.ideaId || "");
            const requestedLanguage = String(data.language || "hinglish").toLowerCase();
            const language = ["hinglish", "english", "hindi"].includes(requestedLanguage)
                ? requestedLanguage : "hinglish";
            let idea = null;

            if (ideaId) {
                const ideaDoc = await ref.collection("exploreIdeas").doc(ideaId).get();
                if (!ideaDoc.exists) {
                    return res.status(404).json({ success: false, message: "Idea not found." });
                }
                idea = ideaDoc.data();
            }

            const draft = {
                ideaId,
                language,
                topicId: String(data.topicId || idea?.topicId || ""),
                topic: String(data.topic || idea?.topic || "").slice(0, 80),
                ideaTitle: String(data.ideaTitle || idea?.title || "").slice(0, 180),
                title: String(data.title || "").slice(0, 180),
                hook: String(data.hook || "").slice(0, 1000),
                script: String(data.script || "").slice(0, 12000),
                caption: String(data.caption || "").slice(0, 5000),
                hashtags: String(data.hashtags || "").slice(0, 2000),
                updatedAt: FieldValue.serverTimestamp()
            };

            if (!draft.title && !draft.script) {
                return res.status(400).json({ success: false, message: "Draft is empty." });
            }

            if (ideaId) {
                const existing = await ref.collection("exploreDrafts")
                    .where("ideaId", "==", ideaId).get();
                const existingDraft = existing.docs.find(d =>
                    (d.data().language || "hinglish") === language
                );

                if (existingDraft) {
                    await existingDraft.ref.update(draft);
                    return res.json({ success: true, id: existingDraft.id, updated: true });
                }
            }

            draft.createdAt = FieldValue.serverTimestamp();
            const doc = await ref.collection("exploreDrafts").add(draft);
            res.json({ success: true, id: doc.id, updated: false });
        } catch (e) {
            console.error("Explore save draft:", e);
            res.status(500).json({ success: false, message: "Could not save draft." });
        }
    });

    return router;
};
