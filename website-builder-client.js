/* wb-client toolbar-v2 */ console.log("website-builder-client toolbar-v2 loaded");
﻿(function () {
    "use strict";

    let workspace = null;

    function getWebsiteBuilderApiBase() {
        if (window.AIWebsitePlanning?.getApiBase) {
            return window.AIWebsitePlanning.getApiBase();
        }
        return (window.location.hostname === "localhost" ||
            window.location.hostname === "127.0.0.1")
            ? "http://localhost:3000"
            : "https://ai-content-agent-3hb3.onrender.com";
    }

    function openWebsiteBuilder() {
        if (workspace) return;

        const styles = document.createElement("style");
        styles.id = "websiteBuilderClientStyles";
        styles.textContent = `
            #websiteBuilderWorkspace {
                position: fixed;
                inset: 0;
                z-index: 99999;
                overflow-y: auto;
                background: var(--ac-soft,#f6f7fb);
                color: var(--ac-ink,#1f2430);
                font-family: inherit;
                padding: 28px;
                box-sizing: border-box;
            }
            .wb-topbar {
                display: flex;
                align-items: center;
                justify-content: space-between;
                max-width: 1100px;
                margin: 0 auto 55px;
            }
            .wb-title {
                font-size: 22px;
                font-weight: 700;
            }
            .wb-back {
                border: 1px solid var(--ac-line,#e6e8f0);
                background: #fff;
                color: var(--ac-text,#2b3142);
                border-radius: 10px;
                padding: 11px 17px;
                cursor: pointer;
                font-size: 14px;
            }
            .wb-content {
                max-width: 760px;
                margin: 55px auto;
                text-align: center;
            }
            .wb-content h1 {
                font-size: clamp(30px, 5vw, 44px);
                margin: 0 0 14px;
                letter-spacing: -1px;
            }
            .wb-content p {
                color: var(--ac-muted-strong,#6b7390);
                font-size: 16px;
                line-height: 1.7;
                margin: 0 auto;
                max-width: 570px;
            }
            .wb-form {
                margin: 32px auto 0;
                text-align: left;
                max-width: 700px;
            }
            .wb-label {
                display: block;
                font-size: 14px;
                font-weight: 650;
                margin-bottom: 10px;
            }
            .wb-prompt {
                width: 100%;
                min-height: 150px;
                resize: vertical;
                box-sizing: border-box;
                border: 1px solid var(--ac-line,#e6e8f0);
                border-radius: 14px;
                padding: 16px;
                font: inherit;
                font-size: 15px;
                line-height: 1.6;
                color: var(--ac-ink,#1f2430);
                background: #fff;
                outline: none;
            }
            .wb-prompt:focus {
                border-color: var(--ac-primary,#5b5cf0);
                box-shadow: 0 0 0 3px rgba(100,121,223,.12);
            }
            .wb-hint {
                color: var(--ac-muted-strong,#6b7390);
                font-size: 13px;
                margin-top: 9px;
            }
            .wb-generate {
                display: block;
                width: 100%;
                margin-top: 20px;
                border: 0;
                border-radius: 12px;
                padding: 15px 20px;
                background: var(--ac-primary,#5b5cf0);
                color: #fff;
                font-size: 15px;
                font-weight: 650;
                cursor: pointer;
            }
            .wb-generate:hover {
                background: var(--ac-primary-hover,#4a4bd6);
            }
            .wb-generate:disabled {
                opacity: .6;
                cursor: not-allowed;
            }
            .wb-message {
                min-height: 22px;
                margin-top: 13px;
                font-size: 14px;
                color: var(--ac-danger,#b54747);
            }
            @media(max-width:600px) {
                #websiteBuilderWorkspace { padding: 18px; }
                .wb-topbar { margin-bottom: 35px; }
                .wb-content { margin-top: 40px; }
            }
        `;
        document.head.appendChild(styles);

        workspace = document.createElement("section");
        workspace.id = "websiteBuilderWorkspace";
        workspace.setAttribute("role", "dialog");
        workspace.setAttribute("aria-modal", "true");
        workspace.setAttribute("aria-label", "Website Builder");

        workspace.innerHTML = `
            <header class="wb-topbar">
                <div class="wb-title">Website Builder</div>
                <button type="button" class="wb-back" data-wb-back>
                    Ã¢â€ Â Back to Chat
                </button>
            </header>
            <main class="wb-content">
                <h1>Build your website with AI</h1>
                <p>
                    Describe the website you want to create.
                    Our AI will turn your idea into a website.
                </p>

                <div style="max-width:700px;margin:0 auto 18px;text-align:right;">
                    <button type="button" data-wb-mywebsites
                        style="padding:11px 17px;border:1px solid var(--ac-line,#e6e8f0);border-radius:10px;background:#fff;color:var(--ac-text,#2b3142);font-weight:600;cursor:pointer;">
                        My Websites
                    </button>
                </div>

                <section data-wb-projects hidden
                    style="max-width:700px;margin:0 auto 25px;padding:18px;background:#fff;border:1px solid var(--ac-line,#e6e8f0);border-radius:14px;text-align:left;">
                    <h2 style="margin:0 0 14px;font-size:19px;">My Saved Websites</h2>                    <div data-wb-project-list style="display:grid;gap:12px;"></div>
                    <div data-wb-project-message style="margin-top:12px;font-size:14px;color:var(--ac-muted-strong,#6b7390);" role="status"></div>
                </section>
            </main>
        `;

        document.body.appendChild(workspace);
        

        workspace.querySelector("[data-wb-back]")
            .addEventListener("click", closeWebsiteBuilder);
        workspace.querySelector("[data-wb-mywebsites]")
            .addEventListener("click", loadMyWebsites);
        // Show the user's saved websites as soon as the builder opens.
        loadMyWebsites();
document.addEventListener("keydown", handleEscape);
    }

    function addWebsitePlanChatMessage(role, text) {
        const messages = workspace?.querySelector("[data-wb-plan-messages]");
        if (!messages) return;

        const bubble = document.createElement("div");
        bubble.style.cssText = "padding:10px 12px;border-radius:10px;line-height:1.5;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere;" +
            (role === "user"
                ? "background:var(--ac-tint-solid,#eceefe);color:var(--ac-navy,#102c57);margin-left:30px;"
                : "background:var(--ac-soft,#f6f7fb);color:var(--ac-text,#2b3142);margin-right:30px;");
        bubble.textContent = text;
        messages.appendChild(bubble);
        messages.scrollTop = messages.scrollHeight;
    }

    function renderWebsitePlanSummary(plan, readyForApproval, status) {
        const panel = workspace?.querySelector("[data-wb-plan-messages]");
        if (!panel) return;

        const card = document.createElement("div");
        card.style.cssText = "padding:13px;border:1px solid var(--ac-line,#e6e8f0);border-radius:11px;background:var(--ac-soft,#f6f7fb);color:var(--ac-ink,#1f2430);font-size:13px;";
        const heading = document.createElement("strong");
        heading.textContent = "Agreed Website Plan";
        card.appendChild(heading);

        const fields = [
            ["Purpose", plan.purpose],
            ["Target audience", plan.targetAudience],
            ["Pages", plan.pages],
            ["Sections", plan.sections],
            ["Design", plan.design],
            ["Content", plan.content],
            ["Features", plan.features],
            ["Admin panel", plan.adminPanel],
            ["Additional requirements", plan.additionalRequirements]
        ];

        fields.forEach(([label, value]) => {
            const normalized = Array.isArray(value)
                ? value.filter(Boolean).join(", ")
                : String(value || "").trim();
            if (!normalized) return;
            const row = document.createElement("p");
            row.style.cssText = "margin:7px 0 0;line-height:1.5;";
            const strong = document.createElement("b");
            strong.textContent = label + ": ";
            const content = document.createElement("span");
            content.textContent = normalized;
            row.append(strong, content);
            card.appendChild(row);
        });

        const note = document.createElement("p");
        note.style.cssText = "margin:10px 0 0;color:var(--ac-muted-strong,#6b7390);font-size:12px;";
        note.textContent = status === "approved"
            ? "Plan approved. You can now generate the website."
            : readyForApproval
                ? "Review this summary. Generation will unlock after your approval."
                : "More details are needed. Continue the conversation.";
        card.appendChild(note);

        if (readyForApproval && status === "draft") {
            const approve = document.createElement("button");
            approve.type = "button";
            approve.textContent = "Approve Plan";
            approve.style.cssText = "margin-top:11px;padding:10px 14px;border:0;border-radius:8px;background:var(--ac-success,#16834b);color:#fff;font-weight:600;cursor:pointer;";
            approve.addEventListener("click", async function () {
                approve.disabled = true;
                approve.textContent = "Approving...";
                try {
                    const result = await window.AIWebsitePlanning.approve(window.AIWebsitePlanning.getPlanId());
                    card.remove();
                    addWebsitePlanChatMessage("assistant", result.message || "Plan approved.");
                    renderWebsitePlanSummary(plan, true, "approved");
                } catch (error) {
                    approve.disabled = false;
                    approve.textContent = "Approve Plan";
                    addWebsitePlanChatMessage("assistant", error.message || "Plan approval failed.");
                }
            });
            card.appendChild(approve);
        } else if (status === "approved") {
            const generate = document.createElement("button");
            generate.type = "button";
            generate.textContent = "Generate Website";
            generate.style.cssText = "margin-top:11px;padding:10px 14px;border:0;border-radius:8px;background:var(--ac-primary,#5b5cf0);color:#fff;font-weight:600;cursor:pointer;";
            generate.addEventListener("click", async function () {
                generate.disabled = true;
                generate.textContent = "Generating...";
                const statusNode = workspace.querySelector("[data-wb-plan-status]");
                statusNode.textContent = "AI is generating your approved website...";
                try {
                    const result = await window.AIWebsitePlanning.generate(window.AIWebsitePlanning.getPlanId());
                    addWebsitePlanChatMessage("assistant", "Website generated and saved: " + (result.project?.title || "Website") + ". You can open it from My Websites.");
                    statusNode.textContent = "Website generated successfully. Project saved.";
                    window.AIWebsitePlanning.clearPlanId();
                    if (result.project && result.project.files) {
                        await openWebsitePreview(result.project.title, result.project.files, result.project.projectId, result.project.websiteUrl);
                    }
                    await loadMyWebsites();
                } catch (error) {
                    generate.disabled = false;
                    generate.textContent = "Generate Website";
                    statusNode.textContent = error.message || "Website generation failed.";
                }
            });
            card.appendChild(generate);
        }

        panel.appendChild(card);
        panel.scrollTop = panel.scrollHeight;
    }

    async function restoreWebsitePlanningSession() {
        if (!workspace || !window.AIWebsitePlanning) return;
        const planId = window.AIWebsitePlanning.getPlanId();
        if (!planId) return;

        const messages = workspace.querySelector("[data-wb-plan-messages]");
        if (messages.dataset.restoredPlanId === planId) return;

        try {
            const result = await window.AIWebsitePlanning.getPlan(planId);
            messages.dataset.restoredPlanId = planId;
            addWebsitePlanChatMessage("assistant", "Aapka previous planning session mil gaya. Yahin se continue kar sakte hain.");
            renderWebsitePlanSummary(result.plan || {}, result.readyForApproval, result.status);
            const input = workspace.querySelector("[data-wb-plan-input]");
            if (result.status === "generated") {
                workspace.querySelector("[data-wb-plan-status]").textContent =
                    "This plan has already generated a website. Open My Websites to view it.";
            }
        } catch (error) {
            if (/planning session not found/i.test(error.message || "")) {
                window.AIWebsitePlanning.clearPlanId();
            }
            workspace.querySelector("[data-wb-plan-status]").textContent =
                error.message || "Previous planning session could not be loaded.";
        }
    }

    async function sendWebsitePlanMessage() {
        if (!workspace) return;
        const input = workspace.querySelector("[data-wb-plan-input]");
        const send = workspace.querySelector("[data-wb-plan-send]");
        const status = workspace.querySelector("[data-wb-plan-status]");
        const message = input.value.trim();
        if (!message) {
            input.focus();
            return;
        }
        if (!window.AIWebsitePlanning) {
            status.textContent = "Website Planning module did not load. Refresh the page.";
            return;
        }

        input.value = "";
        send.disabled = true;
        send.textContent = "Sending...";
        status.textContent = "AI is reviewing your requirements...";
        addWebsitePlanChatMessage("user", message);

        try {
            const result = await window.AIWebsitePlanning.chat(
                message,
                window.AIWebsitePlanning.getPlanId()
            );
            window.AIWebsitePlanning.setPlanId(result.planId);
            addWebsitePlanChatMessage("assistant", result.assistantMessage || "Let's refine your requirements.");
            renderWebsitePlanSummary(result.plan || {}, result.readyForApproval === true, "draft");
            status.textContent = result.readyForApproval
                ? "Your plan is ready for review."
                : "Continue discussing the missing requirements.";
        } catch (error) {
            status.textContent = error.message || "Planning request failed.";
        } finally {
            send.disabled = false;
            send.textContent = "Send Message";
        }
    }

    async function getWebsiteBuilderToken() {
        const [firebaseApp, firebaseAuth] = await Promise.all([
            import("https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js"),
            import("https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js")
        ]);

        const firebaseConfig = {
            apiKey: "AIzaSyAF9-LEij0O7caT5I74f2UtfGDdc78JGqQ",
            authDomain: "ai-content-agent-a9820.firebaseapp.com",
            projectId: "ai-content-agent-a9820",
            storageBucket: "ai-content-agent-a9820.firebasestorage.app",
            messagingSenderId: "833284009437",
            appId: "1:833284009437:web:91859542fb1f87ccdb9a34"
        };

        const app = firebaseApp.getApps().length
            ? firebaseApp.getApp()
            : firebaseApp.initializeApp(firebaseConfig);

        const auth = firebaseAuth.getAuth(app);

        // Wait for Firebase to restore the saved login before deciding the user is signed out.
        if (typeof auth.authStateReady === "function") {
            await auth.authStateReady();
        }

        if (!auth.currentUser) {
            throw new Error("Please log in to view your saved websites.");
        }

        return await auth.currentUser.getIdToken();
    }

    async function loadWebsiteAssetUrls(projectId) {
        if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
            throw new Error("Invalid website project ID.");
        }

        const token = await getWebsiteBuilderToken();
        const base = getWebsiteBuilderApiBase();

        const listResponse = await fetch(
            base + "/api/websites/" + encodeURIComponent(projectId) + "/assets",
            {
                headers: { "Authorization": "Bearer " + token },
                cache: "no-store"
            }
        );

        const listData = await listResponse.json().catch(() => ({}));

        if (!listResponse.ok || !listData.success || !Array.isArray(listData.assets)) {
            throw new Error(listData.message || "Could not load website assets.");
        }

        const urls = {};
        const objectUrls = [];

        try {
            for (const asset of listData.assets) {
                if (
                    !asset ||
                    typeof asset.filename !== "string" ||
                    !/^[a-f0-9-]{36}\.(jpg|jpeg|png|webp|gif|mp4|webm|mov)$/i.test(asset.filename) ||
                    asset.url !== "/api/websites/" + encodeURIComponent(projectId) +
                        "/assets/" + encodeURIComponent(asset.filename)
                ) {
                    continue;
                }

                const response = await fetch(base + asset.url, {
                    headers: { "Authorization": "Bearer " + token },
                    cache: "no-store"
                });

                if (!response.ok) {
                    throw new Error("Could not load asset: " + asset.filename);
                }

                const blob = await response.blob();
                const objectUrl = URL.createObjectURL(blob);

                urls["assets/" + asset.filename] = objectUrl;
                objectUrls.push(objectUrl);
            }

            return {
                urls: urls,
                revoke: function () {
                    objectUrls.forEach(function (url) {
                        URL.revokeObjectURL(url);
                    });
                    objectUrls.length = 0;
                }
            };
        } catch (error) {
            objectUrls.forEach(function (url) {
                URL.revokeObjectURL(url);
            });
            throw error;
        }
    }

    function rewriteWebsiteAssetReferences(content, assetUrls) {
        let result = String(content || "");

        Object.keys(assetUrls).forEach(function (relativePath) {
            const escapedPath = relativePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            result = result.replace(
                new RegExp("(?<![a-zA-Z0-9_./-])" + escapedPath, "g"),
                assetUrls[relativePath]
            );
        });

        return result;
    }

    async function openWebsitePreview(title, files, projectId, websiteUrl) {
        if (!workspace) return;

        const oldPreview = workspace.querySelector("[data-wb-preview]");
        if (oldPreview) {
            if (oldPreview._revokeAssets) oldPreview._revokeAssets();
            oldPreview.remove();
        }

        const loadedAssets = await loadWebsiteAssetUrls(projectId);

        if (!workspace) {
            loadedAssets.revoke();
            return;
        }

        const overlay = document.createElement("section");
        overlay.setAttribute("data-wb-preview", "true");
        overlay._revokeAssets = loadedAssets.revoke;
        overlay.style.cssText =
            "position:fixed;inset:0;z-index:100001;background:#fff;display:flex;flex-direction:column;";

        const topbar = document.createElement("div");
        topbar.style.cssText =
            "height:58px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:0 18px;background:var(--ac-ink,#1f2430);color:#fff;";

        const heading = document.createElement("strong");
        heading.textContent = title || "Website Preview";

        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.textContent = "Close Preview";
        closeButton.style.cssText =
            "padding:9px 14px;border:0;border-radius:8px;background:#fff;color:var(--ac-ink,#1f2430);font-weight:600;cursor:pointer;";

        closeButton.addEventListener("click", function () {
            loadedAssets.revoke();
            overlay.remove();
        });

        const safeWebsiteUrl = typeof websiteUrl === "string" &&
            /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev\/?$/i.test(websiteUrl)
            ? websiteUrl
            : "";

        if (safeWebsiteUrl) {
            const liveLink = document.createElement("a");
            liveLink.href = safeWebsiteUrl;
            liveLink.target = "_blank";
            liveLink.rel = "noopener noreferrer";
            liveLink.textContent = "Open Live Website";
            liveLink.style.cssText =
                "padding:9px 14px;border-radius:8px;background:#2563eb;color:#fff;font-weight:600;text-decoration:none;";
            topbar.append(heading, liveLink, closeButton);
        } else {
            topbar.append(heading, closeButton);
        }

        const frame = document.createElement("iframe");
        frame.title = "Generated Website Preview";
        frame.setAttribute("sandbox", "allow-scripts");
        frame.style.cssText = "width:100%;height:100%;border:0;background:#fff;";

        let html = rewriteWebsiteAssetReferences(
            files.html || "<!DOCTYPE html><html><head></head><body></body></html>",
            loadedAssets.urls
        );

        const css = rewriteWebsiteAssetReferences(files.css || "", loadedAssets.urls)
            .replace(/<\/style/gi, "<\\/style");

        const js = rewriteWebsiteAssetReferences(files.js || "", loadedAssets.urls)
            .replace(/<\/script/gi, "<\\/script");

        if (css) {
            const styleTag = "<style>" + css + "</style>";
            if (/<\/head>/i.test(html)) {
                html = html.replace(/<\/head>/i, styleTag + "</head>");
            } else {
                html = styleTag + html;
            }
        }

        if (js) {
            const scriptTag = "<script>" + js + "</script>";
            if (/<\/body>/i.test(html)) {
                html = html.replace(/<\/body>/i, scriptTag + "</body>");
            } else {
                html += scriptTag;
            }
        }

        frame.srcdoc = html;
        overlay.append(topbar, frame);
        workspace.appendChild(overlay);
    }    async function openWebsiteEditor(projectId) {
        if (!workspace) return;

        const oldEditor = workspace.querySelector("[data-wb-editor]");
        if (oldEditor) oldEditor.remove();

        const editor = document.createElement("section");
        editor.setAttribute("data-wb-editor", "true");

        editor.innerHTML = `
<style>
[data-wb-editor]{position:fixed;inset:0;z-index:100000;background:var(--ac-page-bg,linear-gradient(145deg,#eaf5ff 0%,#f8fbff 46%,#edf7ff 100%));color:var(--ac-text,#2b3142);display:flex;flex-direction:column;overflow:hidden;font-family:Inter,system-ui,sans-serif}
[data-wb-editor] [hidden]{display:none!important}
[data-wb-editor] button{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 13px;border:1px solid var(--ac-line,#e6e8f0);border-radius:8px;background:#fff;color:var(--ac-text,#2b3142);font-family:inherit;font-size:13px;font-weight:600;cursor:pointer}
[data-wb-editor] button:disabled{opacity:.5;cursor:not-allowed}
[data-wb-editor] button.dark{background:var(--ac-primary-grad,linear-gradient(135deg,#5b5cf0,#7778ff));border-color:var(--ac-primary,#5b5cf0);color:#fff}
[data-wb-editor] button.on{background:var(--ac-tint-solid,#eceefe)}
[data-wb-editor] .bar{display:flex;align-items:center;gap:10px;padding:10px 16px;background:#fff;border:1px solid var(--ac-line,#e6e8f0);flex-shrink:0;flex-wrap:wrap}
[data-wb-editor] .end{margin-left:auto}
[data-wb-editor] .title b{display:block;font-size:19px}
[data-wb-editor] .title span{font-size:12px;color:var(--ac-muted-strong,#6b7390)}
[data-wb-editor] .main{flex:1;min-height:0;display:grid;grid-template-columns:260px minmax(0,1fr)}
[data-wb-editor] aside{overflow:auto;background:#fff;border-right:1px solid var(--ac-line,#e6e8f0);padding:14px}
[data-wb-editor] aside h3{margin:0 0 10px;font-size:14px}
[data-wb-editor] aside .files{display:grid;gap:3px;padding-bottom:14px;margin-bottom:14px;border-bottom:1px solid var(--ac-line,#e6e8f0)}
[data-wb-editor] .files button{justify-content:flex-start;border-color:transparent}
[data-wb-editor] .files button.on{background:var(--ac-tint-solid,#eceefe)}
[data-wb-editor] textarea[data-ai-prompt]{width:100%;height:100px;box-sizing:border-box;padding:10px;border:1px solid var(--ac-line,#e6e8f0);border-radius:8px;resize:vertical;font-family:inherit;font-size:13px;line-height:1.5}
[data-wb-editor] .row{display:flex;gap:7px;flex-wrap:wrap;margin-top:8px}
[data-wb-editor] .wide{width:100%}
[data-wb-editor] .note{margin-top:10px;padding:10px;border:1px solid var(--ac-line,#e6e8f0);border-radius:8px;background:var(--ac-soft,#f6f7fb);font-size:12px;line-height:1.45}
[data-wb-editor] .work{display:flex;flex-direction:column;min-width:0;min-height:0}
[data-wb-editor] .panes{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,60%) minmax(0,40%)}
[data-wb-editor] .panes.codeonly{grid-template-columns:minmax(0,1fr)}
[data-wb-editor] .panes.codeonly .preview{display:none}
[data-wb-editor] .code{display:flex;min-height:0;background:#fff}
[data-wb-editor] .gutter,[data-wb-editor] .code textarea{margin:0;padding:12px 8px;font:13px/20px Consolas,monospace;box-sizing:border-box;height:100%}
[data-wb-editor] .gutter{width:48px;overflow:hidden;text-align:right;color:var(--ac-muted,#8a91a8);white-space:pre;border-right:1px solid var(--ac-line,#e6e8f0)}
[data-wb-editor] .code textarea{flex:1;min-width:0;border:0;outline:0;resize:none;white-space:pre}
[data-wb-editor] .preview{display:flex;flex-direction:column;min-height:0;background:#fff;border-left:1px solid var(--ac-line,#e6e8f0)}
[data-wb-editor] iframe{flex:1;width:100%;border:0;background:#fff}
[data-wb-editor] .main.mini{grid-template-columns:minmax(0,1fr)}
[data-wb-editor] .main.mini aside{display:none}
[data-wb-editor] .history{position:absolute;left:16px;bottom:64px;width:290px;max-height:50vh;overflow:auto;display:grid;gap:6px;padding:12px;background:#fff;border:1px solid var(--ac-line,#e6e8f0);border-radius:10px;box-shadow:0 8px 28px #0002;font-size:13px}
[data-wb-editor] svg{flex-shrink:0}
[data-wb-editor] header.bar{padding:18px 22px;gap:18px;border-radius:10px}
[data-wb-editor] header .title b{font-size:25px}
[data-wb-editor] header .title span{font-size:15px}
[data-wb-editor] header>button:first-child{border:0}
[data-wb-editor] .bar button{padding:11px 17px;font-size:14px}
[data-wb-editor] .main{margin:4px 0;grid-template-columns:minmax(240px,21%) minmax(0,1fr)}
[data-wb-editor] aside{border:1px solid var(--ac-line,#e6e8f0);border-radius:10px}
[data-wb-editor] aside h3{display:flex;gap:10px;align-items:center;font-size:16px}
[data-wb-editor] .folder{display:flex;gap:8px;align-items:center;font-size:14px;padding:6px}
[data-wb-editor] .files button{margin-left:22px;gap:10px;font-size:14px}
[data-wb-editor] .files i{font:700 10px/17px monospace;width:17px;text-align:center;border-radius:3px}
[data-wb-editor] .work{background:#fff}
[data-wb-editor] .work>.bar{border-width:0 0 1px}
[data-wb-editor] .tab{display:flex;gap:9px;align-items:center;padding:10px 16px;border:1px solid var(--ac-line,#e6e8f0);border-radius:8px 8px 0 0}
[data-wb-editor] .panes{grid-template-columns:minmax(0,53%) minmax(0,47%)}
[data-wb-editor] .preview{margin:8px;border:1px solid var(--ac-line,#e6e8f0);border-radius:8px;overflow:hidden}
[data-wb-editor] .edit{position:relative;flex:1;min-width:0}
[data-wb-editor] .edit pre,[data-wb-editor] .code .edit textarea{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:12px 8px;border:0;box-sizing:border-box;font:13px/20px Consolas,monospace;letter-spacing:0;white-space:pre;tab-size:4;overflow:auto}
[data-wb-editor] .edit pre{overflow:hidden;color:var(--ac-text,#2b3142);background:#fff}
[data-wb-editor] .code .edit textarea{background:transparent;color:transparent;caret-color:var(--ac-text,#2b3142)}
[data-wb-editor] footer.bar{padding:18px 20px;border-radius:10px}
[data-wb-editor] .work{container-type:inline-size}
[data-wb-editor] .work>.bar{flex-wrap:nowrap;gap:8px;padding:10px 14px}
[data-wb-editor] .work>.bar .tab{flex-shrink:1;min-width:0;white-space:nowrap}
[data-wb-editor] .wbtools{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:nowrap;margin-left:auto;background:none;box-shadow:none;border:0;border-radius:0;padding:0}
[data-wb-editor] .wbtools button{white-space:nowrap;padding:9px 14px;font-size:13.5px;gap:7px}
[data-wb-editor] .preview .bar{padding:10px 14px;gap:8px}
[data-wb-editor] .preview .bar button{padding:7px 10px;font-size:13px}
[data-wb-editor] .preview .bar .rfsh{margin-left:auto}
[data-wb-editor] aside h3 .newf{margin-left:auto;padding:2px 10px;font-size:18px;line-height:1.2;border-color:var(--ac-line,#e6e8f0)}
[data-wb-editor] .newfile{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;margin:0 0 12px;padding:10px;border:1px solid var(--ac-line,#e6e8f0);border-radius:10px;background:var(--ac-soft,#f6f7fb)}
[data-wb-editor] .newfile input,[data-wb-editor] .newfile select{box-sizing:border-box;min-width:0;padding:8px 10px;border:1px solid var(--ac-line,#e6e8f0);border-radius:8px;background:#fff;color:var(--ac-text,#2b3142);font:inherit;font-size:13px}
[data-wb-editor] .newfile .row,[data-wb-editor] .newfile .nferr{grid-column:1/-1;margin-top:0}
[data-wb-editor] .newfile .nferr{font-size:12px;color:var(--ac-danger,#b54747);min-height:0}
[data-wb-editor] .extras{display:grid;gap:3px}
[data-wb-editor] .xrow{display:flex;align-items:center;gap:2px}
[data-wb-editor] .xrow .xopen{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-wb-editor] .xrow .xdel{margin-left:0;padding:4px 9px;border-color:transparent;color:var(--ac-muted-strong,#6b7390)}
@container (max-width:860px){[data-wb-editor] .wbtools button{padding:9px 11px}[data-wb-editor] .wbtools .lbl{display:none}}
@media(max-width:760px){[data-wb-editor] .main{grid-template-columns:minmax(0,1fr);grid-template-rows:35% 65%}[data-wb-editor] .main.mini{grid-template-rows:100%}[data-wb-editor] .panes{grid-template-columns:minmax(0,1fr);grid-template-rows:1fr 1fr}[data-wb-editor] .panes.codeonly{grid-template-rows:1fr}}
</style>
<header class="bar">
<button type="button" data-editor-close aria-label="Back"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>
<div class="title"><b>Website Editor</b><span>Edit your website files and see live preview</span></div>
<button type="button" class="end" data-wb-save-top><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M8 3v5h7M8 21v-7h8v7"/></svg> Save Project</button>
<button type="button" class="dark" data-wb-zip><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg> Download ZIP</button>
</header>
<div class="main">
<aside>
<h3><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2h9l5 5v15H6zM14 2v6h6"/></svg> Files<button type="button" class="newf" data-wb-newfile title="Create file" aria-label="Create file">+</button></h3>
<div class="newfile" data-wb-newfile-panel hidden>
<input type="text" data-wb-newfile-name placeholder="File name (e.g. about)" maxlength="100" autocomplete="off" spellcheck="false" aria-label="File name">
<select data-wb-newfile-ext aria-label="File extension"><option value="html">.html</option><option value="css">.css</option><option value="js">.js</option><option value="json">.json</option><option value="txt">.txt</option><option value="md">.md</option><option value="svg">.svg</option><option value="xml">.xml</option></select>
<div class="row"><button type="button" class="dark" data-wb-newfile-create>Create</button><button type="button" data-wb-newfile-cancel>Cancel</button></div>
<div class="nferr" data-wb-newfile-msg role="alert"></div>
</div>
<div class="files">
<div class="folder">&#8964; <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h6l2 3h10v10H3z"/></svg> my-website</div>
<button type="button" data-tab="html" class="on"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg> index.html</button>
<button type="button" data-tab="css"><i style="background:#2563eb;color:#fff">#</i> style.css</button>
<button type="button" data-tab="js"><i style="background:#facc15">JS</i> script.js</button>
<div class="extras" data-wb-extra-list></div>
</div>
<h3><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 3v4M17 5h4"/></svg> AI Edit Prompt</h3>
<textarea data-ai-prompt placeholder="Tell me what changes you want... (e.g. Add a dark mode, update colors, or fix the layout)"></textarea>
<input type="file" data-ai-attachments multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" hidden>
<div class="row">
<button type="button" data-ai-attach title="Attach images or videos">&#128206; Attach</button>
<button type="button" data-ai-clear-attachments hidden>Remove attachments</button>
<span data-ai-attachment-status style="font-size:11px;color:var(--ac-muted-strong,#6b7390)">Attach images/videos (max 10 files, 25 MB each)</span>
<button type="button" class="wide" data-ai-edit><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg> Apply Changes</button>
</div>
<div class="note" data-ai-result hidden></div>
<div class="note" data-ai-draft-actions hidden><b>AI draft preview.</b> Nothing is saved yet.
<div class="row"><button type="button" class="dark" data-ai-accept>Accept Changes</button><button type="button" data-ai-discard>Discard Changes</button></div></div>
</aside>
<div class="work">
<div class="bar">
<span class="tab"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg> <b data-wb-filename>index.html</b></span>
<div class="wbtools end" data-wb-tools>
<button type="button" data-view="code"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg><span class="lbl">Code</span></button>
<button type="button" class="on" data-view="split"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16v16H4zM12 4v16"/></svg><span class="lbl">Split</span></button>
<button type="button" data-wb-full><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg><span class="lbl">Full Screen</span></button>
<button type="button" data-wb-mini><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg><span class="lbl">Minimize</span></button>
<button type="button" data-wb-close2><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg><span class="lbl">Back</span></button>
</div>
</div>
<div class="panes">
<div class="code"><div class="gutter" data-wb-gutter></div><div class="edit"><pre data-wb-hl aria-hidden="true"></pre><textarea data-html-code spellcheck="false" wrap="off"></textarea><textarea data-css-code spellcheck="false" wrap="off" hidden></textarea><textarea data-js-code spellcheck="false" wrap="off" hidden></textarea><textarea data-extra-code spellcheck="false" wrap="off" hidden></textarea></div></div>
<div class="preview">
<div class="bar"><strong><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6"/></svg> Live Preview</strong><button type="button" class="rfsh" data-wb-refresh><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg> Refresh</button></div>
<iframe data-live-frame title="Live website preview" sandbox="allow-scripts"></iframe>
</div>
</div>
</div>
</div>
<footer class="bar">
<button type="button" class="dark" data-apply-save><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"/></svg> Apply &amp; Save</button>
<button type="button" data-wb-history><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/></svg> Version History</button>
<span data-editor-status role="status" style="font-size:12px;color:var(--ac-muted-strong,#6b7390)">Loading website...</span>
<button type="button" class="end" data-wb-close3><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg> Back</button>
</footer>
<div class="history" data-wb-history-panel hidden></div>
        `;

        workspace.appendChild(editor);

        const status = editor.querySelector("[data-editor-status]");
        const aiButton = editor.querySelector("[data-ai-edit]");
        const aiResultBox = editor.querySelector("[data-ai-result]");
        const aiDraftActions = editor.querySelector("[data-ai-draft-actions]");
        const aiAcceptButton = editor.querySelector("[data-ai-accept]");
        const aiDiscardButton = editor.querySelector("[data-ai-discard]");
        const saveButton = editor.querySelector("[data-apply-save]");
        const htmlInput = editor.querySelector("[data-html-code]");
        const cssInput = editor.querySelector("[data-css-code]");
        const jsInput = editor.querySelector("[data-js-code]");
        const extraInput = editor.querySelector("[data-extra-code]");
        const promptInput = editor.querySelector("[data-ai-prompt]");
        const liveFrame = editor.querySelector("[data-live-frame]");

        let editorAssetState = {
            urls: {},
            revoke: function () {}
        };

        async function refreshEditorAssetUrls() {
            const nextAssets = await loadWebsiteAssetUrls(projectId);
            editorAssetState.revoke();
            editorAssetState = nextAssets;
        }

        editor.addEventListener("remove", function () {
            editorAssetState.revoke();
        });

        const aiAttachmentInput = editor.querySelector("[data-ai-attachments]");
        const aiAttachButton = editor.querySelector("[data-ai-attach]");
        const aiClearAttachmentsButton = editor.querySelector("[data-ai-clear-attachments]");
        const aiAttachmentStatus = editor.querySelector("[data-ai-attachment-status]");
        let aiAttachmentIds = [];
        let aiAttachmentFiles = [];

        aiAttachButton.addEventListener("click", () => aiAttachmentInput.click());

        aiClearAttachmentsButton.addEventListener("click", function () {
            aiAttachmentIds = [];
            aiAttachmentFiles = [];
            aiAttachmentInput.value = "";
            aiAttachmentStatus.textContent = "Attach images/videos (max 10 files, 25 MB each)";
            aiClearAttachmentsButton.hidden = true;
        });

        aiAttachmentInput.addEventListener("change", async function () {
            const files = Array.from(aiAttachmentInput.files || []);
            if (!files.length) return;

            const allowed = [
                "image/jpeg", "image/png", "image/webp", "image/gif",
                "video/mp4", "video/webm", "video/quicktime"
            ];

            if (aiAttachmentFiles.length + files.length > 10) {
                status.textContent = "Maximum 10 attachments are allowed.";
                aiAttachmentInput.value = "";
                return;
            }

            for (const file of files) {
                if (file.size > 25 * 1024 * 1024 || !allowed.includes(file.type)) {
                    status.textContent = "Use supported image/video files up to 25 MB each.";
                    aiAttachmentInput.value = "";
                    return;
                }
            }

            aiAttachButton.disabled = true;
            aiAttachmentStatus.textContent = "Uploading attachments...";
            try {
                const token = await getWebsiteBuilderToken();
                const formData = new FormData();
                files.forEach(file => formData.append("files", file, file.name));

                const response = await fetch(
                    getWebsiteBuilderApiBase() + "/api/chat-attachments/upload",
                    {
                        method: "POST",
                        headers: { "Authorization": "Bearer " + token },
                        body: formData
                    }
                );
                const data = await response.json().catch(() => ({}));

                if (!response.ok || !data.success || !Array.isArray(data.files) ||
                    data.files.length !== files.length ||
                    data.files.some(item => typeof item.attachmentId !== "string")) {
                    throw new Error(data.message || "Attachment upload failed.");
                }

                aiAttachmentIds.push(...data.files.map(item => item.attachmentId));
                aiAttachmentFiles.push(...data.files.map(item => item.name || item.originalName || "Attachment"));
                aiAttachmentStatus.textContent =
                    aiAttachmentFiles.length + " file(s): " + aiAttachmentFiles.join(", ");
                aiClearAttachmentsButton.hidden = false;
            } catch (error) {
                status.textContent = error.message || "Attachment upload failed.";
                aiAttachmentStatus.textContent = "Attachment upload failed.";
            } finally {
                aiAttachButton.disabled = false;
                aiAttachmentInput.value = "";
            }
        });

        let currentTitle = "Website";
        let currentFiles = null;
        let savedFiles = null; // last files known to be saved in the backend: { html, css, js }
        let liveTimer = null;
        let pendingAiDraft = null; // { files: {html, css, js}, title } - kept separate from the editor fields until accepted
        let isSaving = false;

        editor.querySelector("[data-editor-close]").addEventListener("click", function () {
            clearTimeout(liveTimer);
            editorAssetState.revoke();
            editor.remove();
        });

        function readDraft() {
            return {
                html: htmlInput.value,
                css: cssInput.value,
                js: jsInput.value
            };
        }

        function updateLivePreview() {
            const files = pendingAiDraft ? pendingAiDraft.files : readDraft();

            if (!files.html.trim()) {
                status.textContent = "HTML cannot be empty.";
                return;
            }

            // An extra .html file that is open in the editor is previewed instead of index.html.
            let baseHtml = files.html;
            if (!pendingAiDraft && activeExtra && /\.html?$/i.test(activeExtra) && typeof extraFiles[activeExtra] === "string") {
                baseHtml = extraFiles[activeExtra];
            }
            let html = rewriteWebsiteAssetReferences(baseHtml, editorAssetState.urls);
            const css = rewriteWebsiteAssetReferences(files.css || "", editorAssetState.urls)
                .replace(/<\/style/gi, "<\\/style");
            const js = String(files.js || "").replace(/<\/script/gi, "<\\/script");

            if (css) {
                const styleTag = "<style>" + css + "</style>";
                if (/<\/head>/i.test(html)) {
                    html = html.replace(/<\/head>/i, styleTag + "</head>");
                } else {
                    html = styleTag + html;
                }
            }

            if (js) {
                const scriptTag = "<script>" + js + "</script>";
                if (/<\/body>/i.test(html)) {
                    html = html.replace(/<\/body>/i, scriptTag + "</body>");
                } else {
                    html += scriptTag;
                }
            }

            html = applyExtraFilesToPreview(html);
            liveFrame.srcdoc = html;
        }

        function scheduleLivePreview() {
            clearTimeout(liveTimer);
            liveTimer = setTimeout(updateLivePreview, 350);
        }

        [htmlInput, cssInput, jsInput].forEach(function (input) {
            input.addEventListener("input", scheduleLivePreview);
        });

        editor.querySelectorAll("[data-tab]").forEach(function (button) {
            button.addEventListener("click", function () {
                const selected = button.getAttribute("data-tab");

                editor.querySelector("[data-wb-filename]").textContent =
                    { html: "index.html", css: "style.css", js: "script.js" }[selected];
                htmlInput.hidden = selected !== "html";
                cssInput.hidden = selected !== "css";
                jsInput.hidden = selected !== "js";

                editor.querySelectorAll("[data-tab]").forEach(function (tab) {
                    tab.classList.toggle("on", tab === button);
                });
            });
        });

        const $ = function (selector) { return editor.querySelector(selector); };
        const gutter = $("[data-wb-gutter]");
        const hl = $("[data-wb-hl]");
        const inputs = [htmlInput, cssInput, jsInput, extraInput];
        function updateGutter() {
            const input = inputs.find(function (item) { return !item.hidden; });
            gutter.textContent = input.value.split("\n").map(function (_, i) { return i + 1; }).join("\n");
            gutter.scrollTop = input.scrollTop;
            const safe = input.value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
            hl.innerHTML = safe.replace(/&lt;[^<>]*>/g, function (tag) {
                return '<span style="color:#a31515">' + tag.replace(/"[^"]*"/g, '<span style="color:#0451a5">$&</span>') + "</span>";
            }) + "\n";
            syncScroll(input);
        }
        function syncScroll(input) {
            gutter.scrollTop = input.scrollTop;
            hl.scrollTop = input.scrollTop;
            hl.scrollLeft = input.scrollLeft;
        }
        inputs.forEach(function (input) {
            input.addEventListener("input", updateGutter);
            input.addEventListener("scroll", function () { syncScroll(input); });
        });
        editor.querySelectorAll("[data-tab]").forEach(function (tab) {
            tab.addEventListener("click", updateGutter);
        });
        editor.querySelectorAll("[data-view]").forEach(function (button) {
            button.addEventListener("click", function () {
                $(".panes").classList.toggle("codeonly", button.dataset.view === "code");
                editor.querySelectorAll("[data-view]").forEach(function (item) {
                    item.classList.toggle("on", item === button);
                });
            });
        });
        $("[data-wb-full]").addEventListener("click", function () {
            if (document.fullscreenElement) document.exitFullscreen();
            else if (editor.requestFullscreen) editor.requestFullscreen();
        });
        $("[data-wb-mini]").addEventListener("click", function () {
            if (document.fullscreenElement) document.exitFullscreen();
            else $(".main").classList.toggle("mini");
        });
        ["[data-wb-close2]", "[data-wb-close3]"].forEach(function (selector) {
            $(selector).addEventListener("click", function () { $("[data-editor-close]").click(); });
        });
        $("[data-wb-refresh]").addEventListener("click", updateLivePreview);
        $("[data-wb-save-top]").addEventListener("click", function () { saveButton.click(); });
        $("[data-wb-zip]").addEventListener("click", async function () {
            try {
                await window.AIWebsitePlanning.downloadProjectZip(projectId, currentTitle);
                status.textContent = "ZIP download started (last saved version).";
            } catch (error) {
                status.textContent = error.message || "ZIP download failed.";
            }
        });


        // ===== Create File (extra project files) =====
        // The backend project holds html/css/js. Extra files created here live in the editor, in the
        // Live Preview and in this browser (localStorage). To store them on the server, set
        // window.WB_EXTRA_FILES_BACKEND = true once the API accepts "extraFiles" (see notes).
        const EXTRA_EXTS = ["html", "htm", "css", "js", "cjs", "mjs", "jsx", "ts", "tsx", "json", "txt", "md", "svg", "xml", "yml", "yaml", "toml", "webmanifest", "example", "rules"];
        const MAX_EXTRA_FILES = 197;
        const MAX_EXTRA_BYTES = 700 * 1024;
        const CORE_FILES = { "index.html": "html", "style.css": "css", "script.js": "js" };
        const NAME_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
        const extraStoreKey = "wbExtra:" + projectId;
        const newFilePanel = $("[data-wb-newfile-panel]");
        const newFileName = $("[data-wb-newfile-name]");
        const newFileExt = $("[data-wb-newfile-ext]");
        const newFileMsg = $("[data-wb-newfile-msg]");
        const extraList = $("[data-wb-extra-list]");
        let extraFiles = {};
        let activeExtra = null;

        function extOf(name) {
            const m = /\.([A-Za-z0-9]+)$/.exec(name);
            return m ? m[1].toLowerCase() : "";
        }
        function byteLength(text) { return new Blob([String(text)]).size; }
        function escapeRegExp(text) { return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

        function validateNewName(raw, selectedExt) {
            let name = String(raw || "").trim().replace(/^\.\//, "");
            if (!name) return { error: "Enter a file name." };
            if (name.length > 100) return { error: "File name is too long (max 100 characters)." };
            if (/\\|\.\.|^\/|\/$|\s/.test(name)) return { error: "Use letters, numbers, - _ . and / for folders only. No spaces or '..'." };
            let ext = extOf(name);
            if (!ext) {
                if (/\.$/.test(name)) return { error: "File name cannot end with a dot." };
                name += "." + selectedExt;
                ext = selectedExt;
            }
            if (EXTRA_EXTS.indexOf(ext) === -1) {
                return { error: "Unsupported type ." + ext + ". Supported: " + EXTRA_EXTS.map(function (e) { return "." + e; }).join(" ") };
            }
            if (!name.split("/").every(function (part) { return NAME_SEGMENT.test(part); })) {
                return { error: "Invalid file name. Start each part with a letter or number." };
            }
            return { name: name };
        }

        function starterContent(name) {
            const ext = extOf(name);
            if (ext === "html" || ext === "htm") {
                const stylesheetPath = "../".repeat(name.split("/").length - 1) + "style.css";
                return '<!DOCTYPE html>\n<html lang="en">\n<head>\n    <meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n    <title>New Page</title>\n    <link rel="stylesheet" href="' + stylesheetPath + '">\n</head>\n<body>\n\n</body>\n</html>\n';
            }
            if (ext === "css") return "/* " + name + " */\n";
            if (ext === "js") return "// " + name + "\n";
            if (ext === "json") return "{}\n";
            if (ext === "svg") return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n\n</svg>\n';
            if (ext === "xml") return '<?xml version="1.0" encoding="UTF-8"?>\n';
            return "";
        }

        function persistExtras() {
            try {
                if (Object.keys(extraFiles).length) localStorage.setItem(extraStoreKey, JSON.stringify(extraFiles));
                else localStorage.removeItem(extraStoreKey);
            } catch (error) { console.warn("Extra files not stored in browser:", error); }
        }

        function sanitizeExtraMap(source) {
            const clean = {};
            if (!source || typeof source !== "object" || Array.isArray(source)) return clean;
            Object.keys(source).forEach(function (name) {
                const value = source[name];
                if (typeof value !== "string" || Object.keys(clean).length >= MAX_EXTRA_FILES) return;
                if (name.length > 100 || EXTRA_EXTS.indexOf(extOf(name)) === -1) return;
                if (!name.split("/").every(function (part) { return NAME_SEGMENT.test(part); }) || /\.\./.test(name)) return;
                if (CORE_FILES[name.toLowerCase()]) return;
                if (byteLength(value) > MAX_EXTRA_BYTES) return;
                clean[name] = value;
            });
            return clean;
        }

        function loadExtraFiles(project) {
            let source = null;

            if (project && project.fileTree && typeof project.fileTree === "object" && !Array.isArray(project.fileTree)) {
                source = {};
                Object.keys(project.fileTree).forEach(function (name) {
                    if (!CORE_FILES[name.toLowerCase()]) {
                        source[name] = project.fileTree[name];
                    }
                });
            } else if (project) {
                source = project.extraFiles || (project.files && project.files.extraFiles) || null;
            }

            if (!source || !Object.keys(source).length) {
                try { source = JSON.parse(localStorage.getItem(extraStoreKey) || "null"); } catch (error) { source = null; }
            }

            extraFiles = sanitizeExtraMap(source);
            renderExtraList();
        }

        function badgeFor(name) {
            const ext = extOf(name);
            const badge = document.createElement("i");
            const map = { css: ["#", "#2563eb", "#fff"], js: ["JS", "#facc15", "#111"], json: ["{}", "#16a34a", "#fff"], html: ["<>", "#ea580c", "#fff"], htm: ["<>", "#ea580c", "#fff"] };
            const look = map[ext] || [ext.slice(0, 2).toUpperCase(), "#94a3b8", "#fff"];
            badge.textContent = look[0];
            badge.style.cssText = "background:" + look[1] + ";color:" + look[2];
            return badge;
        }

        function renderExtraList() {
            extraList.replaceChildren();
            Object.keys(extraFiles).sort().forEach(function (name) {
                const row = document.createElement("div");
                row.className = "xrow";
                const open = document.createElement("button");
                open.type = "button";
                open.className = "xopen" + (name === activeExtra ? " on" : "");
                open.title = name;
                open.appendChild(badgeFor(name));
                open.appendChild(document.createTextNode(" " + name));
                open.addEventListener("click", function () { openExtra(name); });
                const del = document.createElement("button");
                del.type = "button";
                del.className = "xdel";
                del.title = "Delete " + name;
                del.setAttribute("aria-label", "Delete " + name);
                del.textContent = "\u00d7";
                del.addEventListener("click", function () { deleteExtra(name); });
                row.append(open, del);
                extraList.appendChild(row);
            });
        }

        function showCoreTab(selected) {
            const button = editor.querySelector('[data-tab="' + selected + '"]');
            if (button) button.click();
        }

        function openExtra(name) {
            if (typeof extraFiles[name] !== "string") return;
            activeExtra = name;
            htmlInput.hidden = true;
            cssInput.hidden = true;
            jsInput.hidden = true;
            extraInput.hidden = false;
            extraInput.value = extraFiles[name];
            editor.querySelectorAll("[data-tab]").forEach(function (tab) { tab.classList.remove("on"); });
            editor.querySelector("[data-wb-filename]").textContent = name;
            renderExtraList();
            updateGutter();
            updateLivePreview();
            extraInput.scrollTop = 0;
        }

        function deleteExtra(name) {
            if (pendingAiDraft) { status.textContent = "Accept or discard the AI draft first."; return; }
            if (!window.confirm('Delete "' + name + '" from this project?')) return;
            delete extraFiles[name];
            persistExtras();
            if (activeExtra === name) showCoreTab("html");
            renderExtraList();
            updateLivePreview();
            status.textContent = 'Deleted "' + name + '". Click Apply & Save to keep the project in sync.';
        }

        // Switching to index.html / style.css / script.js leaves the extra file.
        editor.querySelectorAll("[data-tab]").forEach(function (button) {
            button.addEventListener("click", function () {
                const wasExtra = activeExtra;
                activeExtra = null;
                extraInput.hidden = true;
                renderExtraList();
                updateGutter();
                if (wasExtra) updateLivePreview();
            });
        });

        extraInput.addEventListener("input", function () {
            if (!activeExtra || pendingAiDraft) return;
            extraFiles[activeExtra] = extraInput.value;
            clearTimeout(extraInput._persistTimer);
            extraInput._persistTimer = setTimeout(persistExtras, 400);
            if (byteLength(extraInput.value) > MAX_EXTRA_BYTES) {
                status.textContent = activeExtra + " is larger than " + (MAX_EXTRA_BYTES / 1024) + " KB. Reduce it before saving.";
            }
            scheduleLivePreview();
        });

        function setNewFilePanel(open) {
            newFilePanel.hidden = !open;
            newFileMsg.textContent = "";
            if (open) { newFileName.value = ""; newFileName.focus(); }
        }
        $("[data-wb-newfile]").addEventListener("click", function () { setNewFilePanel(newFilePanel.hidden); });
        $("[data-wb-newfile-cancel]").addEventListener("click", function () { setNewFilePanel(false); });
        newFileName.addEventListener("keydown", function (event) {
            if (event.key === "Enter") { event.preventDefault(); createNewFile(); }
            else if (event.key === "Escape") { setNewFilePanel(false); }
        });
        $("[data-wb-newfile-create]").addEventListener("click", createNewFile);

        function createNewFile() {
            newFileMsg.textContent = "";
            if (pendingAiDraft) { newFileMsg.textContent = "Accept or discard the AI draft first."; return; }
            const result = validateNewName(newFileName.value, newFileExt.value);
            if (result.error) { newFileMsg.textContent = result.error; return; }
            const name = result.name;
            const lower = name.toLowerCase();

            const coreKey = CORE_FILES[lower];
            const existing = Object.keys(extraFiles).find(function (key) { return key.toLowerCase() === lower; });

            if (coreKey || existing) {
                if (!window.confirm('"' + (existing || name) + '" already exists. Overwrite it with a new empty file? Its current content will be replaced.')) return;
            } else if (Object.keys(extraFiles).length >= MAX_EXTRA_FILES) {
                newFileMsg.textContent = "Maximum " + MAX_EXTRA_FILES + " extra files per project.";
                return;
            }

            const content = starterContent(name);
            if (coreKey) {
                const target = coreKey === "html" ? htmlInput : coreKey === "css" ? cssInput : jsInput;
                target.value = coreKey === "html" ? content : coreKey === "css" ? "" : "";
                showCoreTab(coreKey);
                updateGutter();
                updateLivePreview();
            } else {
                extraFiles[existing || name] = content;
                persistExtras();
                renderExtraList();
                openExtra(existing || name);
            }
            setNewFilePanel(false);
            status.textContent = 'Created "' + (existing || name) + '". Edit it, then click Apply & Save.';
        }

        function applyExtraFilesToPreview(html) {
            const names = Object.keys(extraFiles);
            if (!names.length) return html;
            const lookup = {};
            names.forEach(function (name) {
                const ext = extOf(name);
                const text = String(extraFiles[name]);
                lookup[name] = { body: text, type: ext === "json" ? "application/json" : ext === "css" ? "text/css" : ext === "js" ? "text/javascript" : "text/plain" };
                if (ext === "css") {
                    html = html.replace(new RegExp("<link\\b[^>]*href=[\"']\\s*(?:\\./)?" + escapeRegExp(name) + "(?:[?#][^\"']*)?\\s*[\"'][^>]*>", "gi"),
                        function () { return "<style>" + text.replace(/<\/style/gi, "<\\/style") + "</style>"; });
                } else if (ext === "js") {
                    html = html.replace(new RegExp("<script\\b[^>]*src=[\"']\\s*(?:\\./)?" + escapeRegExp(name) + "(?:[?#][^\"']*)?\\s*[\"'][^>]*>\\s*</script>", "gi"),
                        function () { return "<script>" + text.replace(/<\/script/gi, "<\\/script") + "</script>"; });
                }
            });
            // fetch("data.json") etc. inside the sandboxed preview is answered from the editor files.
            const shim = "<script>(function(){var F=" + JSON.stringify(lookup).replace(/</g, "\\u003c") +
                ";var of=window.fetch;window.fetch=function(u){try{var k=String(u&&u.url||u).replace(/^\\.?\\//,'').split(/[?#]/)[0];" +
                "if(Object.prototype.hasOwnProperty.call(F,k))return Promise.resolve(new Response(F[k].body,{status:200,headers:{'Content-Type':F[k].type}}));}catch(e){}" +
                "return of.apply(this,arguments)}})();<\/script>";
            if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, function (match) { return match + shim; });
            return shim + html;
        }

        function validateExtrasBeforeSave() {
            const names = Object.keys(extraFiles);
            const core = readDraft();
            const totalFiles = names.length + 3;

            if (totalFiles > 200) return "Maximum 200 files allowed per website.";

            let totalBytes = byteLength(core.html) + byteLength(core.css) + byteLength(core.js);

            for (let i = 0; i < names.length; i++) {
                const name = names[i];
                const content = extraFiles[name];

                totalBytes += byteLength(content);

                if (extOf(name) === "json" && content.trim()) {
                    try { JSON.parse(content); }
                    catch (error) { return name + " has invalid JSON (" + error.message + ")."; }
                }
            }

            if (totalBytes > MAX_EXTRA_BYTES) {
                return "Total project size exceeds 700 KB. Reduce the combined file sizes before saving.";
            }

            return "";
        }

        // Version history: is browser ke localStorage me, last 10 versions
        const historyKey = "wbVersions:" + projectId;
        const historyPanel = $("[data-wb-history-panel]");
        function readVersions() {
            try { return JSON.parse(localStorage.getItem(historyKey)) || []; } catch (error) { return []; }
        }
        function addVersion(files) {
            const list = readVersions();
            if (list[0] && JSON.stringify(list[0].files) === JSON.stringify(files)) return;
            list.unshift({ time: Date.now(), files: files });
            try { localStorage.setItem(historyKey, JSON.stringify(list.slice(0, 10))); }
            catch (error) { console.warn("Version not stored:", error); }
        }
        $("[data-wb-history]").addEventListener("click", function () {
            historyPanel.hidden = !historyPanel.hidden;
            if (historyPanel.hidden) return;
            const list = readVersions();
            historyPanel.textContent = list.length ? "Restore a version" : "No saved versions yet.";
            list.forEach(function (version) {
                const item = document.createElement("button");
                item.type = "button";
                item.textContent = new Date(version.time).toLocaleString();
                item.addEventListener("click", function () {
                    if (pendingAiDraft || isSaving || !savedFiles) {
                        status.textContent = "Finish the current AI draft or save first.";
                        return;
                    }
                    htmlInput.value = version.files.html || "";
                    cssInput.value = version.files.css || "";
                    jsInput.value = version.files.js || "";
                    historyPanel.hidden = true;
                    updateGutter();
                    updateLivePreview();
                    status.textContent = "Version restored in editor. Click Apply & Save to keep it.";
                });
                historyPanel.appendChild(item);
            });
        });

        try {
            const token = await getWebsiteBuilderToken();

            const response = await fetch(
                getWebsiteBuilderApiBase() + "/api/websites/" + encodeURIComponent(projectId),
                { headers: { "Authorization": "Bearer " + token } }
            );

            const data = await response.json().catch(() => ({}));

            if (!response.ok || !data.success || !data.project || !data.project.files) {
                throw new Error(data.message || "Could not load website.");
            }

            currentTitle = data.project.title || "Website";
            currentFiles = data.project.files;

            htmlInput.value = currentFiles.html || "";
            cssInput.value = currentFiles.css || "";
            jsInput.value = currentFiles.js || "";
            loadExtraFiles(data.project);

            // Read back from the textareas: the browser normalizes CRLF to LF, so comparing raw project text would give false "unsaved" results.
            savedFiles = readDraft();
            addVersion(savedFiles);
            updateGutter();

            await refreshEditorAssetUrls();
            updateLivePreview();
            status.textContent = "Website loaded. Edit code or ask AI. Preview updates live.";
        } catch (error) {
            status.textContent = error.message || "Could not load website.";
            aiButton.disabled = true;
            saveButton.disabled = true;
            return;
        }

        function clearAiResult() {
            aiResultBox.hidden = true;
            aiResultBox.textContent = "";
        }

        function normalizeChangedFiles(changedFiles) {
            const result = { html: false, css: false, js: false };
            const mark = function (name) {
                const key = String(name || "").toLowerCase().replace(/^.*[\\/.]/, "");
                if (key === "html" || key === "htm") result.html = true;
                else if (key === "css") result.css = true;
                else if (key === "js" || key === "javascript") result.js = true;
            };

            if (Array.isArray(changedFiles)) {
                changedFiles.forEach(function (item) {
                    mark(item && typeof item === "object" ? (item.type || item.name || item.file || item.path) : item);
                });
            } else if (changedFiles && typeof changedFiles === "object") {
                Object.keys(changedFiles).forEach(function (key) {
                    if (changedFiles[key]) mark(key);
                });
            } else if (typeof changedFiles === "string") {
                changedFiles.split(/[\s,]+/).forEach(mark);
            }

            return result;
        }

        function renderAiResult(data) {
            clearAiResult();

            const summary = typeof data.summary === "string" ? data.summary.trim() : "";
            const hasChangedFiles = data.changedFiles !== undefined && data.changedFiles !== null;

            if (!summary && !hasChangedFiles) return;

            if (summary) {
                const summaryTitle = document.createElement("strong");
                summaryTitle.textContent = "AI Summary";
                summaryTitle.style.cssText = "display:block;margin-bottom:5px;";
                const summaryText = document.createElement("div");
                summaryText.textContent = summary;
                summaryText.style.cssText = "line-height:1.5;white-space:pre-wrap;";
                aiResultBox.appendChild(summaryTitle);
                aiResultBox.appendChild(summaryText);
            }

            if (hasChangedFiles) {
                const changed = normalizeChangedFiles(data.changedFiles);
                const filesTitle = document.createElement("strong");
                filesTitle.textContent = "Files changed";
                filesTitle.style.cssText = "display:block;margin:" + (summary ? "11px" : "0") + " 0 6px;";
                const chips = document.createElement("div");
                chips.style.cssText = "display:flex;gap:7px;flex-wrap:wrap;";

                [["html", "HTML"], ["css", "CSS"], ["js", "JavaScript"]].forEach(function (entry) {
                    const isChanged = changed[entry[0]];
                    const chip = document.createElement("span");
                    chip.textContent = entry[1] + (isChanged ? " \u2013 changed" : " \u2013 unchanged");
                    chip.style.cssText = isChanged
                        ? "padding:4px 9px;border-radius:999px;background:var(--ac-success,#16834b);color:white;font-weight:600;"
                        : "padding:4px 9px;border-radius:999px;background:#e8ecf4;color:var(--ac-muted-strong,#6b7390);";
                    chips.appendChild(chip);
                });

                aiResultBox.appendChild(filesTitle);
                aiResultBox.appendChild(chips);
            }

            aiResultBox.hidden = false;
        }

        function buildValidatedAiDraft(data) {
            const files = data && data.project && data.project.files;

            if (!files || typeof files.html !== "string" || !files.html.trim()) {
                throw new Error("AI returned an invalid draft (HTML is missing). Nothing was changed.");
            }

            ["css", "js"].forEach(function (key) {
                if (files[key] !== undefined && files[key] !== null && typeof files[key] !== "string") {
                    throw new Error("AI returned an invalid draft (" + key.toUpperCase() + " must be text). Nothing was changed.");
                }
            });

            return {
                files: {
                    html: files.html,
                    css: files.css || "",
                    js: files.js || ""
                },
                title: data.project.title || ""
            };
        }

        function setDraftMode(active) {
            [htmlInput, cssInput, jsInput, extraInput].forEach(function (input) {
                input.readOnly = active;
            });
            aiDraftActions.hidden = !active;
            aiButton.disabled = active;
            saveButton.disabled = active || isSaving;
        }

        aiAcceptButton.addEventListener("click", function () {
            if (!pendingAiDraft) return;

            if (isSaving) {
                status.textContent = "Please wait for the save to finish, then accept the AI changes.";
                return;
            }

            const files = pendingAiDraft.files;

            if (typeof files.html !== "string" || !files.html.trim()) {
                status.textContent = "AI draft has no HTML and cannot be accepted.";
                return;
            }

            currentTitle = pendingAiDraft.title || currentTitle;
            currentFiles = { html: files.html, css: files.css, js: files.js };

            htmlInput.value = files.html;
            cssInput.value = files.css;
            jsInput.value = files.js;
            updateGutter();

            pendingAiDraft = null;
            setDraftMode(false);
            updateLivePreview();
            status.textContent = "AI changes accepted into the editor. Click Apply & Save to save them.";
        });

        aiDiscardButton.addEventListener("click", function () {
            if (!pendingAiDraft) return;

            pendingAiDraft = null;
            setDraftMode(false);
            clearAiResult();
            updateLivePreview();
            status.textContent = "AI draft discarded. Your previous editor content is restored.";
        });

        aiButton.addEventListener("click", async function () {
            const prompt = promptInput.value.trim();

            if (pendingAiDraft) {
                status.textContent = "Accept or discard the current AI draft before generating another one.";
                return;
            }

            // The backend edits the last SAVED version, so unsaved editor work would be lost on Accept.
            const editorFiles = readDraft();
            if (
                !savedFiles ||
                editorFiles.html !== savedFiles.html ||
                editorFiles.css !== savedFiles.css ||
                editorFiles.js !== savedFiles.js
            ) {
                status.textContent = "Please click Apply & Save before generating another AI edit. You have unsaved changes.";
                return;
            }

            if (!prompt) {
                status.textContent = "Please describe the changes you want.";
                return;
            }

            aiButton.disabled = true;
            aiButton.textContent = "Generating...";
            clearAiResult();
            status.textContent = "AI is editing your website. Please wait...";

            try {
                const token = await getWebsiteBuilderToken();
                const response = await fetch(
                    getWebsiteBuilderApiBase() + "/api/websites/" + encodeURIComponent(projectId) + "/edit",
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": "Bearer " + token
                        },
                        body: JSON.stringify({ prompt: prompt, attachmentIds: aiAttachmentIds })
                    }
                );

                const data = await response.json().catch(() => ({}));

                if (!response.ok || !data.success || !data.project || !data.project.files) {
                    throw new Error(data.message || "AI editing failed.");
                }

                pendingAiDraft = buildValidatedAiDraft(data);

                setDraftMode(true);
                updateLivePreview();
                renderAiResult(data);
                status.textContent = "AI draft ready in the preview. Accept or discard it. Nothing is saved yet.";
            } catch (error) {
                status.textContent = error.message || "AI editing failed.";
            } finally {
                aiButton.disabled = !!pendingAiDraft;
                aiButton.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/></svg> Apply Changes';
            }
        });

        saveButton.addEventListener("click", async function () {
            if (pendingAiDraft) {
                status.textContent = "Accept or discard the AI draft before saving.";
                return;
            }

            const files = readDraft();

            if (!files.html.trim()) {
                status.textContent = "HTML cannot be empty.";
                return;
            }

            const extraProblem = validateExtrasBeforeSave();
            if (extraProblem) {
                status.textContent = "Cannot save: " + extraProblem;
                return;
            }

            isSaving = true;
            saveButton.disabled = true;
            saveButton.textContent = "Saving...";
            status.textContent = "Updating your existing website...";

            try {
                const token = await getWebsiteBuilderToken();
                const response = await fetch(
                    getWebsiteBuilderApiBase() + "/api/websites/" + encodeURIComponent(projectId),
                    {
                        method: "PUT",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": "Bearer " + token
                        },
                        body: JSON.stringify({
                            title: currentTitle,
                            files: files,
                            fileTree: Object.assign({
                                "index.html": files.html,
                                "style.css": files.css,
                                "script.js": files.js
                            }, extraFiles)
                        })
                    }
                );

                const data = await response.json().catch(() => ({}));

                if (!response.ok || !data.success) {
                    throw new Error(data.message || "Could not save website.");
                }

                currentFiles = files;
                savedFiles = { html: files.html, css: files.css, js: files.js };
                addVersion(savedFiles);
                persistExtras();
                status.textContent = "Website updated successfully. Existing project saved." +
                    (Object.keys(extraFiles).length && window.WB_EXTRA_FILES_BACKEND !== true
                        ? " Extra files (" + Object.keys(extraFiles).length + ") are kept in this browser."
                        : "");
            } catch (error) {
                status.textContent = error.message || "Website save failed.";
            } finally {
                isSaving = false;
                saveButton.disabled = !!pendingAiDraft;
                saveButton.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12l5 5L20 6"/></svg> Apply &amp; Save';
            }
        });
    }
    async function loadMyWebsites() {
        if (!workspace) return;

        const section = workspace.querySelector("[data-wb-projects]");
        const list = workspace.querySelector("[data-wb-project-list]");
        const status = workspace.querySelector("[data-wb-project-message]");

        section.hidden = false;
        list.replaceChildren();
        status.textContent = "Loading your saved websites...";

        try {
            const token = await getWebsiteBuilderToken();
            const response = await fetch(getWebsiteBuilderApiBase() + "/api/websites?refresh=" + Date.now(), {
    cache: "no-store",
                headers: { "Authorization": "Bearer " + token }
            });

            const data = await response.json().catch(() => ({}));

            if (!response.ok || !data.success) {
                throw new Error(data.message || "Could not load saved websites.");
            }

            const projects = Array.isArray(data.projects) ? data.projects : [];

            if (projects.length === 0) {
                status.textContent = "You have not saved any websites yet.";
                return;
            }

            status.textContent = projects.length + " saved website(s).";

            projects.forEach(function (project) {
                const card = document.createElement("div");
                card.style.cssText =
                    "padding:14px;border:1px solid var(--ac-line,#e6e8f0);border-radius:11px;background:var(--ac-soft,#f6f7fb);";

                const title = document.createElement("div");
                title.style.cssText = "font-weight:650;color:var(--ac-ink,#1f2430);font-size:15px;";
                title.textContent = project.title || "Untitled Website";

                const id = document.createElement("div");
                id.style.cssText = "margin-top:6px;color:var(--ac-muted-strong,#6b7390);font-size:12px;overflow-wrap:anywhere;";
                id.textContent = "Project ID: " + (project.projectId || "");

                card.append(title, id);

                const previewButton = document.createElement("button");
                previewButton.type = "button";
                previewButton.textContent = "Open Preview";
                previewButton.style.cssText =
                    "margin-top:12px;padding:10px 16px;border:0;border-radius:9px;background:var(--ac-primary,#5b5cf0);color:#fff;font-weight:600;cursor:pointer;";

                previewButton.addEventListener("click", async function () {
                    previewButton.disabled = true;
                    previewButton.textContent = "Opening...";

                    try {
                        const token = await getWebsiteBuilderToken();
                        const response = await fetch(
                            getWebsiteBuilderApiBase() + "/api/websites/" +
                                encodeURIComponent(project.projectId),
                            { headers: { "Authorization": "Bearer " + token } }
                        );

                        const projectData = await response.json().catch(() => ({}));

                        if (!response.ok || !projectData.success || !projectData.project || !projectData.project.files) {
                            throw new Error(projectData.message || "Could not open this website.");
                        }

                        await openWebsitePreview(projectData.project.title, projectData.project.files, projectData.project.projectId, projectData.project.websiteUrl);
                    } catch (error) {
                        status.textContent = error.message || "Preview could not be opened.";
                    } finally {
                        previewButton.disabled = false;
                        previewButton.textContent = "Open Preview";
                    }
                });

                card.appendChild(previewButton);

                const editButton = document.createElement("button");
                editButton.type = "button";
                editButton.textContent = "Edit Website";
                editButton.style.cssText =
                    "margin:12px 0 0 8px;padding:10px 16px;border:0;border-radius:9px;background:var(--ac-success,#16834b);color:#fff;font-weight:600;cursor:pointer;";

                editButton.addEventListener("click", function () {
                    openWebsiteEditor(project.projectId);
                });

                card.appendChild(editButton);

                const zipButton = document.createElement("button");
                zipButton.type = "button";
                zipButton.textContent = "Download ZIP";
                zipButton.style.cssText =
                    "margin:12px 0 0 8px;padding:10px 16px;border:0;border-radius:9px;background:var(--ac-ink,#1f2430);color:#fff;font-weight:600;cursor:pointer;";

                zipButton.addEventListener("click", async function () {
                    zipButton.disabled = true;
                    zipButton.textContent = "Preparing ZIP...";
                    try {
                        await window.AIWebsitePlanning.downloadProjectZip(
                            project.projectId,
                            project.title || "website"
                        );
                        status.textContent = "ZIP download started.";
                    } catch (error) {
                        status.textContent = error.message || "ZIP download failed.";
                    } finally {
                        zipButton.disabled = false;
                        zipButton.textContent = "Download ZIP";
                    }
                });

                card.appendChild(zipButton);
                list.appendChild(card);
            });
        } catch (error) {
            console.error("My Websites error:", error);
            status.textContent = error.message || "Unable to load your websites.";
        }
    }
    function closeWebsiteBuilder() {
        if (!workspace) return;

        workspace.remove();
        workspace = null;

        const styles = document.getElementById("websiteBuilderClientStyles");
        if (styles) styles.remove();

        document.removeEventListener("keydown", handleEscape);
    }

    function handleEscape(event) {
        if (event.key === "Escape") closeWebsiteBuilder();
    }

    document.addEventListener("ai:open-website-builder", openWebsiteBuilder);

    // A website was saved from Universal Chat (or elsewhere): refresh the list if the builder is open.
    document.addEventListener("ai:website-saved", function () {
        if (workspace) loadMyWebsites();
    });

    document.addEventListener("ai:open-website-preview", async function (event) {
        const projectId = event.detail && event.detail.projectId;
        if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) return;

        try {
            const token = await getWebsiteBuilderToken();
            const response = await fetch(
                getWebsiteBuilderApiBase() + "/api/websites/" + encodeURIComponent(projectId),
                { headers: { "Authorization": "Bearer " + token } }
            );
            const data = await response.json().catch(() => ({}));

            if (!response.ok || !data.success || !data.project || !data.project.files) {
                throw new Error(data.message || "Could not load website preview.");
            }

            if (!workspace) openWebsiteBuilder();
            await openWebsitePreview(data.project.title, data.project.files, data.project.projectId, data.project.websiteUrl);
        } catch (error) {
            alert(error.message || "Website preview could not be opened.");
        }
    });
})();