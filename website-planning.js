(function () {
    "use strict";

    const PLAN_STORAGE_KEY = "aiContentAgent.activeWebsitePlanId";
    const FIREBASE_CONFIG = {
        apiKey: "AIzaSyAF9-LEij0O7caT5I74f2UtfGDdc78JGqQ",
        authDomain: "ai-content-agent-a9820.firebaseapp.com",
        projectId: "ai-content-agent-a9820",
        storageBucket: "ai-content-agent-a9820.firebasestorage.app",
        messagingSenderId: "833284009437",
        appId: "1:833284009437:web:91859542fb1f87ccdb9a34"
    };

    function getApiBase() {
        const host = window.location.hostname;
        if (host === "localhost" || host === "127.0.0.1") {
            return "http://localhost:3001";
        }
        return window.AI_CONTENT_AGENT_API_BASE_URL ||
            "https://ai-content-agent-3hb3.onrender.com";
    }

    function getPlanId() {
        try {
            return window.localStorage.getItem(PLAN_STORAGE_KEY) || "";
        } catch {
            return "";
        }
    }

    function setPlanId(planId) {
        if (typeof planId !== "string" || !/^[a-f0-9-]{36}$/i.test(planId)) {
            throw new Error("Invalid website planning session.");
        }
        try {
            window.localStorage.setItem(PLAN_STORAGE_KEY, planId);
        } catch {
            // The plan remains usable in the current view even if storage is blocked.
        }
    }

    function clearPlanId() {
        try {
            window.localStorage.removeItem(PLAN_STORAGE_KEY);
        } catch {
            // Ignore unavailable browser storage.
        }
    }

    async function getToken() {
        const [firebaseApp, firebaseAuth] = await Promise.all([
            import("https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js"),
            import("https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js")
        ]);

        const app = firebaseApp.getApps().length
            ? firebaseApp.getApp()
            : firebaseApp.initializeApp(FIREBASE_CONFIG);

        const auth = firebaseAuth.getAuth(app);
        // Wait for Firebase to restore the saved login before deciding the user is signed out.
        if (typeof auth.authStateReady === "function") {
            await auth.authStateReady();
        }
        if (!auth.currentUser) {
            throw new Error("Please log in to use Website Planning.");
        }
        return auth.currentUser.getIdToken();
    }

    async function request(path, body, method) {
        const token = await getToken();
        const response = await fetch(getApiBase() + "/api/websites" + path, {
            method: method || "POST",
            cache: "no-store",
            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + token
            },
            body: body === undefined ? undefined : JSON.stringify(body)
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) {
            const requestError = new Error(data.message || "Website Planning request failed.");
            requestError.status = response.status;
            requestError.data = data;
            throw requestError;
        }
        return data;
    }

    // Reads the project back from the server. Proves it is really saved under this login.
    async function fetchSavedProject(projectId) {
        if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
            throw new Error("The server did not return a valid project ID.");
        }
        const data = await request("/" + encodeURIComponent(projectId), undefined, "GET");
        if (!data.project || data.project.projectId !== projectId) {
            throw new Error("The saved project could not be read back.");
        }
        return data.project;
    }

    function announceSavedProject(project) {
        try {
            document.dispatchEvent(new CustomEvent("ai:website-saved", {
                detail: { projectId: project.projectId, title: project.title }
            }));
        } catch {
            // Event delivery is best-effort; the project is already saved.
        }
    }

    window.AIWebsitePlanning = {
        getApiBase,
        getPlanId,
        setPlanId,
        clearPlanId,
        getToken,
        async chat(message, planId) {
            try {
                return await request("/plan-chat", { message, ...(planId ? { planId } : {}) });
            } catch (error) {
                if (planId && /planning session not found/i.test(error.message || "")) {
                    clearPlanId();
                    return request("/plan-chat", { message });
                }
                throw error;
            }
        },
        getPlan(planId) {
            return request("/plans/" + encodeURIComponent(planId), undefined, "GET");
        },
        approve(planId) {
            return request("/plans/" + encodeURIComponent(planId) + "/approve", {
                confirmApproval: true
            });
        },
        async generate(planId) {
            let result;
            try {
                result = await request("/plans/" + encodeURIComponent(planId) + "/generate", {
                    confirmGeneration: true
                });
            } catch (error) {
                // Retry after a dropped connection: the website was already saved, so do not create another.
                if (error.status === 409 && error.data && error.data.projectId) {
                    const existing = await fetchSavedProject(error.data.projectId);
                    announceSavedProject(existing);
                    return {
                        success: true,
                        alreadyGenerated: true,
                        planId,
                        project: existing
                    };
                }
                throw error;
            }

            // Only report success after the server confirms the project can be read back.
            const projectId = result.project && result.project.projectId;
            let saved;
            try {
                saved = await fetchSavedProject(projectId);
            } catch (verifyError) {
                throw new Error(
                    "The website was generated but could not be confirmed as saved. " +
                    "Please open My Websites to check, or try again. (" + verifyError.message + ")"
                );
            }
            announceSavedProject(saved);
            return { ...result, project: saved, verified: true };
        },
        fetchSavedProject,
        getToken,
        async downloadProjectZip(projectId, title) {
            if (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
                throw new Error("Invalid website project ID.");
            }

            const token = await getToken();
            const url = getApiBase() + "/api/websites/" + encodeURIComponent(projectId) + "/export.zip";
            let response;
            try {
                response = await fetch(url, {
                    method: "GET",
                    cache: "no-store",
                    headers: { "Authorization": "Bearer " + token }
                });
            } catch (networkError) {
                console.error("ZIP download network error:", networkError);
                throw new Error("ZIP download failed: server not reachable (network/CORS error). Check Render deploy and CORS.");
            }

            const contentType = (response.headers.get("Content-Type") || "").toLowerCase();

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                console.error("ZIP download failed:", response.status, errorData);
                throw new Error((errorData.message || "ZIP download failed.") + " (HTTP " + response.status + ")");
            }

            // Server returned 200 but not a zip (e.g. JSON/HTML) - do not save it as .zip.
            if (contentType.includes("application/json") || contentType.includes("text/html")) {
                const text = await response.text().catch(() => "");
                console.error("ZIP download unexpected response:", contentType, text.slice(0, 300));
                let message = "";
                try { message = JSON.parse(text).message || ""; } catch { /* not JSON */ }
                throw new Error(message || "Server did not return a ZIP file (got " + (contentType || "unknown type") + ").");
            }

            const buffer = await response.arrayBuffer();
            if (!buffer.byteLength) {
                throw new Error("ZIP file is empty (0 bytes). Backend archive.finalize() / files check karo.");
            }
            const blob = new Blob([buffer], { type: "application/zip" });

            const safeTitle = String(title || "website")
                .replace(/[^a-z0-9_-]+/gi, "-")
                .replace(/^-+|-+$/g, "") || "website";
            const fileName = safeTitle + ".zip";

            // Legacy Edge/IE
            if (window.navigator && typeof window.navigator.msSaveOrOpenBlob === "function") {
                window.navigator.msSaveOrOpenBlob(blob, fileName);
                return;
            }

            const objectUrl = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = objectUrl;
            link.download = fileName;
            link.rel = "noopener";
            link.style.display = "none";
            document.body.appendChild(link);
            link.click();

            // Fallback for browsers that ignore programmatic download clicks (some iOS Safari versions).
            const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
                (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
            if (isIOS) {
                setTimeout(() => { window.location.href = objectUrl; }, 300);
            }

            setTimeout(() => {
                link.remove();
                URL.revokeObjectURL(objectUrl);
            }, 120000);
        },
        getDiagnostics() {
            return request("/diagnostics", undefined, "GET");
        }
    };
})();