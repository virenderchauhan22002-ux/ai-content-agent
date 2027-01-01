import { getApps, getApp, initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyAF9-LEij0O7caT5I74f2UtfGDdc78JGqQ",
    authDomain: "ai-content-agent-a9820.firebaseapp.com",
    projectId: "ai-content-agent-a9820",
    storageBucket: "ai-content-agent-a9820.firebasestorage.app",
    messagingSenderId: "833284009437",
    appId: "1:833284009437:web:91859542fb1f87ccdb9a34"
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const $ = id => document.getElementById(id);
const API_BASE_URL = (() => {
    const host = window.location.hostname;
    if (host === "ai-content-agent-a9820.web.app" || host === "ai-content-agent-a9820.firebaseapp.com") return "https://ai-content-agent-3hb3.onrender.com";
    if ((host === "localhost" || host === "127.0.0.1") && window.location.port === "5500") return "http://127.0.0.1:3000";
    return window.location.origin;
})();
const apiUrl = path => new URL(path, API_BASE_URL).toString();
const projectId = new URLSearchParams(location.search).get("id");

let user = null;
let project = null;

function message(text, isError = false) {
    $("dashboardMessage").textContent = text;
    $("dashboardMessage").className = `status${isError ? " error" : ""}`;
}

async function api(url, options = {}) {
    if (!user) throw new Error("Please sign in again.");

    const token = await user.getIdToken();
    const response = await fetch(apiUrl(url), {
        ...options,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(options.headers || {})
        }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.message || `Request failed (${response.status})`);
    }

    return data;
}

function builderUrl(extra = "") {
    return `/website-builder/builder.html?projectId=${encodeURIComponent(projectId)}${extra}`;
}

function renderOwnerAdmin() {
    const enabled = project?.ownerAdminEnabled === true;

    $("ownerAdminInactive").hidden = enabled;
    $("ownerAdminActive").hidden = !enabled;

    $("ownerAdminStatus").textContent = enabled ? "Activated" : "Not activated";
    $("ownerAdminAccountEmail").textContent = project?.ownerAdminEmail || "Email unavailable";

    $("openOwnerAdminBtn").href =
        `/website-builder/owner-admin.html?projectId=${encodeURIComponent(projectId)}`;
    $("manageOwnerAdminBtn").hidden = enabled;

    $("openOwnerAdminBtn").target = "_blank";
    $("openOwnerAdminBtn").rel = "noopener";
}

async function load() {
    if (!/^[a-f0-9-]{36}$/i.test(projectId || "")) {
        message("Invalid website project link.", true);
        return;
    }

    try {
        const [detail, files] = await Promise.all([
            api(`/api/website-builder/projects/${encodeURIComponent(projectId)}`),
            api(`/api/website-builder/projects/${encodeURIComponent(projectId)}/files`)
        ]);

        project = detail.project;

        $("projectName").textContent = project.name || "Website project";
        $("projectDescription").textContent = project.description || "No description added.";
        $("projectStatus").textContent = project.status || "Draft";
        $("fileCount").textContent = String(files.files?.length ?? project.fileCount ?? 0);

        const stamp = project.updatedAt;
        const date = stamp?.toDate
            ? stamp.toDate()
            : (stamp ? new Date(Number(stamp._seconds ?? stamp.seconds ?? 0) * 1000) : null);

        $("updatedAt").textContent =
            date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "Not available";

        $("settingsName").value = project.name || "";
        $("settingsDescription").value = project.description || "";

        renderOwnerAdmin();

        message("Project dashboard ready.");

        if (new URLSearchParams(location.search).get("settings") === "1") {
            $("settingsForm").hidden = false;
        }
    } catch (error) {
        message(error.message, true);
    }
}

async function sendOwnerAdminInvitation(event) {
    event.preventDefault();

    const button = $("ownerAdminInviteBtn");
    const email = $("ownerAdminEmail").value.trim();

    if (!email) {
        message("Enter the Owner Admin email address.", true);
        return;
    }

    button.disabled = true;
    button.textContent = "Sending invitation...";
    message("Sending Owner Admin invitation...");

    try {
        const result = await api(
            `/api/website-builder/owner-admin/${encodeURIComponent(projectId)}/invite`,
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email })
            }
        );

        $("ownerAdminEmail").value = "";
        await load();

        message(result.message || "Owner Admin invitation sent successfully.");
    } catch (error) {
        message(error.message, true);
    } finally {
        button.disabled = false;
        button.textContent = "Send Invitation";
    }
}

async function downloadZip() {
    const button = $("exportBtn");
    button.disabled = true;
    message("Preparing ZIP export...");

    try {
        const token = await user.getIdToken();

        const response = await fetch(
            apiUrl(`/api/website-builder/zip/${encodeURIComponent(projectId)}/export-zip`),
            { headers: { Authorization: `Bearer ${token}` } }
        );

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || `Export failed (${response.status})`);
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        const safeName = String(project?.name || "website")
            .replace(/[^a-z0-9_-]+/gi, "-")
            .replace(/^-+|-+$/g, "") || "website";

        link.href = url;
        link.download = `${safeName}.zip`;
        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
        message("ZIP downloaded successfully.");
    } catch (error) {
        message(error.message, true);
    } finally {
        button.disabled = false;
    }
}

onAuthStateChanged(auth, async signedIn => {
    if (!signedIn) {
        location.replace("/");
        return;
    }

    user = signedIn;
    $("userEmail").textContent = user.email || "Signed in";

    await load();
});

$("editBtn").addEventListener("click", () => location.assign(builderUrl()));
$("aiEditBtn").addEventListener("click", () => location.assign(builderUrl("&focusPrompt=1")));
$("previewBtn").addEventListener("click", () => location.assign(builderUrl("&focusPreview=1")));
$("assetsBtn").addEventListener("click", () => location.assign(builderUrl("&focusAssets=1")));
$("exportBtn").addEventListener("click", downloadZip);

// The dashboard currently has no Cloudflare Pages publish API mounted on the backend.
// Fail clearly instead of leaving a dead button or falsely reporting a successful publish.
$("publishBtn").addEventListener("click", () => {
    $("publishStatus").textContent = "Publisher not configured";
    message("Cloudflare Pages publishing is not connected yet: the backend publish API and Pages Write credentials must be configured before this website can go live.", true);
});

$("settingsBtn").addEventListener("click", () => {
    $("settingsForm").hidden = !$("settingsForm").hidden;
});

$("cancelSettingsBtn").addEventListener("click", () => {
    $("settingsForm").hidden = true;
});

$("ownerAdminInviteForm").addEventListener("submit", sendOwnerAdminInvitation);

$("settingsForm").addEventListener("submit", async event => {
    event.preventDefault();

    const button = $("saveSettingsBtn");
    button.disabled = true;

    try {
        const result = await api(
            `/api/website-builder/projects/${encodeURIComponent(projectId)}`,
            {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: $("settingsName").value.trim(),
                    description: $("settingsDescription").value.trim()
                })
            }
        );

        project = { ...project, ...result.project };

        $("projectName").textContent = project.name;
        $("projectDescription").textContent = project.description || "No description added.";

        $("settingsForm").hidden = true;
        message("Website settings saved.");
    } catch (error) {
        message(error.message, true);
    } finally {
        button.disabled = false;
    }
});
