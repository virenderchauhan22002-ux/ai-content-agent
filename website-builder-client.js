(function () {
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
                background: #f7f9fc;
                color: #172033;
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
                border: 1px solid #d8deea;
                background: #fff;
                color: #26344d;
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
                color: #69758a;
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
                border: 1px solid #d8deea;
                border-radius: 14px;
                padding: 16px;
                font: inherit;
                font-size: 15px;
                line-height: 1.6;
                color: #172033;
                background: #fff;
                outline: none;
            }
            .wb-prompt:focus {
                border-color: #6479df;
                box-shadow: 0 0 0 3px rgba(100,121,223,.12);
            }
            .wb-hint {
                color: #7b8799;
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
                background: #5268d8;
                color: #fff;
                font-size: 15px;
                font-weight: 650;
                cursor: pointer;
            }
            .wb-generate:hover {
                background: #4056c5;
            }
            .wb-generate:disabled {
                opacity: .6;
                cursor: not-allowed;
            }
            .wb-message {
                min-height: 22px;
                margin-top: 13px;
                font-size: 14px;
                color: #b54747;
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
                    ÃƒÂ¢Ã¢â‚¬Â Ã‚Â Back to Chat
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
                        style="padding:11px 17px;border:1px solid #d8deea;border-radius:10px;background:#fff;color:#26344d;font-weight:600;cursor:pointer;">
                        My Websites
                    </button>
                </div>

                <section data-wb-projects hidden
                    style="max-width:700px;margin:0 auto 25px;padding:18px;background:#fff;border:1px solid #e1e6ef;border-radius:14px;text-align:left;">
                    <h2 style="margin:0 0 14px;font-size:19px;">My Saved Websites</h2>                    <div data-wb-project-list style="display:grid;gap:12px;"></div>
                    <div data-wb-project-message style="margin-top:12px;font-size:14px;color:#69758a;" role="status"></div>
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
                ? "background:#eaf0ff;color:#253b75;margin-left:30px;"
                : "background:#f2f5f9;color:#26344d;margin-right:30px;");
        bubble.textContent = text;
        messages.appendChild(bubble);
        messages.scrollTop = messages.scrollHeight;
    }

    function renderWebsitePlanSummary(plan, readyForApproval, status) {
        const panel = workspace?.querySelector("[data-wb-plan-messages]");
        if (!panel) return;

        const card = document.createElement("div");
        card.style.cssText = "padding:13px;border:1px solid #dce3ef;border-radius:11px;background:#fbfcff;color:#172033;font-size:13px;";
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
        note.style.cssText = "margin:10px 0 0;color:#64748b;font-size:12px;";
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
            approve.style.cssText = "margin-top:11px;padding:10px 14px;border:0;border-radius:8px;background:#16834b;color:#fff;font-weight:600;cursor:pointer;";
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
            generate.style.cssText = "margin-top:11px;padding:10px 14px;border:0;border-radius:8px;background:#5268d8;color:#fff;font-weight:600;cursor:pointer;";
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
                        await openWebsitePreview(result.project.title, result.project.files, result.project.projectId);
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

    async function openWebsitePreview(title, files, projectId) {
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
            "height:58px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:0 18px;background:#172033;color:#fff;";

        const heading = document.createElement("strong");
        heading.textContent = title || "Website Preview";

        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.textContent = "Close Preview";
        closeButton.style.cssText =
            "padding:9px 14px;border:0;border-radius:8px;background:#fff;color:#172033;font-weight:600;cursor:pointer;";

        closeButton.addEventListener("click", function () {
            loadedAssets.revoke();
            overlay.remove();
        });

        topbar.append(heading, closeButton);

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
        editor.style.cssText = "position:fixed;inset:0;z-index:100000;background:#f1f4f9;display:flex;flex-direction:column;overflow:hidden;";

        editor.innerHTML = `
            <header style="height:58px;flex-shrink:0;background:#172033;color:white;padding:0 18px;display:flex;align-items:center;justify-content:space-between;">
                <strong style="font-size:17px;">Website Builder Studio</strong>
                <button type="button" data-editor-close style="padding:9px 15px;border:0;border-radius:8px;cursor:pointer;font-weight:600;">Close Editor</button>
            </header>

            <div style="flex:1;min-height:0;display:grid;grid-template-columns:minmax(340px,44%) minmax(0,56%);">
                <div style="min-height:0;overflow:auto;padding:15px;background:#f1f4f9;">
                    <div data-storage-usage style="background:white;border:1px solid #e0e5ed;border-radius:10px;padding:12px 14px;margin-bottom:12px;">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                            <strong style="font-size:13px;color:#172033;">Website Storage</strong>
                            <span data-storage-label style="font-size:12px;color:#526078;">Loading usage...</span>
                        </div>
                        <div style="height:7px;background:#e9edf4;border-radius:10px;overflow:hidden;margin-top:9px;">
                            <div data-storage-bar style="height:100%;width:0%;background:#5268d8;border-radius:10px;transition:width .2s;"></div>
                        </div>
                        <div data-storage-detail style="font-size:11px;color:#69758a;margin-top:7px;">Checking storage...</div>
                        <div data-storage-warning hidden style="font-size:12px;color:#b45309;background:#fff7e6;padding:8px;border-radius:7px;margin-top:8px;">Storage usage is above 80%. Consider managing your saved website assets.</div>
                    </div>

                    <div style="background:white;border:1px solid #e0e5ed;border-radius:12px;padding:14px;margin-bottom:12px;">
                        <h3 style="margin:0 0 10px;font-size:16px;">AI Edit</h3>
                        <div style="border:1px solid #ccd3e0;border-radius:10px;padding:8px;background:white;">
                        <textarea data-ai-prompt placeholder="Example: Header red karo, button rounded karo..." style="width:100%;height:75px;box-sizing:border-box;padding:11px;border:0;outline:none;resize:vertical;"></textarea>
                        <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;padding-top:5px;">
                            <input type="file" data-ai-attachments multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.txt,.md,.html,.htm,.css,.js,.json,.xml,.csv,.ts,.tsx,.jsx,.py,.java,.cs,.go,.rs,.php,.sql,.yaml,.yml,.toml,.sh,.ps1" hidden>
                            <button type="button" data-ai-attach title="Attach images or videos" style="padding:9px 12px;background:#f1f4fa;border:1px solid #d5dce8;border-radius:8px;cursor:pointer;">＋</button>
                            <button type="button" data-ai-clear-attachments hidden title="Remove attachments" style="width:27px;height:27px;padding:0;background:#fff1f1;color:#d93025;border:1px solid #f0caca;border-radius:50%;font-size:18px;line-height:1;cursor:pointer;">×</button>
                            <span data-ai-attachment-status style="font-size:12px;color:#69758a;">Attach images/videos (max 10 files, 25 MB each)</span>
                            <button type="button" data-ai-edit style="margin-left:auto;padding:11px 15px;background:#5268d8;color:white;border:0;border-radius:8px;font-weight:600;cursor:pointer;">Generate AI Changes</button>
                        </div>
                        <div data-ai-attachment-list style="display:flex;gap:8px;flex-wrap:wrap;margin-top:9px;"></div>
                        <div data-ai-result hidden style="margin-top:12px;padding:12px;background:#f5f7ff;border:1px solid #d6dcf5;border-radius:8px;font-size:13px;color:#172033;"></div>
                        <div data-ai-actions hidden style="display:flex;gap:8px;margin-top:10px;">
                            <button type="button" data-ai-accept style="padding:10px 14px;background:#16834b;color:white;border:0;border-radius:8px;font-weight:600;cursor:pointer;">Accept Changes</button>
                            <button type="button" data-ai-discard style="padding:10px 14px;background:#e8ecf4;color:#172033;border:0;border-radius:8px;font-weight:600;cursor:pointer;">Discard Changes</button>
                        </div>
                    </div>

                    <div style="background:white;border:1px solid #e0e5ed;border-radius:12px;padding:14px;">
                        <h3 style="margin:0 0 12px;font-size:16px;">Manual Code Editor</h3>
                        <div style="display:flex;gap:7px;margin-bottom:10px;">
                            <button type="button" data-tab="html" style="padding:8px 13px;border:0;border-radius:7px;background:#5268d8;color:white;cursor:pointer;">HTML</button>
                            <button type="button" data-tab="css" style="padding:8px 13px;border:0;border-radius:7px;background:#e8ecf4;color:#172033;cursor:pointer;">CSS</button>
                            <button type="button" data-tab="js" style="padding:8px 13px;border:0;border-radius:7px;background:#e8ecf4;color:#172033;cursor:pointer;">JS</button>
                        </div>
                        <textarea data-html-code spellcheck="false" style="width:100%;height:340px;box-sizing:border-box;padding:12px;border:1px solid #ccd3e0;border-radius:8px;font:13px/1.5 monospace;resize:vertical;"></textarea>
                        <textarea data-css-code spellcheck="false" hidden style="width:100%;height:340px;box-sizing:border-box;padding:12px;border:1px solid #ccd3e0;border-radius:8px;font:13px/1.5 monospace;resize:vertical;"></textarea>
                        <textarea data-js-code spellcheck="false" hidden style="width:100%;height:340px;box-sizing:border-box;padding:12px;border:1px solid #ccd3e0;border-radius:8px;font:13px/1.5 monospace;resize:vertical;"></textarea>
                    </div>

                    <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px;">
                        <button type="button" data-apply-save style="padding:12px 17px;background:#16834b;color:white;border:0;border-radius:8px;font-weight:600;cursor:pointer;">Apply & Save</button><button type="button" data-version-history style="padding:12px 17px;margin-left:8px;border:1px solid #888;border-radius:8px;cursor:pointer;">Version History</button>
<div data-version-list hidden style="margin-top:12px;padding:12px;border:1px solid #888;border-radius:8px;"></div>
                    </div>
                    <div data-editor-status role="status" style="padding:12px 2px;color:#526078;font-size:13px;">Loading website...</div>
                </div>

                <div style="min-width:0;min-height:0;background:#fff;display:flex;flex-direction:column;border-left:1px solid #dce2eb;">
                    <div style="height:48px;flex-shrink:0;background:white;border-bottom:1px solid #e1e6ef;display:flex;align-items:center;justify-content:space-between;padding:0 14px;">
                        <strong style="font-size:14px;color:#172033;">Live Website Preview</strong>
                        <span style="font-size:12px;color:#16834b;">Ã¢â€”Â Live</span>
                    </div>
                    <iframe data-live-frame title="Live website preview" sandbox="allow-scripts" style="width:100%;height:100%;flex:1;border:0;background:white;"></iframe>
                </div>
            </div>
        `;

        workspace.appendChild(editor);

        const status = editor.querySelector("[data-editor-status]");
        const aiButton = editor.querySelector("[data-ai-edit]");
        const aiResultBox = editor.querySelector("[data-ai-result]");
        const aiActions = editor.querySelector("[data-ai-actions]");
        const acceptAiButton = editor.querySelector("[data-ai-accept]");
        const discardAiButton = editor.querySelector("[data-ai-discard]");
        const saveButton = editor.querySelector("[data-apply-save]");
        const htmlInput = editor.querySelector("[data-html-code]");
        const cssInput = editor.querySelector("[data-css-code]");
        const jsInput = editor.querySelector("[data-js-code]");
        const promptInput = editor.querySelector("[data-ai-prompt]");
        const liveFrame = editor.querySelector("[data-live-frame]");

        async function refreshStorageUsage() {
            const panel = editor.querySelector("[data-storage-usage]");
            if (!panel) return;

            const label = panel.querySelector("[data-storage-label]");
            const bar = panel.querySelector("[data-storage-bar]");
            const detail = panel.querySelector("[data-storage-detail]");
            const warning = panel.querySelector("[data-storage-warning]");

            try {
                const token = await getWebsiteBuilderToken();
                const response = await fetch(
                    getWebsiteBuilderApiBase() + "/api/websites/storage/usage",
                    {
                        headers: { "Authorization": "Bearer " + token },
                        cache: "no-store"
                    }
                );

                const data = await response.json().catch(() => ({}));
                if (!response.ok || !data.success) {
                    throw new Error(data.message || "Storage usage unavailable.");
                }

                const usage = data.usage || data.storageUsage || data;
                const used = Math.max(0, Number(usage.usedBytes) || 0);
                const quota = Math.max(0, Number(usage.quotaBytes) || 0);
                const available = Math.max(0, Number(
                    usage.availableBytes !== undefined
                        ? usage.availableBytes
                        : quota - used - (Number(usage.reservedBytes) || 0)
                ));
                const percent = Math.min(100, Math.max(0, Number(
                    usage.percentUsed !== undefined
                        ? usage.percentUsed
                        : (quota > 0 ? (used / quota) * 100 : 0)
                )));

                function formatBytes(bytes) {
                    if (bytes >= 1024 * 1024 * 1024) {
                        return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
                    }
                    if (bytes >= 1024 * 1024) {
                        return (bytes / (1024 * 1024)).toFixed(1) + " MB";
                    }
                    return (bytes / 1024).toFixed(0) + " KB";
                }

                label.textContent = percent.toFixed(1) + "% used";
                bar.style.width = percent + "%";
                bar.style.background = percent >= 80 ? "#d97706" : "#5268d8";
                detail.textContent = formatBytes(used) + " used of " +
                    formatBytes(quota) + " | " + formatBytes(available) + " available";

                warning.hidden = !(usage.warning === true || percent >= 80);
            } catch (error) {
                label.textContent = "Unavailable";
                detail.textContent = error.message || "Could not load storage usage.";
                bar.style.width = "0%";
                warning.hidden = true;
            }
        }

        refreshStorageUsage();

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
        const aiAttachmentList = editor.querySelector("[data-ai-attachment-list]");
        let aiAttachmentIds = [];
        let aiAttachmentFiles = [];
        let aiAttachmentItems = [];

        function showAiCreateFileDialog(onSave) {
            const overlay = document.createElement("div"); overlay.style.cssText = "position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.48);";
            const dialog = document.createElement("div"); dialog.setAttribute("role", "dialog"); dialog.setAttribute("aria-modal", "true"); dialog.style.cssText = "width:min(620px,100%);max-height:90vh;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.22);";
            const heading = document.createElement("h3"); heading.textContent = "Create File"; heading.style.cssText = "margin:0 0 14px;font-size:18px;color:#172033;";
            const filename = document.createElement("input"); filename.type = "text"; filename.value = "notes.txt"; filename.setAttribute("aria-label", "File name and extension"); filename.style.cssText = "width:100%;padding:11px;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:10px;box-sizing:border-box;";
            const content = document.createElement("textarea"); content.placeholder = "Write or paste your file content here…"; content.style.cssText = "width:100%;height:260px;resize:vertical;padding:11px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box;font:13px/1.5 ui-monospace,monospace;";
            const note = document.createElement("div"); note.textContent = "Supported text/code files · Maximum 200 KB per file"; note.style.cssText = "font-size:12px;color:#64748b;margin:8px 0 14px;";
            const actions = document.createElement("div"); actions.style.cssText = "display:flex;justify-content:flex-end;gap:8px;";
            const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.style.cssText = "padding:10px 14px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;cursor:pointer;";
            const save = document.createElement("button"); save.type = "button"; save.textContent = "Save & Attach"; save.style.cssText = "padding:10px 14px;border:0;border-radius:8px;background:#3157c8;color:#fff;font-weight:600;cursor:pointer;";
            const close = () => overlay.remove(); cancel.addEventListener("click", close); overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
            save.addEventListener("click", () => { const name = filename.value.trim(); if (!/^[^\\/:*?"<>|]+\.(txt|md|html|htm|css|js|json|xml|csv|ts|tsx|jsx|py|java|cs|go|rs|php|sql|yaml|yml|toml|sh|ps1)$/i.test(name)) { alert("Enter a valid filename with a supported extension."); return; } const file = new File([content.value], name, { type: "text/plain;charset=utf-8" }); if (file.size > 200 * 1024) { alert("File must be 200 KB or smaller."); return; } onSave(file); close(); });
            actions.append(cancel, save); dialog.append(heading, filename, content, note, actions); overlay.appendChild(dialog); document.body.appendChild(overlay); filename.focus();
        }

        function renderAiAttachmentItems() {
            aiAttachmentList.innerHTML = "";

            aiAttachmentItems.forEach((attachment, index) => {
                const card = document.createElement("div");
                card.style.cssText = "position:relative;display:flex;align-items:center;gap:7px;width:190px;min-width:0;padding:6px 27px 6px 6px;border:1px solid #dce2ec;border-radius:9px;background:#f8faff;box-sizing:border-box;";

                if (attachment.previewUrl && attachment.type.startsWith("image/")) {
                    const image = document.createElement("img");
                    image.src = attachment.previewUrl;
                    image.alt = attachment.name;
                    image.style.cssText = "width:48px;height:42px;object-fit:cover;border-radius:6px;flex-shrink:0;";
                    card.appendChild(image);
                } else {
                    const videoIcon = document.createElement("div");
                    videoIcon.textContent = "▶";
                    videoIcon.style.cssText = "width:48px;height:42px;display:flex;align-items:center;justify-content:center;background:#e8edf8;border-radius:6px;color:#5268d8;font-size:18px;flex-shrink:0;";
                    card.appendChild(videoIcon);
                }

                const name = document.createElement("span");
                name.textContent = attachment.name;
                name.title = attachment.name;
                name.style.cssText = "min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:#344054;";
                card.appendChild(name);

                const remove = document.createElement("button");
                remove.type = "button";
                remove.textContent = "×";
                remove.title = "Remove this attachment";
                remove.style.cssText = "position:absolute;top:3px;right:3px;width:21px;height:21px;padding:0;border:0;border-radius:50%;background:#fee4e2;color:#b42318;font-size:17px;line-height:20px;cursor:pointer;";
                remove.addEventListener("click", function () {
                    const removed = aiAttachmentItems.splice(index, 1)[0];
                    if (removed && removed.previewUrl) URL.revokeObjectURL(removed.previewUrl);

                    aiAttachmentIds = aiAttachmentItems.map(item => item.id);
                    aiAttachmentFiles = aiAttachmentItems.map(item => item.name);
                    renderAiAttachmentItems();
                });
                card.appendChild(remove);
                aiAttachmentList.appendChild(card);
            });

            aiAttachmentStatus.textContent = aiAttachmentItems.length
                ? aiAttachmentItems.length + " file(s) attached"
                : "Attach images/videos (max 10 files, 25 MB each)";

            aiClearAttachmentsButton.hidden = aiAttachmentItems.length === 0;
        }

        const aiAttachMenu = document.createElement("div");
        aiAttachMenu.style.cssText = "display:none;position:absolute;left:0;top:42px;z-index:1000;min-width:155px;padding:6px;background:#fff;border:1px solid #e2e8f0;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.14);";
        aiAttachButton.parentElement.style.position = "relative";
        [["upload", "Upload File"], ["create", "Create File"]].forEach(([action, label]) => {
            const option = document.createElement("button"); option.type = "button"; option.textContent = label;
            option.style.cssText = "display:block;width:100%;padding:10px 12px;text-align:left;border:0;border-radius:7px;background:#fff;color:#263247;font-size:13px;cursor:pointer;";
            option.addEventListener("mouseenter", () => option.style.background = "#f1f5f9"); option.addEventListener("mouseleave", () => option.style.background = "#fff");
            option.addEventListener("click", () => {
                aiAttachMenu.style.display = "none";
                if (action === "upload") { aiAttachmentInput.click(); return; }
                showAiCreateFileDialog(file => {
                    if (aiAttachmentItems.length >= 10) { aiAttachmentStatus.textContent = "Maximum 10 attachments are allowed."; return; }
                    const existingCodeBytes = aiAttachmentItems.filter(item => /\.(txt|md|html|htm|css|js|json|xml|csv|ts|tsx|jsx|py|java|cs|go|rs|php|sql|yaml|yml|toml|sh|ps1)$/i.test(item.name)).reduce((sum, item) => sum + (Number(item.size) || 0), 0);
                    if (existingCodeBytes + file.size > 500 * 1024) { aiAttachmentStatus.textContent = "Combined code/text attachments must not exceed 500 KB."; return; }
                    try { const transfer = new DataTransfer(); Array.from(aiAttachmentInput.files || []).forEach(existing => transfer.items.add(existing)); transfer.items.add(file); aiAttachmentInput.files = transfer.files; aiAttachmentInput.dispatchEvent(new Event("change", { bubbles: true })); }
                    catch { aiAttachmentStatus.textContent = "This browser cannot attach a newly created file. Please use Upload File."; }
                });
            });
            aiAttachMenu.appendChild(option);
        });
        aiAttachButton.parentElement.appendChild(aiAttachMenu);
        aiAttachButton.addEventListener("click", event => { event.stopPropagation(); aiAttachMenu.style.display = aiAttachMenu.style.display === "block" ? "none" : "block"; });
        document.addEventListener("click", event => { if (!aiAttachMenu.contains(event.target) && event.target !== aiAttachButton) aiAttachMenu.style.display = "none"; });

        aiClearAttachmentsButton.addEventListener("click", function () {
            aiAttachmentItems.forEach(item => {
                if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
            });

            aiAttachmentItems = [];
            aiAttachmentIds = [];
            aiAttachmentFiles = [];
            aiAttachmentInput.value = "";
            renderAiAttachmentItems();
        });

        aiAttachmentInput.addEventListener("change", async function () {
            const files = Array.from(aiAttachmentInput.files || []);
            if (!files.length) return;

            const allowed = [
                "image/jpeg", "image/png", "image/webp", "image/gif",
                "video/mp4", "video/webm", "video/quicktime"
            ];

            const isCodeFile = file =>
                /\.(txt|md|html|htm|css|js|json|xml|csv|ts|tsx|jsx|py|java|cs|go|rs|php|sql|yaml|yml|toml|sh|ps1)$/i.test(file.name);

            if (aiAttachmentFiles.length + files.length > 10) {
                status.textContent = "Maximum 10 attachments are allowed.";
                aiAttachmentInput.value = "";
                return;
            }

            for (const file of files) {
                const isCode = isCodeFile(file);
                const isVisual = allowed.includes(file.type);

                if ((!isCode && !isVisual) ||
                    (isCode && file.size > 200 * 1024) ||
                    (isVisual && file.size > 25 * 1024 * 1024)) {
                    status.textContent = "Use supported images/videos up to 25 MB or code/text files up to 200 KB.";
                    aiAttachmentInput.value = "";
                    return;
                }
            }

            const existingCodeBytes = aiAttachmentItems
                .filter(item => isCodeFile({ name: item.name }))
                .reduce((total, item) => total + (Number(item.size) || 0), 0);

            const incomingCodeBytes = files
                .filter(isCodeFile)
                .reduce((total, file) => total + file.size, 0);

            if (existingCodeBytes + incomingCodeBytes > 500 * 1024) {
                status.textContent = "Combined code/text attachments must not exceed 500 KB.";
                aiAttachmentInput.value = "";
                return;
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

                data.files.forEach((item, index) => {
                    const file = files[index];
                    aiAttachmentItems.push({
                        id: item.attachmentId,
                        name: item.name || item.originalName || file.name || "Attachment",
                        type: file.type || "",
                        size: file.size,
                        previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : ""
                    });
                });

                aiAttachmentIds = aiAttachmentItems.map(item => item.id);
                aiAttachmentFiles = aiAttachmentItems.map(item => item.name);
                renderAiAttachmentItems();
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
        let pendingAiDraft = null;
        let liveTimer = null;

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

        function updateLivePreview(filesOverride) {
            const files = filesOverride || readDraft();

            if (!files.html.trim()) {
                status.textContent = "HTML cannot be empty.";
                return;
            }

            let html = rewriteWebsiteAssetReferences(files.html, editorAssetState.urls);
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

                htmlInput.hidden = selected !== "html";
                cssInput.hidden = selected !== "css";
                jsInput.hidden = selected !== "js";

                editor.querySelectorAll("[data-tab]").forEach(function (tab) {
                    const active = tab === button;
                    tab.style.background = active ? "#5268d8" : "#e8ecf4";
                    tab.style.color = active ? "#fff" : "#172033";
                });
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
            aiActions.hidden = true;
            pendingAiDraft = null;
            saveButton.disabled = false;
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
            aiResultBox.hidden = true;
            aiResultBox.textContent = "";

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
                        ? "padding:4px 9px;border-radius:999px;background:#16834b;color:white;font-weight:600;"
                        : "padding:4px 9px;border-radius:999px;background:#e8ecf4;color:#69758a;";
                    chips.appendChild(chip);
                });

                aiResultBox.appendChild(filesTitle);
                aiResultBox.appendChild(chips);
            }

            aiResultBox.hidden = false;
        }

        aiButton.addEventListener("click", async function () {
            const prompt = promptInput.value.trim();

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
                        body: JSON.stringify({ prompt: prompt, attachmentIds: aiAttachmentIds.slice() })
                    }
                );

                const data = await response.json().catch(() => ({}));

                if (!response.ok || !data.success || !data.project || !data.project.files) {
                    throw new Error(data.message || "AI editing failed.");
                }

                pendingAiDraft = {
                    title: data.project.title || currentTitle,
                    files: {
                        html: data.project.files.html || "",
                        css: data.project.files.css || "",
                        js: data.project.files.js || ""
                    }
                };

                updateLivePreview(pendingAiDraft.files);
                renderAiResult(data);
                aiActions.hidden = false;
                saveButton.disabled = true;
                status.textContent = "AI draft ready. Review the preview, then Accept or Discard changes.";
            } catch (error) {
                status.textContent = error.message || "AI editing failed.";
            } finally {
                aiButton.disabled = false;
                aiButton.textContent = "Generate AI Changes";
            }
        });

        acceptAiButton.addEventListener("click", function () {
            if (!pendingAiDraft) return;

            currentTitle = pendingAiDraft.title;
            currentFiles = pendingAiDraft.files;

            htmlInput.value = currentFiles.html;
            cssInput.value = currentFiles.css;
            jsInput.value = currentFiles.js;

            pendingAiDraft = null;
            aiActions.hidden = true;
            saveButton.disabled = false;
            updateLivePreview();

            status.textContent = "AI changes accepted. Click Apply & Save to save your website.";
        });

        discardAiButton.addEventListener("click", function () {
            if (!pendingAiDraft) return;

            pendingAiDraft = null;
            aiActions.hidden = true;
            saveButton.disabled = false;
            updateLivePreview();

            status.textContent = "AI changes discarded. Your previous editor code is unchanged.";
        });

        const versionButton = editor.querySelector("[data-version-history]");
        const versionList = editor.querySelector("[data-version-list]");

        versionButton.addEventListener("click", async function () {
            versionButton.disabled = true;
            versionList.hidden = false;
            versionList.textContent = "Loading saved versions...";

            try {
                const token = await getWebsiteBuilderToken();
                const response = await fetch(
                    getWebsiteBuilderApiBase() + "/api/websites/" +
                    encodeURIComponent(projectId) + "/versions",
                    { headers: { "Authorization": "Bearer " + token } }
                );

                const data = await response.json();
                if (!response.ok || !data.success) {
                    throw new Error(data.message || "Could not load versions.");
                }

                versionList.replaceChildren();

                if (!data.versions.length) {
                    versionList.textContent = "No previous saved versions yet.";
                    return;
                }

                data.versions.forEach(function (version) {
                    const row = document.createElement("div");
                    row.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:10px;margin:8px 0;flex-wrap:wrap;";

                    const label = document.createElement("span");
                    const seconds = version.createdAt?._seconds;
                    label.textContent = seconds
                        ? new Date(seconds * 1000).toLocaleString()
                        : "Saved version";

                    const restore = document.createElement("button");
                    restore.type = "button";
                    restore.textContent = "Restore";
                    restore.addEventListener("click", async function () {
                        if (!window.confirm("Restore this version? Your current version will also be preserved.")) return;

                        restore.disabled = true;
                        try {
                            const restoreToken = await getWebsiteBuilderToken();
                            const result = await fetch(
                                getWebsiteBuilderApiBase() + "/api/websites/" +
                                encodeURIComponent(projectId) + "/restore",
                                {
                                    method: "POST",
                                    headers: {
                                        "Content-Type": "application/json",
                                        "Authorization": "Bearer " + restoreToken
                                    },
                                    body: JSON.stringify({ versionId: version.versionId })
                                }
                            );

                            const restored = await result.json();
                            if (!result.ok || !restored.success) {
                                throw new Error(restored.message || "Restore failed.");
                            }

                            currentFiles = restored.project.files;
                            htmlInput.value = currentFiles.html || "";
                            cssInput.value = currentFiles.css || "";
                            jsInput.value = currentFiles.js || "";
                            updateLivePreview();
                            status.textContent = "Previous website version restored successfully.";
                            versionButton.click();
                        } catch (error) {
                            status.textContent = error.message;
                            restore.disabled = false;
                        }
                    });

                    row.append(label, restore);
                    versionList.appendChild(row);
                });
            } catch (error) {
                versionList.textContent = error.message;
            } finally {
                versionButton.disabled = false;
            }
        });
        saveButton.addEventListener("click", async function () {
            const files = readDraft();

            if (!files.html.trim()) {
                status.textContent = "HTML cannot be empty.";
                return;
            }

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
                            files: files
                        })
                    }
                );

                const data = await response.json().catch(() => ({}));

                if (!response.ok || !data.success) {
                    throw new Error(data.message || "Could not save website.");
                }

                currentFiles = files;
                status.textContent = "Website updated successfully. Existing project saved.";
            } catch (error) {
                status.textContent = error.message || "Website save failed.";
            } finally {
                saveButton.disabled = false;
                saveButton.textContent = "Apply & Save";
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
                    "padding:14px;border:1px solid #e1e6ef;border-radius:11px;background:#f9faff;";

                const title = document.createElement("div");
                title.style.cssText = "font-weight:650;color:#172033;font-size:15px;";
                title.textContent = project.title || "Untitled Website";

                const id = document.createElement("div");
                id.style.cssText = "margin-top:6px;color:#7b8799;font-size:12px;overflow-wrap:anywhere;";
                id.textContent = "Project ID: " + (project.projectId || "");

                card.append(title, id);

                const previewButton = document.createElement("button");
                previewButton.type = "button";
                previewButton.textContent = "Open Preview";
                previewButton.style.cssText =
                    "margin-top:12px;padding:10px 16px;border:0;border-radius:9px;background:#5268d8;color:#fff;font-weight:600;cursor:pointer;";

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

                        await openWebsitePreview(projectData.project.title, projectData.project.files, projectData.project.projectId);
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
                    "margin:12px 0 0 8px;padding:10px 16px;border:0;border-radius:9px;background:#16834b;color:#fff;font-weight:600;cursor:pointer;";

                editButton.addEventListener("click", function () {
                    openWebsiteEditor(project.projectId);
                });

                card.appendChild(editButton);

                const zipButton = document.createElement("button");
                zipButton.type = "button";
                zipButton.textContent = "Download ZIP";
                zipButton.style.cssText =
                    "margin:12px 0 0 8px;padding:10px 16px;border:0;border-radius:9px;background:#27364f;color:#fff;font-weight:600;cursor:pointer;";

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
            await openWebsitePreview(data.project.title, data.project.files, data.project.projectId);
        } catch (error) {
            alert(error.message || "Website preview could not be opened.");
        }
    });
})();






