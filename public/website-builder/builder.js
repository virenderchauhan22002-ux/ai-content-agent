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

let currentUser = null;
let activeProject = null;
let workingFiles = [];
let selectedFilePath = "";
let isDirty = false;
let autosaveTimer = null;
let editRevision = 0;
let saveInProgress = false;

function setStatus(message, type = "") {
    $("status").textContent = message;
    $("status").className = `status ${type}`.trim();
}

function setSaveStatus(message) {
    showToast($("saveStatus"), message);
}

function scheduleAutosave() {
    if (!activeProject || !workingFiles.length) return;
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    setSaveStatus("Unsaved changes Â· select Apply & Save to keep them.");
}
const toastTimers = new WeakMap();

function showToast(element, message) {
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(toastTimers.get(element));
    toastTimers.set(element, setTimeout(() => element.classList.remove("show"), 5000));
}

function setProvider(name, detail, active) {
    $("providerName").textContent = name;
    $("providerName").classList.toggle("is-active", active);
    $("providerStatus").textContent = detail;
}

function setLabel(button, text) {
    (button.querySelector(".label") || button).textContent = text;
}

function setBusy(button, busy, busyText, normalText) {
    button.disabled = busy;
    setLabel(button, busy ? busyText : normalText);
}

// Website Builder is hosted on Firebase Hosting while its authenticated API runs on Render.
// Keep local development usable whether the page is served by Express (3000) or a static server (5500).
const API_BASE_URL = (() => {
    const configured = document.querySelector('meta[name="aica-api-base"]')?.content?.trim();
    if (configured) return new URL(configured, window.location.origin).origin;

    const host = window.location.hostname;
    if (host === "ai-content-agent-a9820.web.app" || host === "ai-content-agent-a9820.firebaseapp.com") {
        return "https://ai-content-agent-3hb3.onrender.com";
    }
    if ((host === "localhost" || host === "127.0.0.1") && window.location.port === "5500") {
        return "http://127.0.0.1:3000";
    }
    return window.location.origin;
})();

function apiUrl(path) {
    return new URL(path, API_BASE_URL).toString();
}

async function api(path, options = {}) {
    if (!currentUser) throw new Error("Please sign in again.");
    const token = await currentUser.getIdToken();
    const response = await fetch(apiUrl(path), {
        ...options,
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`,
            ...(options.headers || {})
        }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || `Request failed (${response.status}).`);
        error.status = response.status;
        throw error;
    }
    return data;
}

function renderProjects(items) {
    const grid = $("projectsGrid");
    grid.replaceChildren();

    if (!items.length) {
        setStatus("No projects yet. Create your first website project.");
        return;
    }

    setStatus(`${items.length} project${items.length === 1 ? "" : "s"} found.`);
    for (const project of items) {
        const card = document.createElement("article");
        card.className = "project-card";

        const title = document.createElement("h3");
        title.textContent = project.name || "Untitled project";

        const description = document.createElement("p");
        description.textContent = project.description || "No description added.";

        const meta = document.createElement("div");
        meta.className = "project-meta";
        meta.textContent = `Status: ${project.status || "draft"} Ã‚Â· ${Number(project.fileCount || 0)} file(s)`;

        const projectIdRow = document.createElement("div");
        projectIdRow.className = "project-id-row";

        const projectIdText = document.createElement("code");
        projectIdText.className = "project-id";
        projectIdText.textContent = `Project ID: ${project.id}`;
        projectIdText.title = project.id;

        const copyProjectId = document.createElement("button");
        copyProjectId.className = "button secondary project-id-copy";
        copyProjectId.type = "button";
        copyProjectId.textContent = "Copy ID";
        copyProjectId.addEventListener("click", async event => {
            event.stopPropagation();
            try {
                await navigator.clipboard.writeText(String(project.id));
                copyProjectId.textContent = "Copied";
                window.setTimeout(() => { copyProjectId.textContent = "Copy ID"; }, 1600);
            } catch {
                copyProjectId.textContent = "Copy unavailable";
                window.setTimeout(() => { copyProjectId.textContent = "Copy ID"; }, 2000);
            }
        });
        projectIdRow.append(projectIdText, copyProjectId);

        const open = document.createElement("button");
        open.className = "button secondary";
        open.type = "button";
        open.textContent = "Manage Website";
        open.addEventListener("click", () => openProjectDashboard(project.id));
        card.tabIndex = 0;
        card.setAttribute("role", "link");
        card.setAttribute("aria-label", `Open ${project.name || "website project"}`);
        card.addEventListener("click", event => {
            if (event.target.closest("button")) return;
            openProjectDashboard(project.id);
        });
        card.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openProjectDashboard(project.id);
            }
        });

        card.append(title, description, meta, projectIdRow, open);
        grid.appendChild(card);
    }
}

function openProjectDashboard(projectId) {
    if (!/^[a-f0-9-]{36}$/i.test(String(projectId || ""))) {
        setStatus("Invalid website project.", "error");
        return;
    }
    window.location.assign(`/website-builder/builder.html?projectId=${encodeURIComponent(projectId)}`);
}

async function loadProjects() {
    setStatus("Loading your projects...");
    $("refreshBtn").disabled = true;
    try {
        const data = await api("/api/website-builder/projects");
        renderProjects(Array.isArray(data.projects) ? data.projects : []);
    } catch (error) {
        setStatus(error.message, "error");
    } finally {
        $("refreshBtn").disabled = false;
    }
}

let workingFolders = new Set();
let selectedTreePath = "";
let selectedTreeKind = "";

function getFile(path) {
    return workingFiles.find(file => file.path === path);
}

function captureEditor() {
    if (!selectedFilePath) return;
    const file = getFile(selectedFilePath);
    if (file && $("fileEditor").value !== file.content) {
        file.content = $("fileEditor").value;
        isDirty = true;
        editRevision++;
        updateZipControls();
        $("saveBtn").disabled = false;
        setSaveStatus("Unsaved source changes.");
        scheduleAutosave();
    }
}
function renderFileSelector(preferredPath) {
    const select = $("fileSelect");
    select.replaceChildren();

    if (!workingFiles.length) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "No files yet";
        select.appendChild(option);
        select.disabled = true;
        $("fileEditor").value = "";
        $("fileEditor").disabled = true;
        selectedFilePath = "";
        renderFileTree();
        renderEditorView();
        return;
    }

    workingFiles.forEach(file => {
        const option = document.createElement("option");
        option.value = file.path;
        option.textContent = file.path;
        select.appendChild(option);
    });

    select.disabled = false;
    $("fileEditor").disabled = false;
    const nextPath = workingFiles.some(file => file.path === preferredPath)
        ? preferredPath
        : workingFiles[0].path;
    select.value = nextPath;
    selectedFilePath = nextPath;
    if (/\.html?$/i.test(nextPath)) previewPath = nextPath;
    $("fileEditor").value = getFile(nextPath).content;
    $("fileEditor").setSelectionRange(0, 0);
    revealPath(nextPath);
    renderFileTree();
    renderEditorView();
}

// The HTML page shown in Live Preview: the last HTML file selected in the editor.
let previewPath = "index.html";
function previewEntry() {
    return getFile(previewPath) ? previewPath : "index.html";
}

function switchFile(path) {
    captureEditor();
    selectedFilePath = path;
    const file = getFile(path);
    $("fileEditor").value = file ? file.content : "";
    $("fileEditor").setSelectionRange(0, 0);
    $("fileSelect").value = path;
    selectedTreePath = path;
    selectedTreeKind = "file";
    revealPath(path);
    renderFileTree();
    renderEditorView();
    if (/\.html?$/i.test(path) && path !== previewPath) {
        previewPath = path;
        schedulePreviewRefresh();
    }
}

function markFileManagerDirty(message = "Project structure changed. Apply & Save to keep changes.") {
    isDirty = true;
    updateZipControls();
    $("saveBtn").disabled = false;
    setSaveStatus(message);
}

function isSafeBuilderPath(value, requireFile = true) {
    const path = String(value || "").replace(/\\/g, "/").trim();
    if (!path || path.startsWith("/") || /^[a-z]:/i.test(path)) return false;

    const parts = path.split("/");
    if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) return false;
    if (parts.some(part => /[<>:"|?*\x00-\x1f]/.test(part))) return false;

    if (requireFile) {
        return /\.(html|htm|css|js|json|svg|txt|md)$/i.test(path);
    }
    return true;
}

function getFolderPaths() {
    const folders = new Set(workingFolders);
    workingFiles.forEach(file => {
        const parts = file.path.split("/");
        let current = "";
        parts.slice(0, -1).forEach(part => {
            current = current ? `${current}/${part}` : part;
            folders.add(current);
        });
    });
    return [...folders].sort((a, b) => a.localeCompare(b));
}

let collapsedFolders = new Set();

function revealPath(path) {
    const parts = String(path || "").split("/");
    for (let i = 1; i < parts.length; i++) {
        collapsedFolders.delete(parts.slice(0, i).join("/"));
    }
}

function fileExtension(path) {
    const match = /\.([a-z0-9]+)$/i.exec(path);
    return match ? match[1].toLowerCase() : "";
}

function createIcon(name, className = "ico") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#i-${name}`);
    svg.appendChild(use);
    return svg;
}

function createTypeBadge(path, kind = "file") {
    const ext = kind === "folder" ? "folder" : fileExtension(path);
    if (kind === "folder") return createIcon("folder", "ico file-ico folder-ico");
    if (["html", "htm"].includes(ext)) return createIcon("code", "ico file-ico html-ico");
    if (/^(png|jpe?g|webp|gif|svg)$/.test(ext)) return createIcon("image", "ico file-ico image-ico");

    const badge = document.createElement("span");
    badge.className = "type-badge";
    badge.dataset.ext = ext;
    badge.textContent = ext === "css" ? "{ }" : ext === "js" ? "JS" : ext.slice(0, 3).toUpperCase();
    badge.setAttribute("aria-hidden", "true");
    return badge;
}

function createTreeButton(path, kind, label, depth) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "file-tree-item";
    button.dataset.path = path;
    button.dataset.kind = kind;
    button.style.paddingLeft = `${depth ? 20 + depth * 24 : 8}px`;
    button.title = path || label;

    const twisty = document.createElement("span");
    twisty.className = "twisty";
    if (kind !== "file") twisty.textContent = collapsedFolders.has(path) ? "\u203A" : "\u2304";
    else if (path === selectedFilePath) twisty.textContent = "\u203A";

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = label;

    button.append(twisty, createTypeBadge(path, kind === "file" ? "file" : "folder"), name);
    if ((kind !== "root" && path === selectedTreePath && kind === selectedTreeKind) ||
        (kind === "file" && !selectedTreePath && path === selectedFilePath)) {
        button.classList.add("active");
    }
    return button;
}

function renderFileTree() {
    const tree = $("fileTree");
    if (!tree) return;

    tree.replaceChildren();
    const folders = getFolderPaths();
    const assets = activeProject ? projectAssets : [];
    $("fileCountLabel").textContent = `Total Files: ${workingFiles.length + assets.length}`;

    if (!folders.length && !workingFiles.length) {
        const empty = document.createElement("p");
        empty.className = "file-tree-empty";
        empty.textContent = "No files yet. Create a file or generate a website.";
        tree.appendChild(empty);
        return;
    }

    const parentOf = path => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const baseName = path => path.split("/").pop();
    const rank = path => ["index.html", "style.css", "script.js"].indexOf(path) + 1 || 99;

    tree.appendChild(createTreeButton("", "root", activeProject?.name || "website", 0));
    if (collapsedFolders.has("")) return;

    const addChildren = (parent, depth) => {
        workingFiles
            .filter(file => parentOf(file.path) === parent)
            .sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path))
            .forEach(file => tree.appendChild(createTreeButton(file.path, "file", baseName(file.path), depth)));

        folders.filter(folder => parentOf(folder) === parent).forEach(folder => {
            tree.appendChild(createTreeButton(folder, "folder", baseName(folder), depth));
            if (!collapsedFolders.has(folder)) addChildren(folder, depth + 1);
        });
    };
    addChildren("", 1);

    const assetRow = (label, icon, extraClass) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `file-tree-item ${extraClass}`;
        button.style.paddingLeft = "44px";
        button.title = "Manage project assets";
        const twisty = document.createElement("span");
        twisty.className = "twisty";
        if (icon === "folder") twisty.textContent = "\u203A";
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = label;
        button.append(twisty, createIcon(icon, `ico file-ico ${icon}-ico`), name);
        button.addEventListener("click", () => $("assetDialog").showModal());
        tree.appendChild(button);
    };
    if (!folders.includes("assets")) assetRow("assets", "folder", "assets-folder");
    assets.forEach(asset => assetRow(asset.name || asset.path, "image", "asset-row"));
}

function selectTreeItem(path, kind) {
    if (kind === "file") {
        selectedTreePath = path;
        selectedTreeKind = kind;
        switchFile(path);
        return;
    }

    if (collapsedFolders.has(path)) collapsedFolders.delete(path);
    else collapsedFolders.add(path);

    // Choosing the project root clears the folder selection.
    selectedTreePath = kind === "root" ? "" : path;
    selectedTreeKind = kind === "root" ? "" : kind;
    renderFileTree();
}

function createBuilderFile() {
    const parent = selectedTreeKind === "folder" ? `${selectedTreePath}/` : "";
    const path = prompt("New file path:", `${parent}new-file.html`);
    if (path === null) return;

    const cleanPath = path.replace(/\\/g, "/").trim();
    if (!isSafeBuilderPath(cleanPath, true)) {
        alert("Invalid path or unsupported file extension. Use HTML, CSS, JS, JSON, SVG, TXT or MD.");
        return;
    }
    if (workingFiles.some(file => file.path === cleanPath)) {
        alert("A file with this path already exists.");
        return;
    }
    if (workingFiles.length >= 20) {
        alert("This project has reached its current 20-file limit.");
        return;
    }

    const content = cleanPath.toLowerCase() === "index.html"
        ? '<!doctype html>\n<html lang="en">\n<head>\n    <meta charset="UTF-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1.0">\n    <title>Website</title>\n</head>\n<body>\n</body>\n</html>\n'
        : "\n";

    workingFiles.push({ path: cleanPath, content });
    selectedTreePath = cleanPath;
    selectedTreeKind = "file";
    renderFileSelector(cleanPath);
    markFileManagerDirty(`Created ${cleanPath}. Apply & Save to persist it.`);
    refreshPreview();
}

function createBuilderFolder() {
    const parent = selectedTreeKind === "folder" ? `${selectedTreePath}/` : "";
    const name = prompt("New folder path:", `${parent}new-folder`);
    if (name === null) return;

    const path = name.replace(/\\/g, "/").trim();
    if (!isSafeBuilderPath(path, false) || path.includes(".")) {
        alert("Enter a valid folder path without a file extension.");
        return;
    }
    if (getFolderPaths().includes(path)) {
        alert("That folder already exists.");
        return;
    }

    workingFolders.add(path);
    selectedTreePath = path;
    selectedTreeKind = "folder";
    renderFileTree();
    markFileManagerDirty("Folder created in this workspace. Add a file inside it, then Apply & Save.");
}

function renameBuilderItem() {
    if (!selectedTreePath) {
        alert("Select a file or folder first.");
        return;
    }

    const oldPath = selectedTreePath;
    const kind = selectedTreeKind;
    if (kind === "file" && oldPath === "index.html") {
        alert("The website entry file index.html must remain at the project root.");
        return;
    }

    const nextPath = prompt("Enter the new path:", oldPath);
    if (nextPath === null) return;
    const cleanPath = nextPath.replace(/\\/g, "/").trim();

    if (!isSafeBuilderPath(cleanPath, kind === "file")) {
        alert("Invalid new path.");
        return;
    }
    if (kind === "file" && workingFiles.some(file => file.path === cleanPath && file.path !== oldPath)) {
        alert("A file with that path already exists.");
        return;
    }

    if (kind === "file") {
        const file = getFile(oldPath);
        if (!file) return;
        file.path = cleanPath;
    } else {
        const descendants = workingFiles.filter(file => file.path.startsWith(`${oldPath}/`));
        if (descendants.some(file => file.path === "index.html")) {
            alert("The folder contains the required index.html file and cannot be renamed.");
            return;
        }
        const nextFolders = new Set();
        workingFolders.forEach(folder => {
            nextFolders.add(folder === oldPath || folder.startsWith(`${oldPath}/`)
                ? cleanPath + folder.slice(oldPath.length)
                : folder);
        });
        workingFolders = nextFolders;
        workingFiles.forEach(file => {
            if (file.path.startsWith(`${oldPath}/`)) {
                file.path = cleanPath + file.path.slice(oldPath.length);
            }
        });
    }

    selectedTreePath = cleanPath;
    renderFileSelector(selectedTreePath);
    markFileManagerDirty("Item renamed. Apply & Save to persist the change.");
    refreshPreview();
}

function duplicateBuilderFile() {
    if (selectedTreeKind !== "file" || !selectedTreePath) {
        alert("Select a file to duplicate.");
        return;
    }
    if (workingFiles.length >= 20) {
        alert("This project has reached its current 20-file limit.");
        return;
    }

    const source = getFile(selectedTreePath);
    if (!source) return;

    const dot = source.path.lastIndexOf(".");
    const base = dot > source.path.lastIndexOf("/") ? source.path.slice(0, dot) : source.path;
    const ext = dot > source.path.lastIndexOf("/") ? source.path.slice(dot) : "";
    let copyPath = `${base}-copy${ext}`;
    let number = 2;

    while (workingFiles.some(file => file.path === copyPath)) {
        copyPath = `${base}-copy-${number++}${ext}`;
    }

    workingFiles.push({ path: copyPath, content: source.content });
    selectedTreePath = copyPath;
    selectedTreeKind = "file";
    renderFileSelector(copyPath);
    markFileManagerDirty(`Duplicated file to ${copyPath}.`);
    refreshPreview();
}

function moveBuilderItem() {
    if (!selectedTreePath) {
        alert("Select a file or folder first.");
        return;
    }

    const oldPath = selectedTreePath;
    const kind = selectedTreeKind;
    if (oldPath === "index.html") {
        alert("The root index.html file cannot be moved.");
        return;
    }

    const destination = prompt("Move into folder (leave blank for project root):", "");
    if (destination === null) return;
    const folder = destination.replace(/\\/g, "/").trim();

    if (folder && !isSafeBuilderPath(folder, false)) {
        alert("Invalid destination folder.");
        return;
    }
    if (kind === "folder" && (folder === oldPath || folder.startsWith(`${oldPath}/`))) {
        alert("A folder cannot be moved inside itself.");
        return;
    }

    const newPath = folder ? `${folder}/${oldPath.split("/").pop()}` : oldPath.split("/").pop();

    if (kind === "file") {
        if (workingFiles.some(file => file.path === newPath)) {
            alert("A file with that destination path already exists.");
            return;
        }
        const file = getFile(oldPath);
        if (!file) return;
        file.path = newPath;
    } else {
        const descendants = workingFiles.filter(file => file.path.startsWith(`${oldPath}/`));
        if (descendants.some(file => file.path === "index.html")) {
            alert("A folder containing the root index.html cannot be moved.");
            return;
        }
        const nextFolders = new Set();
        workingFolders.forEach(path => {
            nextFolders.add(path === oldPath || path.startsWith(`${oldPath}/`)
                ? newPath + path.slice(oldPath.length)
                : path);
        });
        workingFolders = nextFolders;
        workingFiles.forEach(file => {
            if (file.path.startsWith(`${oldPath}/`)) {
                file.path = newPath + file.path.slice(oldPath.length);
            }
        });
    }

    selectedTreePath = newPath;
    renderFileSelector(kind === "file" ? newPath : selectedFilePath);
    markFileManagerDirty("Item moved. Apply & Save to persist the change.");
    refreshPreview();
}

function deleteBuilderItem() {
    if (!selectedTreePath) {
        alert("Select a file or folder first.");
        return;
    }

    const path = selectedTreePath;
    const kind = selectedTreeKind;

    if (path === "index.html" || (kind === "folder" &&
        workingFiles.some(file => file.path === "index.html" && file.path.startsWith(`${path}/`)))) {
        alert("The required root index.html file cannot be deleted.");
        return;
    }

    const message = kind === "folder"
        ? `Delete folder "${path}" and all files inside it?`
        : `Delete file "${path}"?`;

    if (!confirm(message)) return;

    if (kind === "file") {
        workingFiles = workingFiles.filter(file => file.path !== path);
    } else {
        workingFiles = workingFiles.filter(file => !file.path.startsWith(`${path}/`));
        workingFolders = new Set([...workingFolders].filter(folder =>
            folder !== path && !folder.startsWith(`${path}/`)
        ));
    }

    selectedTreePath = "";
    selectedTreeKind = "";
    const nextPath = workingFiles.some(file => file.path === selectedFilePath)
        ? selectedFilePath
        : (workingFiles[0]?.path || "");
    renderFileSelector(nextPath);
    markFileManagerDirty("Item deleted. Apply & Save to persist the change.");
    refreshPreview();
}
let previewAssetCacheProjectId = "";
const previewAssetUrls = new Map();

function normalizePreviewAssetPath(value, basePath = "") {
    let raw = String(value || "").trim();

    if (!raw || /^(?:[a-z]+:|\/\/|data:|blob:|#)/i.test(raw)) return "";

    raw = raw.split(/[?#]/)[0];

    try {
        raw = decodeURIComponent(raw);
    } catch {
        return "";
    }

    raw = raw.replace(/\\/g, "/");

    const parts = raw.startsWith("/")
        ? []
        : basePath.split("/").filter(Boolean);

    for (const part of raw.split("/")) {
        if (!part || part === ".") continue;

        if (part === "..") {
            if (!parts.length) return "";
            parts.pop();
            continue;
        }

        parts.push(part);
    }

    return parts.join("/");
}

function blobToPreviewDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read an uploaded asset."));
        reader.readAsDataURL(blob);
    });
}

async function loadPreviewAssetUrls() {
    if (!activeProject || !currentUser) {
        previewAssetUrls.clear();
        previewAssetCacheProjectId = "";
        return;
    }

    const projectId = activeProject.id;

    if (previewAssetCacheProjectId !== projectId) {
        previewAssetUrls.clear();
        previewAssetCacheProjectId = projectId;
    }

    const token = await currentUser.getIdToken();

    for (const asset of projectAssets) {
        if (!asset || !asset.id || !asset.path) continue;

        const cacheKey = `${projectId}:${asset.id}`;
        if (previewAssetUrls.has(cacheKey)) continue;

        const response = await fetch(
            apiUrl(`/api/website-builder/assets/${encodeURIComponent(projectId)}/${encodeURIComponent(asset.id)}/content`),
            { headers: { Authorization: `Bearer ${token}` } }
        );

        if (!response.ok) {
            throw new Error(`Could not load asset: ${asset.name || asset.id}`);
        }

        const blob = await response.blob();
        const dataUrl = await blobToPreviewDataUrl(blob);

        previewAssetUrls.set(cacheKey, {
            path: asset.path,
            name: asset.name,
            dataUrl
        });
    }
}

function getPreviewAssetUrl(value, basePath = "") {
    const normalized = normalizePreviewAssetPath(value, basePath);
    if (!normalized) return "";

    const projectId = activeProject?.id;
    if (!projectId) return "";

    for (const asset of projectAssets) {
        const cacheKey = `${projectId}:${asset.id}`;
        const cached = previewAssetUrls.get(cacheKey);

        if (!cached) continue;

        const assetPath = normalizePreviewAssetPath(cached.path);
        if (assetPath === normalized) return cached.dataUrl;

        if (cached.name && normalized === `assets/${cached.name}`) {
            return cached.dataUrl;
        }
    }

    return "";
}

function rewritePreviewCssAssets(cssText, cssFilePath = "") {
    const basePath = cssFilePath.includes("/")
        ? cssFilePath.slice(0, cssFilePath.lastIndexOf("/"))
        : "";

    return String(cssText || "").replace(
        /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
        (match, doubleQuoted, singleQuoted, unquoted) => {
            const originalUrl = String(doubleQuoted || singleQuoted || unquoted || "").trim();
            const replacement = getPreviewAssetUrl(originalUrl, basePath);

            return replacement
                ? `url("${replacement}")`
                : match;
        }
    );
}
function isAicaPlatformScript(source) {
    try {
        const url = new URL(String(source || ""), window.location.origin);
        return /\/website-builder\/(?:dashboard|history|auth)\.js$/i.test(url.pathname);
    } catch {
        return false;
    }
}

function buildPreviewDocument(entryPath = "index.html") {
    const indexFile = getFile(entryPath);
    if (!indexFile) return "";

    const entryDirectory = entryPath.includes("/")
        ? entryPath.slice(0, entryPath.lastIndexOf("/") + 1)
        : "";

    const parser = new DOMParser();
    const documentPreview = parser.parseFromString(indexFile.content, "text/html");
    const fileMap = new Map(workingFiles.map(file => [file.path, file.content]));

    documentPreview.querySelectorAll('link[rel~="stylesheet"][href]').forEach(link => {
        const href = link.getAttribute("href") || "";
        const localPath = normalizePreviewAssetPath(href, entryDirectory);

        if (fileMap.has(localPath)) {
            const style = documentPreview.createElement("style");
            style.textContent = rewritePreviewCssAssets(fileMap.get(localPath), localPath);
            link.replaceWith(style);
        }
    });

    documentPreview.querySelectorAll("style").forEach(style => {
        style.textContent = rewritePreviewCssAssets(style.textContent, entryPath);
    });

    documentPreview.querySelectorAll("[style]").forEach(element => {
        element.setAttribute(
            "style",
            rewritePreviewCssAssets(element.getAttribute("style"), entryPath)
        );
    });

    const assetAttributes = [
        "src", "poster", "data"
    ];

    documentPreview.querySelectorAll("*").forEach(element => {
        for (const attribute of assetAttributes) {
            if (!element.hasAttribute(attribute)) continue;

            const originalUrl = element.getAttribute(attribute);
            const replacementUrl = getPreviewAssetUrl(originalUrl, entryDirectory);

            if (replacementUrl) {
                element.setAttribute(attribute, replacementUrl);
            }
        }
    });

    documentPreview.querySelectorAll("script[src]").forEach(script => {
        const src = script.getAttribute("src") || "";
        const localPath = normalizePreviewAssetPath(src, entryDirectory);

        if (fileMap.has(localPath)) {
            const inlineScript = documentPreview.createElement("script");
            for (const attribute of Array.from(script.attributes)) {
                if (!["src", "integrity", "crossorigin", "referrerpolicy"].includes(attribute.name.toLowerCase())) {
                    inlineScript.setAttribute(attribute.name, attribute.value);
                }
            }
            inlineScript.textContent = fileMap.get(localPath)
                .replace(/<\/script/gi, "<\\/script");
            script.replaceWith(inlineScript);
        } else if (isAicaPlatformScript(src)) {
            // Never let a generated project accidentally execute AICA platform scripts in its preview.
            script.remove();
        }
    });

    // Route local HTML links through the preview host instead of letting them resolve
    // against /website-builder/builder.html (which caused "Cannot GET /website-builder/auth.html").
    documentPreview.querySelectorAll("a[href]").forEach(anchor => {
        const href = String(anchor.getAttribute("href") || "").trim();
        if (!href || /^(?:[a-z]+:|\/\/|#)/i.test(href)) return;

        const pathOnly = href.split(/[?#]/)[0];
        // Recover older generated projects that mistakenly linked to AICA's
        // /website-builder/auth.html instead of their own auth.html file.
        const legacyPlatformPage = pathOnly.match(/^\/website-builder\/(.+\.html?)$/i);
        const targetPath = legacyPlatformPage
            ? normalizePreviewAssetPath(legacyPlatformPage[1])
            : normalizePreviewAssetPath(pathOnly, entryDirectory);
        if (!targetPath || !/\.html?$/i.test(targetPath) || !fileMap.has(targetPath)) return;

        anchor.dataset.aicaPreviewPath = targetPath;
        anchor.setAttribute("href", "#");
    });

    // Sandboxed srcdoc has an opaque origin, so browser storage access normally throws.
    // Supply an isolated in-memory Storage-compatible shim without granting same-origin access.
    const storageShim = documentPreview.createElement("script");
    storageShim.textContent = String.raw`(() => {
        const createStorage = () => {
            const values = new Map();
            return {
                get length() { return values.size; },
                key(index) { return Array.from(values.keys())[index] ?? null; },
                getItem(key) { key = String(key); return values.has(key) ? values.get(key) : null; },
                setItem(key, value) { values.set(String(key), String(value)); },
                removeItem(key) { values.delete(String(key)); },
                clear() { values.clear(); }
            };
        };
        for (const key of ["localStorage", "sessionStorage"]) {
            try { void window[key]; }
            catch { try { Object.defineProperty(window, key, { value: createStorage(), configurable: true }); } catch {} }
        }
        const blockPlatformScripts = root => {
            root.querySelectorAll?.('script[src]').forEach(node => {
                const src = node.getAttribute('src') || '';
                try { if (/\/website-builder\/(?:dashboard|history|auth)\.js$/i.test(new URL(src, document.baseURI).pathname)) node.remove(); } catch {}
            });
        };
        new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
            if (node.nodeType !== 1) return;
            if (node.matches?.('script[src]')) {
                const src = node.getAttribute('src') || '';
                try { if (/\/website-builder\/(?:dashboard|history|auth)\.js$/i.test(new URL(src, document.baseURI).pathname)) node.remove(); } catch {}
            }
            blockPlatformScripts(node);
        }))).observe(document.documentElement, { childList: true, subtree: true });
    })();`;
    documentPreview.head.prepend(storageShim);

    // Route generated customer API calls through the authenticated Builder parent.
    const backendShim = documentPreview.createElement("script");
    backendShim.textContent = "(() => {\n    const projectId = __AICA_PROJECT_ID__;\n    const realFetch = window.fetch.bind(window);\n    const pending = new Map();\n\n    const receive = message => {\n        if (!message || message.type !== \"aica-preview-api-response\") return;\n        const resolve = pending.get(message.requestId);\n        if (!resolve) return;\n        pending.delete(message.requestId);\n        resolve(new Response(JSON.stringify(message.body || {}), {\n            status: Number(message.status) || 500,\n            headers: { \"Content-Type\": \"application/json\" }\n        }));\n    };\n\n    window.fetch = async (input, init = {}) => {\n        try {\n            const request = input instanceof Request ? input : null;\n            const rawUrl = request ? request.url : String(input);\n            const url = new URL(rawUrl, document.baseURI);\n            const prefix = \"/api/customer-sites/\" + encodeURIComponent(projectId) + \"/\";\n\n            if (!projectId || url.origin !== new URL(document.baseURI).origin ||\n                !url.pathname.startsWith(prefix)) {\n                return realFetch(input, init);\n            }\n\n            const method = String(init.method || request?.method || \"GET\").toUpperCase();\n            if (![\"GET\", \"POST\", \"PATCH\", \"DELETE\"].includes(method)) {\n                return new Response(JSON.stringify({\n                    success: false, message: \"Unsupported preview API method.\"\n                }), { status: 405, headers: { \"Content-Type\": \"application/json\" } });\n            }\n\n            const headers = new Headers(request?.headers || {});\n            new Headers(init.headers || {}).forEach((value, key) => headers.set(key, value));\n\n            let rawBody = init.body;\n            if (rawBody === undefined && request && ![\"GET\", \"HEAD\"].includes(method)) {\n                rawBody = await request.clone().text();\n            }\n\n            let body = null;\n            if (rawBody !== undefined && rawBody !== null && rawBody !== \"\") {\n                if (typeof rawBody !== \"string\" || rawBody.length > 65536) {\n                    return new Response(JSON.stringify({\n                        success: false, message: \"Invalid or oversized preview request body.\"\n                    }), { status: 413, headers: { \"Content-Type\": \"application/json\" } });\n                }\n                try { body = JSON.parse(rawBody); }\n                catch {\n                    return new Response(JSON.stringify({\n                        success: false, message: \"Preview API requires a JSON body.\"\n                    }), { status: 400, headers: { \"Content-Type\": \"application/json\" } });\n                }\n            }\n\n            const requestId = crypto.randomUUID();\n            return await new Promise(resolve => {\n                const timer = setTimeout(() => {\n                    pending.delete(requestId);\n                    resolve(new Response(JSON.stringify({\n                        success: false, code: \"PREVIEW_BRIDGE_TIMEOUT\",\n                        message: \"Preview server request timed out.\"\n                    }), { status: 504, headers: { \"Content-Type\": \"application/json\" } }));\n                }, 30000);\n\n                pending.set(requestId, response => {\n                    clearTimeout(timer);\n                    resolve(response);\n                });\n\n                const channel = new MessageChannel();\n                channel.port1.onmessage = event => { channel.port1.close(); receive(event.data); };\n\n                parent.postMessage({\n                    type: \"aica-preview-api-request\",\n                    requestId,\n                    projectId,\n                    path: url.pathname,\n                    search: url.search,\n                    method,\n                    sessionToken: headers.get(\"x-aica-preview-admin-session\") || headers.get(\"x-aica-customer-session\") || \"\",\n                    body\n                }, \"*\", [channel.port2]);\n            });\n        } catch (error) {\n            return new Response(JSON.stringify({\n                success: false, message: error.message || \"Preview request failed.\"\n            }), { status: 500, headers: { \"Content-Type\": \"application/json\" } });\n        }\n    };\n})();".replace("__AICA_PROJECT_ID__", JSON.stringify(activeProject?.id || ""));
    documentPreview.head.prepend(backendShim);

    const previewNavigation = documentPreview.createElement("script");
    previewNavigation.textContent = `document.addEventListener("click", event => {
        const link = event.target && event.target.closest
            ? event.target.closest("a[data-aica-preview-path]")
            : null;
        if (!link) return;
        event.preventDefault();
        parent.postMessage({
            type: "aica-website-builder-preview-navigate",
            path: link.dataset.aicaPreviewPath || ""
        }, "*");
    });`;
    documentPreview.body.appendChild(previewNavigation);

    return "<!doctype html>\n" + documentPreview.documentElement.outerHTML;
}
function resolvePreviewNavigationPath(value) {
    const path = String(value || "").split(/[?#]/)[0].replace(/\\/g, "/");
    if (!path || path.startsWith("/") || path.split("/").some(part => !part || part === "." || part === "..")) {
        return "";
    }
    if (!/\.html?$/i.test(path) || !getFile(path)) return "";
    return path;
}

function handlePreviewMessage(event, frame) {
    if (!frame || event.source !== frame.contentWindow) return;
    const message = event.data;
    if (!message || typeof message !== "object") return;

    if (message.type === "aica-website-builder-preview-navigate") {
        const targetPath = resolvePreviewNavigationPath(message.path);
        if (!targetPath) return;
        captureEditor();
        frame.srcdoc = buildPreviewDocument(targetPath);
        return;
    }

    if (message.type !== "aica-preview-api-request") return;

    const replyPort = event.ports[0];
    const reply = (status, body) => {
        try {
            replyPort?.postMessage({
                type: "aica-preview-api-response",
                requestId: message.requestId,
                status,
                body
            });
        } catch {}
    };

    (async () => {
        try {
            const projectId = activeProject?.id;
            if (!projectId ||
                message.projectId !== projectId ||
                typeof message.requestId !== "string" ||
                !/^[a-zA-Z0-9-]{1,100}$/.test(message.requestId) ||
                typeof message.path !== "string" ||
                message.path.length > 500) {
                return reply(400, { success:false, message:"Invalid preview request." });
            }

            const prefix = "/api/customer-sites/" + encodeURIComponent(projectId) + "/";
            if (!message.path.startsWith(prefix)) {
                return reply(403, { success:false, message:"Preview project path rejected." });
            }

            const suffix = message.path.slice(prefix.length);
            const method = String(message.method || "").toUpperCase();
            if (!["GET","POST","PATCH","DELETE"].includes(method)) {
                return reply(405, { success:false, message:"Preview method not allowed." });
            }

            if (suffix === "auth/verify-email" || suffix === "auth/forgot-password") {
                return reply(200, {
                    success:true,
                    mode:"preview",
                    message: suffix.endsWith("verify-email")
                        ? "Email verification is not required in preview mode."
                        : "Password reset email is unavailable in preview mode."
                });
            }

            const adminMatch = suffix.match(/^admin\/auth\/(login|session|change-password|logout)$/);
            const authMatch = suffix.match(/^auth\/(register|login|session|logout)$/);

            // The sandbox preview executes frontend files only; generated customer backends are not running here.
            // Return a clear capability response instead of calling non-existent preview-auth/preview-admin routes.
            if (adminMatch || authMatch || /^records(?:\/|$)/.test(suffix)) {
                return reply(501, {
                    success: false,
                    code: "PREVIEW_BACKEND_UNAVAILABLE",
                    message: "Login, registration and database features need the generated website backend to be deployed. Live Preview does not run backend services."
                });
            }

            let targetPath = "";
            const token = typeof message.sessionToken === "string" ? message.sessionToken : "";
            const isAdminToken = token.startsWith("aica_preview_admin_");
            // "records" with an Admin token is what existing admin.html pages send.
            const adminRecords = suffix === "admin/records" ||
                (suffix === "records" && isAdminToken);

            if (adminRecords) {
                if (method !== "GET") return reply(405, {success:false,message:"Admin records are read-only."});
                if (!isAdminToken) return reply(401, {success:false,message:"Admin session expired or invalid."});
                const query = new URLSearchParams(typeof message.search === "string" ? message.search.slice(0, 200) : "");
                const forwarded = new URLSearchParams();
                for (const key of ["limit", "cursor"]) {
                    if (query.get(key)) forwarded.set(key, query.get(key));
                }
                targetPath = "/api/website-builder/preview-admin/" + encodeURIComponent(projectId) + "/records" +
                    (forwarded.size ? "?" + forwarded : "");
            } else if (adminMatch) {
                if (method !== "POST") return reply(405, {success:false,message:"Invalid Admin authentication method."});
                targetPath = "/api/website-builder/preview-admin/" + encodeURIComponent(projectId) + "/" + adminMatch[1];
            } else if (authMatch) {
                if (method !== "POST") {
                    return reply(405, {success:false,message:"Invalid authentication method."});
                }
                targetPath = "/api/website-builder/preview-auth/" +
                    encodeURIComponent(projectId) + "/" + authMatch[1];
            } else if (/^records(?:\/[A-Za-z0-9_-]{1,128})?$/.test(suffix)) {
                if (isAdminToken) return reply(403, {success:false,message:"Admin session cannot use customer records."});
                const collection = suffix === "records";
                if (collection && !["GET","POST"].includes(method)) {
                    return reply(405,{success:false,message:"Invalid records method."});
                }
                if (!collection && !["GET","PATCH","DELETE"].includes(method)) {
                    return reply(405,{success:false,message:"Invalid record method."});
                }
                targetPath = "/api/website-builder/preview-auth/" +
                    encodeURIComponent(projectId) + "/" + suffix;
            } else {
                return reply(404, {success:false,message:"Preview API endpoint not supported."});
            }

            if (message.body !== null && message.body !== undefined &&
                JSON.stringify(message.body).length > 65536) {
                return reply(413,{success:false,message:"Preview request body is too large."});
            }

            const headers = {};
            if ((adminMatch || adminRecords) && isAdminToken && token.length <= 120) {
                headers["x-aica-preview-admin-session"] = message.sessionToken;
            } else if (!adminMatch && !adminRecords && !isAdminToken && token.startsWith("aica_preview_") && token.length <= 100) {
                headers["x-aica-preview-session"] = message.sessionToken;
            }

            const result = await api(targetPath, {
                method,
                headers,
                ...(message.body === null || message.body === undefined
                    ? {}
                    : { body: JSON.stringify(message.body) })
            });

            if ((authMatch && ["register","login"].includes(authMatch[1])) || (adminMatch && adminMatch[1] === "login")) {
                result.sessionToken = result.session?.sessionToken || "";
            }

            reply(200, result);
        } catch (error) {
            reply(error.status || 500, {success:false,message:error.message || "Preview API request failed."});
        }
    })();
}

window.addEventListener("message", event => {
    handlePreviewMessage(event, $("websitePreview"));
});

let previewRefreshRevision = 0;
let previewRefreshTimer = null;

async function refreshPreview() {
    captureEditor();

    const revision = ++previewRefreshRevision;
    const projectId = activeProject?.id;
    const previewFrame = $("websitePreview");

    let assetWarning = "";
    try {
        await loadPreviewAssetUrls();
    } catch (error) {
        // An unavailable uploaded asset must not prevent HTML/CSS edits from appearing.
        assetWarning = `Some uploaded assets could not be loaded (${error.message}).`;
    }

    if (revision !== previewRefreshRevision || projectId !== activeProject?.id) return;

    try {
        const html = buildPreviewDocument(previewEntry());

        if (revision !== previewRefreshRevision || projectId !== activeProject?.id) return;

        if (!html) {
            $("refreshPreviewBtn").disabled = false;
            return;
        }

        previewFrame.srcdoc = html;
        $("refreshPreviewBtn").disabled = false;
        $("openPreviewBtn").disabled = false;
        if (assetWarning) setSaveStatus(`Preview updated. ${assetWarning}`);
    } catch (error) {
        if (revision === previewRefreshRevision) {
            setSaveStatus(`Preview update failed: ${error.message}`);
            $("refreshPreviewBtn").disabled = false;
        }
    }
}

function schedulePreviewRefresh() {
    clearTimeout(previewRefreshTimer);
    previewRefreshTimer = setTimeout(() => {
        previewRefreshTimer = null;
        void refreshPreview();
    }, 300);
}
function showGeneratedFiles(files) {
    workingFiles = files.map(file => ({ path: file.path, content: file.content }));
    isDirty = true;
    updateZipControls();
    resetTabs();
    renderFileSelector("index.html");
    $("saveBtn").disabled = false;
    $("refreshPreviewBtn").disabled = false;
    $("openPreviewBtn").disabled = false;
    refreshPreview();
}

let projectAssets = [];

async function loadProjectAssets() {
    if (!activeProject) return;

    const projectId = activeProject.id;
    $("assetStatus").textContent = "Loading project assets...";

    try {
        const result = await api(
            `/api/website-builder/assets/${encodeURIComponent(projectId)}`
        );

        if (!activeProject || activeProject.id !== projectId) return;

        projectAssets = Array.isArray(result.assets) ? result.assets : [];
        previewAssetUrls.clear();
        previewAssetCacheProjectId = projectId;
        renderAssetList();
        renderFileTree();

        $("assetUsage").textContent =
            `${projectAssets.length}/20 assets Ã‚Â· ${formatAssetSize(result.totalBytes)} / 2 MB used`;
        $("assetStatus").textContent =
            `${projectAssets.length} asset(s) available.`;
    } catch (error) {
        $("assetStatus").textContent = error.message;
    }
}

function formatAssetSize(bytes) {
    const value = Number(bytes || 0);
    return value < 1024
        ? `${value} B`
        : `${(value / 1024).toFixed(1)} KB`;
}

async function renderAssetList() {
    const container = $("assetList");
    container.replaceChildren();

    if (!projectAssets.length) {
        const empty = document.createElement("p");
        empty.className = "asset-empty";
        empty.textContent = "No assets uploaded yet.";
        container.appendChild(empty);
        return;
    }

    const projectId = activeProject?.id;

    for (const asset of projectAssets) {
        const card = document.createElement("article");
        card.className = "asset-card";

        const preview = document.createElement("div");
        preview.className = "asset-preview";

        const isImage = String(asset.mimeType || "").startsWith("image/");
        if (isImage) {
            const image = document.createElement("img");
            image.alt = asset.name || "Uploaded image";
            image.loading = "lazy";
            preview.appendChild(image);

            const token = await currentUser.getIdToken();
            fetch(
                apiUrl(`/api/website-builder/assets/${encodeURIComponent(projectId)}/${encodeURIComponent(asset.id)}/content`),
                { headers: { Authorization: `Bearer ${token}` } }
            ).then(response => {
                if (!response.ok) throw new Error("Preview unavailable");
                return response.blob();
            }).then(blob => {
                if (activeProject?.id !== projectId || !card.isConnected) return;
                image.src = URL.createObjectURL(blob);
            }).catch(() => {
                image.alt = "Image preview unavailable";
            });
        } else {
            const type = document.createElement("span");
            type.textContent = String(asset.mimeType || "FILE").toUpperCase();
            type.className = "asset-meta";
            preview.appendChild(type);
        }

        const name = document.createElement("div");
        name.className = "asset-name";
        name.textContent = asset.name;

        const meta = document.createElement("div");
        meta.className = "asset-meta";
        meta.textContent = `${asset.mimeType} Ã‚Â· ${formatAssetSize(asset.size)}`;

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "button secondary";
        deleteButton.textContent = "Delete";
        deleteButton.addEventListener("click", () => deleteProjectAsset(asset));

        card.append(preview, name, meta, deleteButton);
        container.appendChild(card);
    }
}

async function uploadProjectAssets(files) {
    if (!activeProject || !files.length) return;

    const projectId = activeProject.id;
    const input = $("assetUploadInput");
    input.disabled = true;

    let uploaded = 0;

    try {
        for (const file of files) {
            if (file.size > 350 * 1024) {
                throw new Error(`${file.name} exceeds the 350 KB per-file limit.`);
            }

            $("assetStatus").textContent =
                `Uploading ${file.name} (${formatAssetSize(file.size)})...`;

            const token = await currentUser.getIdToken();
            const formData = new FormData();
            formData.append("file", file);

            const response = await fetch(
                apiUrl(`/api/website-builder/assets/${encodeURIComponent(projectId)}`),
                {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}` },
                    body: formData
                }
            );

            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(result.message || `Upload failed (${response.status}).`);
            }

            uploaded++;
        }

        if (activeProject?.id !== projectId) return;

        await loadProjectAssets();
        $("assetStatus").textContent = `${uploaded} asset(s) uploaded successfully.`;
    } catch (error) {
        $("assetStatus").textContent =
            uploaded ? `${uploaded} uploaded. ${error.message}` : error.message;
        await loadProjectAssets();
    } finally {
        input.value = "";
        input.disabled = !activeProject;
    }
}

async function deleteProjectAsset(asset) {
    if (!activeProject || !asset) return;

    if (!window.confirm(`Delete "${asset.name}" from this project?`)) return;

    const projectId = activeProject.id;
    $("assetStatus").textContent = `Deleting ${asset.name}...`;

    try {
        await api(
            `/api/website-builder/assets/${encodeURIComponent(projectId)}/${encodeURIComponent(asset.id)}`,
            { method: "DELETE" }
        );

        if (activeProject?.id !== projectId) return;

        await loadProjectAssets();
        $("assetStatus").textContent = `${asset.name} deleted.`;
    } catch (error) {
        $("assetStatus").textContent = error.message;
    }
}
function setWorkspaceView(isOpen) {
    $("builderIntro").hidden = isOpen;
    $("createPanel").hidden = true;
    $("projectsHeading").hidden = isOpen;
    $("status").hidden = isOpen;
    $("projectsGrid").hidden = isOpen;
    $("editorPanel").hidden = !isOpen;
    document.body.classList.toggle("workspace-open", isOpen);
    fitWorkspace();

    if (isOpen) {
        window.scrollTo({ top: 0, behavior: "instant" });
    }
}
async function openProject(project) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    activeProject = project;
    $("editorTitle").textContent = project.name || "Website project";
    setWorkspaceView(true);
    $("websitePrompt").value = project.description || "";
    $("generationSummary").hidden = true;
    setSaveStatus("Loading saved website files...");
    resetWorkspaceUi();

    try {
        const [detail, saved] = await Promise.all([
            api(`/api/website-builder/projects/${encodeURIComponent(project.id)}`),
            api(`/api/website-builder/projects/${encodeURIComponent(project.id)}/files`)
        ]);
        activeProject = detail.project || project;
        await loadProjectAssets();
        $("websitePrompt").value = saved.prompt || activeProject.lastPrompt || activeProject.description || "";
        workingFiles = Array.isArray(saved.files) ? saved.files : [];
        workingFolders = new Set(Array.isArray(saved.folders) ? saved.folders : []);
        selectedTreePath = "";
        selectedTreeKind = "";
        isDirty = false;
        updateZipControls();
        resetTabs();
        renderFileSelector("index.html");
        rememberVersion();
        setLastSaved("Last Saved", workingFiles.length ? toDate(activeProject.updatedAt) : null);
        if (workingFiles.length) {
            refreshPreview();
            $("saveBtn").disabled = true;
            setSaveStatus(`${workingFiles.length} saved file(s) loaded.`);
        } else {
            $("websitePreview").srcdoc = "";
            $("saveBtn").disabled = true;
            $("refreshPreviewBtn").disabled = true;
            $("openPreviewBtn").disabled = true;
            setSaveStatus("No generated website saved yet. Enter a brief and generate.");
        }
    } catch (error) {
        setSaveStatus(error.message);
    }
}

let isGenerating = false;

function setGenerateButtonsDisabled(disabled) {
    ["generateBtn", "applyEditBtn", "applyEditAltBtn"].forEach(id => $(id).disabled = disabled);
}

async function provisionPreviewAdminIfPresent() {
    const hasAdminPage = workingFiles.some(file => {
        const path = typeof file === "string"
            ? file
            : file?.path || file?.name || file?.filename || "";
        return String(path).replace(/\\/g, "/").toLowerCase().split("/").pop() === "admin.html";
    });

    if (!hasAdminPage || !activeProject?.id) return;

    const panel = document.createElement("div");
    panel.style.cssText = "margin-top:14px;padding:14px;border:1px solid #aaa;border-radius:8px;background:#f7f7f7;color:#111";
    panel.textContent = "Creating the website Admin account...";

    $("generationSummary").appendChild(panel);

    try {
        const result = await api(
            `/api/website-builder/preview-admin/${encodeURIComponent(activeProject.id)}/provision`,
            { method: "POST" }
        );

        panel.textContent = "";

        const heading = document.createElement("strong");
        heading.textContent = "Website Admin account";
        panel.appendChild(heading);

        const email = document.createElement("p");
        email.textContent = `Admin email: ${result.email || "Not returned"}`;
        panel.appendChild(email);

        if (result.created && result.temporaryPassword) {
            const warning = document.createElement("p");
            warning.textContent = "Save this temporary password now. It will not be shown again. The Admin must change it after first login.";
            panel.appendChild(warning);

            const password = document.createElement("code");
            password.textContent = result.temporaryPassword;
            password.style.cssText = "display:block;padding:10px;background:#fff;border:1px solid #ccc;overflow-wrap:anywhere";
            panel.appendChild(password);

            const copy = document.createElement("button");
            copy.type = "button";
            copy.textContent = "Copy temporary password";
            copy.style.cssText = "margin-top:10px;padding:8px 12px;cursor:pointer";
            copy.addEventListener("click", async () => {
                try {
                    await navigator.clipboard.writeText(result.temporaryPassword);
                    copy.textContent = "Copied";
                } catch {
                    copy.textContent = "Copy unavailable — select the password above";
                }
            });
            panel.appendChild(copy);
        } else {
            const note = document.createElement("p");
            note.textContent = result.created === false
                ? "An Admin account already exists. Its password cannot be displayed again."
                : "Admin account response received.";
            panel.appendChild(note);
        }
    } catch (error) {
        panel.textContent = `Admin account setup failed: ${error.message || "Unknown error"}`;
    }
}
async function runGeneration(input, button, idleText, busyText) {
    if (isGenerating) return;
    if (!activeProject) {
        setSaveStatus("Create or open a project first.");
        return;
    }
    const isEdit = input.id !== "websitePrompt";
    const prompt = input.value.trim();
    if (!prompt) {
        input.focus();
        setSaveStatus(isEdit ? "Describe the changes you want first." : "Describe the website before generating.");
        return;
    }
    if (isEdit && !workingFiles.length) {
        setSaveStatus("Generate or import a website before editing it.");
        return;
    }
    captureEditor();
    if (isDirty && !window.confirm("You have unsaved changes. The AI result will replace the files in the editor. Continue?")) {
        return;
    }

    isGenerating = true;
    setGenerateButtonsDisabled(true);
    setLabel(button, busyText);
    updateWorkState();
    setSaveStatus("AI is working on your request. This can take a little while.");
    setProvider("OpenAI Primary", "Generating...", false);
    try {
        const data = await api("/api/website-builder/generate", {
            method: "POST",
            body: JSON.stringify({
                projectId: activeProject.id,
                prompt,
                includeAuth: true,
                currentFiles: isEdit ? workingFiles.map(({ path, content }) => ({ path, content })) : undefined
            })
        });
        showGeneratedFiles(data.files || []);
        $("generationSummary").hidden = false;
        $("generationSummary").textContent =
            `${data.summary || "Website generated."} Provider: ${data.provider || "AI"}${data.model ? ` (${data.model})` : ""}. Review the preview, then press Apply & Save.`;
        setProvider(`${data.provider || "AI"} Active`, data.model || (/gemini/i.test(data.provider || "") ? "Powered by OpenAI" : "Last request succeeded"), true);
        await provisionPreviewAdminIfPresent();
        if (isEdit) $("editPrompt").value = $("editPromptAlt").value = "";
        setSaveStatus(`${workingFiles.length} file(s) generated. Changes are not saved yet.`);
    } catch (error) {
        setProvider("OpenAI Primary", "Last request failed.", false);
        setSaveStatus(error.message);
    } finally {
        isGenerating = false;
        setGenerateButtonsDisabled(false);
        setLabel(button, idleText);
        updateWorkState();
    }
}

function generateWebsite() {
    return runGeneration($("websitePrompt"), $("generateBtn"), "Generate Website", "Generating website...");
}

function applyAiEdit(inputId, buttonId) {
    return runGeneration($(inputId), $(buttonId), "Apply Changes", "Applying...");
}

async function saveWebsite() {
    if (!activeProject || !workingFiles.length || saveInProgress) return;

    captureEditor();
    clearTimeout(autosaveTimer);
    autosaveTimer = null;

    const projectId = activeProject.id;
    const revisionAtStart = editRevision;
    const filesSnapshot = workingFiles.map(file => ({ ...file }));
    const foldersSnapshot = [...workingFolders];
    const button = $("saveBtn");
    let shouldResave = false;

    saveInProgress = true;
    setBusy(button, true, "Saving...", "Apply & Save");

    try {
        const data = await api(`/api/website-builder/projects/${encodeURIComponent(projectId)}/files`, {
            method: "PUT",
            body: JSON.stringify({ files: filesSnapshot, folders: foldersSnapshot })
        });

        if (activeProject?.id === projectId) {
            if (editRevision === revisionAtStart) {
                isDirty = false;
                updateZipControls();
                button.disabled = true;
                setSaveStatus(`Saved successfully Ã‚Â· ${data.fileCount} website file(s).`);
                setLastSaved("Last Saved", new Date());
                rememberVersion();
                renderEditorView();
                await loadProjects();
            } else {
                isDirty = true;
                updateZipControls();
                button.disabled = false;
                setSaveStatus("New edits detected Ã‚Â· saving latest changes...");
                shouldResave = true;
            }
        }
    } catch (error) {
        if (activeProject?.id === projectId) {
            setSaveStatus(error.message);
            button.disabled = false;
        }
    } finally {
        saveInProgress = false;
        setLabel(button, "Apply & Save");
        if (shouldResave) scheduleAutosave();
    }
}
function setZipStatus(message) {
    showToast($("zipStatus"), message);
}

function updateZipControls() {
    updateWorkState();
    $("zipUploadInput").disabled = !activeProject;
    $("exportZipBtn").disabled = !activeProject ||
        isDirty ||
        !workingFiles.some(file => file.path === "index.html");
}

async function importWebsiteZip(file) {
    if (!activeProject || !file) return;

    if (!/\.zip$/i.test(file.name)) {
        setZipStatus("Please select a ZIP file.");
        return;
    }

    const confirmed = window.confirm(
        "Importing this ZIP will replace all currently saved website files in this project. Continue?"
    );

    if (!confirmed) {
        $("zipUploadInput").value = "";
        return;
    }

    const input = $("zipUploadInput");
    input.disabled = true;
    setZipStatus(`Uploading ${file.name} Ã‚Â· ${(file.size / 1024).toFixed(2)} KB Ã‚Â· validating ZIP...`);

    try {
        const token = await currentUser.getIdToken();
        const formData = new FormData();
        formData.append("file", file);

        const response = await fetch(
            apiUrl(`/api/website-builder/zip/${encodeURIComponent(activeProject.id)}/import-zip`),
            {
                method: "POST",
                headers: { Authorization: `Bearer ${token}` },
                body: formData
            }
        );

        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(result.message || `Import failed (${response.status}).`);
        }

        const saved = await api(
            `/api/website-builder/projects/${encodeURIComponent(activeProject.id)}/files`
        );

        workingFiles = Array.isArray(saved.files) ? saved.files : [];
        workingFolders = new Set(Array.isArray(saved.folders) ? saved.folders : []);
        selectedTreePath = "";
        selectedTreeKind = "";
        isDirty = false;
        updateZipControls();
        resetTabs();
        renderFileSelector("index.html");
        setLastSaved("Last Saved", new Date());
        await loadProjectAssets();

        if (workingFiles.length) {
            refreshPreview();
            $("saveBtn").disabled = true;
            setSaveStatus(`${workingFiles.length} imported website file(s) loaded.`);
        }

        updateZipControls();
        setZipStatus(`Import successful Ã‚Â· ${result.fileCount} file(s) and ${result.assetCount || 0} asset(s) imported.`);
        await loadProjects();
    } catch (error) {
        setZipStatus(error.message);
    } finally {
        input.value = "";
        input.disabled = !activeProject;
    }
}

async function exportWebsiteZip() {
    if (!activeProject) return;

    if (isDirty) {
        setZipStatus("Save your latest changes before exporting.");
        return;
    }

    const button = $("exportZipBtn");
    setBusy(button, true, "Exporting...", "Export ZIP");

    try {
        const token = await currentUser.getIdToken();
        const response = await fetch(
            apiUrl(`/api/website-builder/zip/${encodeURIComponent(activeProject.id)}/export-zip`),
            {
                method: "GET",
                headers: { Authorization: `Bearer ${token}` }
            }
        );

        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || `Export failed (${response.status}).`);
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const safeName = String(activeProject.name || "website")
            .replace(/[^a-z0-9_-]+/gi, "-")
            .replace(/^-+|-+$/g, "") || "website";

        link.href = url;
        link.download = `${safeName}.zip`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        setZipStatus("ZIP export downloaded successfully.");
    } catch (error) {
        setZipStatus(error.message);
    } finally {
        updateZipControls();
        setLabel(button, "Export ZIP");
    }
}
async function openPreviewInNewTab() {
    captureEditor();

    // Open synchronously from the click handler to avoid popup blockers.
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
        setSaveStatus("Your browser blocked the preview tab. Allow pop-ups for this site and try again.");
        return;
    }

    try {
        tab.document.title = `${activeProject?.name || "Website"} Ã‚Â· Preview`;
        tab.document.body.replaceChildren();
        tab.document.body.style.cssText = "margin:0;min-height:100vh;background:#fff";
        const frame = tab.document.createElement("iframe");
        frame.title = "Sandboxed generated website preview";
        frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups");
        frame.style.cssText = "display:block;width:100%;height:100vh;border:0;background:#fff";
        tab.addEventListener("message", event => {
            if (tab.closed) return;
            handlePreviewMessage(event, frame);
        });
        const loading = tab.document.createElement("p");
        loading.textContent = "Loading website preview...";
        loading.style.cssText = "font:14px Arial;padding:24px";
        tab.document.body.appendChild(loading);

        await loadPreviewAssetUrls();
        const html = buildPreviewDocument(previewEntry());
        if (!html) {
            tab.close();
            return;
        }

        loading.remove();
        tab.document.body.appendChild(frame);
        frame.srcdoc = html;
        tab.opener = null;
    } catch (error) {
        if (!tab.closed) {
            tab.document.body.textContent = `Preview loading failed: ${error.message}`;
        }
        setSaveStatus(`Preview loading failed: ${error.message}`);
    }
}

// ---- Workspace UI: tabs, code highlighting, status, view controls ----
let openTabs = [];

function resetTabs() {
    collapsedFolders = new Set();
    openTabs = workingFiles.map(file => file.path)
        .sort((a, b) => Number(b === "index.html") - Number(a === "index.html"));
}

function renderTabs() {
    openTabs = openTabs.filter(path => getFile(path));
    if (selectedFilePath && !openTabs.includes(selectedFilePath)) openTabs.push(selectedFilePath);

    const bar = $("editorTabs");
    const scroll = bar.scrollLeft;
    bar.replaceChildren();

    openTabs.forEach(path => {
        const tab = document.createElement("div");
        tab.className = `tab${path === selectedFilePath ? " active" : ""}`;

        const open = document.createElement("button");
        open.type = "button";
        open.title = path;
        const name = document.createElement("span");
        name.textContent = path.split("/").pop();
        open.append(createTypeBadge(path), name);
        open.addEventListener("click", () => switchFile(path));
        tab.appendChild(open);

        if (path === selectedFilePath && openTabs.length > 1) {
            const close = document.createElement("button");
            close.type = "button";
            close.className = "tab-close";
            close.setAttribute("aria-label", `Close ${path}`);
            close.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-close"/></svg>';
            close.addEventListener("click", () => {
                const index = openTabs.indexOf(path);
                openTabs.splice(index, 1);
                switchFile(openTabs[Math.min(index, openTabs.length - 1)]);
            });
            tab.appendChild(close);
        }
        bar.appendChild(tab);
    });
    bar.scrollLeft = scroll;
}

const escapeHtml = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const token = (type, text) => `<span class="tk-${type}">${escapeHtml(text)}</span>`;

// Colours every match of `pattern`; text between matches stays plain (and escaped).
function paint(source, pattern, render) {
    let output = "";
    let last = 0;
    for (const match of source.matchAll(pattern)) {
        output += escapeHtml(source.slice(last, match.index)) + render(match);
        last = match.index + match[0].length;
    }
    return output + escapeHtml(source.slice(last));
}

function highlightCss(source) {
    return paint(source,
        /(\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(#[0-9a-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:%|[a-z]+\b)?)|(@[\w-]+)|([\w-]+(?=\s*:[^{}\n]*(?:;|\}|$)))|([.#]?[A-Za-z_][\w-]*(?=[^{};]*\{))/gm,
        m => token(["com", "str", "num", "key", "attr", "tag"][m.slice(1).findIndex(group => group !== undefined)], m[0]));
}

function highlightJs(source) {
    return paint(source,
        /(\/\*[\s\S]*?(?:\*\/|$)|\/\/.*)|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?)|\b(const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|export|from|default|async|await|try|catch|finally|throw|typeof|instanceof|this|true|false|null|undefined)\b|\b(\d+(?:\.\d+)?)\b|([A-Za-z_$][\w$]*(?=\())/g,
        m => token(["com", "str", "key", "num", "fn"][m.slice(1).findIndex(group => group !== undefined)], m[0]));
}

function highlightTag(tag) {
    const head = /^<\/?[^\s\/>]*/.exec(tag)[0];
    return token("tag", head) + paint(tag.slice(head.length),
        /("[^"]*"?|'[^']*'?)|([^\s=\/>"']+)|(\/?>)/g,
        m => token(m[1] !== undefined ? "str" : m[2] !== undefined ? "attr" : "tag", m[0]));
}

function highlightHtml(source) {
    return paint(source,
        /(<!--[\s\S]*?(?:-->|$))|(<(script|style)\b(?:"[^"]*"|'[^']*'|[^'">])*>)([\s\S]*?)(?=<\/\3|$)|(<\/?[A-Za-z!](?:"[^"]*"|'[^']*'|[^'"<>])*>?)/gi,
        m => {
            if (m[1]) return token("com", m[1]);
            if (m[2]) return highlightTag(m[2]) + (m[3].toLowerCase() === "style" ? highlightCss(m[4]) : highlightJs(m[4]));
            return highlightTag(m[5]);
        });
}

function updateCursorPosition() {
    const editor = $("fileEditor");
    const before = editor.value.slice(0, editor.selectionStart).split("\n");
    $("cursorPos").textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}`;
}

function syncEditorScroll() {
    const editor = $("fileEditor");
    $("highlight").style.transform = `translateY(${-editor.scrollTop}px)`;
    $("lineNumbers").style.transform = `translateY(${-editor.scrollTop}px)`;
}

// Wrapped lines take more than one row, so each line number gets its line's measured height.
function layoutLineNumbers(source) {
    const width = `${$("fileEditor").clientWidth}px`;
    const mirror = $("lineMirror");
    $("highlight").style.width = mirror.style.width = width;
    mirror.replaceChildren(...source.split("\n").map(line => {
        const row = document.createElement("div");
        row.textContent = line || " ";
        return row;
    }));
    const heights = Array.from(mirror.children, row => parseFloat(getComputedStyle(row).height));
    mirror.replaceChildren();
    $("lineNumbers").replaceChildren(...heights.map((height, index) => {
        const number = document.createElement("div");
        number.style.height = `${height}px`;
        number.textContent = index + 1;
        return number;
    }));
}

function renderEditorView() {
    const source = $("fileEditor").value;
    const ext = fileExtension(selectedFilePath);
    const highlighters = { html: highlightHtml, htm: highlightHtml, svg: highlightHtml, css: highlightCss, js: highlightJs, json: highlightJs };
    // Very large files are shown without colours to keep typing responsive.
    const highlighter = source.length < 100000 && highlighters[ext];

    const painted = highlighter ? highlighter(source) : escapeHtml(source);
    const unit = /^( +)/m.exec(source);
    const size = unit ? Math.min(Math.max(unit[1].length, 2), 8) : 4;
    $("highlight").innerHTML = painted.replace(/^ +/gm, spaces =>
        spaces.replace(new RegExp(` {${size}}`, "g"), match => `<span class="guide">${match}</span>`)) + "\n ";
    layoutLineNumbers(source);

    const indent = /^( +|\t)/m.exec(source);
    $("indentInfo").textContent = indent && indent[1] === "\t" ? "Tabs" : `Spaces: ${indent ? Math.min(indent[1].length, 8) : 4}`;
    $("languageInfo").textContent = ext ? ext.toUpperCase() : "Text";

    updateCursorPosition();
    syncEditorScroll();
    renderTabs();
    updateWorkState();
}

function updateWorkState() {
    $("savedState").textContent = isDirty ? "Unsaved" : "Saved";
    $("savedState").classList.toggle("dirty", isDirty);
    $("workState").textContent = isGenerating ? "Working..." : isDirty ? "Unsaved changes" : "Ready";
    $("workState").className = `work-state${isGenerating ? " busy" : isDirty ? " dirty" : ""}`;
}

function toDate(stamp) {
    if (!stamp) return null;
    const seconds = stamp._seconds ?? stamp.seconds;
    const date = seconds !== undefined ? new Date(Number(seconds) * 1000) : new Date(stamp);
    return Number.isNaN(date.getTime()) ? null : date;
}

function setLastSaved(label, date) {
    $("lastSaved").textContent = date
        ? `${label}: ${date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} \u2022 ${date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`
        : "Not saved yet";
}

// The workspace is drawn at the design size (1672px wide) and scaled to the window.
function fitWorkspace() {
    const wide = document.body.classList.contains("workspace-open") && window.innerWidth > 900;
    // Widths follow the design exactly; heights shrink (down to 80%) when the window is shorter.
    const scale = wide
        ? Math.min(1.4, window.innerWidth / 1672, window.innerHeight / 753)
        : 1;
    const height = window.innerHeight / scale;
    const root = document.documentElement.style;
    document.body.style.zoom = wide ? String(scale) : "";
    root.setProperty("--app-height", wide ? `${height}px` : "auto");
    root.setProperty("--v", wide ? String(Math.min(1, Math.max(0.8, height / 941))) : "1");
}

// Saved versions are kept in this browser's storage.
function versionKey() {
    return `aica-versions:${currentUser?.uid || currentUser?.email}:${activeProject?.id}`;
}

function readVersions() {
    try {
        const list = JSON.parse(localStorage.getItem(versionKey()));
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

function rememberVersion() {
    if (!activeProject || !workingFiles.length) return;
    const files = workingFiles.map(file => ({ path: file.path, content: file.content }));
    const folders = [...workingFolders];
    const list = readVersions();
    if (list.length && JSON.stringify(list[0].files) === JSON.stringify(files) && JSON.stringify(list[0].folders || []) === JSON.stringify(folders)) return;
    try {
        localStorage.setItem(versionKey(), JSON.stringify([{ at: Date.now(), files, folders }, ...list].slice(0, 10)));
    } catch {
        setSaveStatus("Browser storage is full, so this version was not added to history.");
    }
}

function restoreVersion(version) {
    captureEditor();
    if (!window.confirm("Replace the files in the editor with this version?")) return;
    workingFiles = version.files.map(file => ({ path: file.path, content: file.content }));
    workingFolders = new Set(Array.isArray(version.folders) ? version.folders : []);
    selectedTreePath = "";
    selectedTreeKind = "";
    resetTabs();
    renderFileSelector("index.html");
    markFileManagerDirty("Version restored. press Apply & Save to keep it.");
    refreshPreview();
    $("versionDialog").close();
}

function openVersionHistory() {
    const list = $("versionList");
    const versions = readVersions();
    list.replaceChildren(...versions.map(version => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = `${new Date(version.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} \u00B7 ${version.files.length} file(s)`;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button secondary";
        button.textContent = "Restore";
        button.addEventListener("click", () => restoreVersion(version));
        item.append(label, button);
        return item;
    }));
    if (!versions.length) {
        const empty = document.createElement("li");
        empty.textContent = "No saved versions yet. A version is added each time you save.";
        list.appendChild(empty);
    }
    $("versionDialog").showModal();
}

function setView(view) {
    $("editorPanel").dataset.view = view;
    $("codeViewBtn").setAttribute("aria-pressed", String(view === "code"));
    $("splitViewBtn").setAttribute("aria-pressed", String(view === "split"));
}

function setAiEditOpen(open) {
    $("aiEditBody").hidden = !open;
    $("aiEditToggle").setAttribute("aria-expanded", String(open));
}

function setAssistantOpen(open) {
    $("assistant").hidden = !open;
    $("showAssistantBtn").hidden = open;
}

function setMinimized(minimized) {
    setAssistantOpen(!minimized);
    setAiEditOpen(!minimized);
    $("minimizeBtn").setAttribute("aria-pressed", String(minimized));
    setLabel($("minimizeBtn"), minimized ? "Restore" : "Minimize");
}

function setAssistantMode(mode) {
    $("generatePane").hidden = mode !== "generate";
    $("editPane").hidden = mode !== "edit";
    $("generateTab").setAttribute("aria-selected", String(mode === "generate"));
    $("editTab").setAttribute("aria-selected", String(mode === "edit"));
}

function resetWorkspaceUi() {
    $("editPrompt").value = $("editPromptAlt").value = "";
    $("zipStatus").textContent = "";
    setProvider("OpenAI Primary", "Powered by OpenAI", false);
    setLastSaved("", null);
    setView("code");
    setMinimized(false);
    setAssistantMode("generate");
}

window.addEventListener("resize", fitWorkspace);
new ResizeObserver(() => {
    layoutLineNumbers($("fileEditor").value);
    syncEditorScroll();
}).observe($("fileEditor"));
$("versionBtn").addEventListener("click", openVersionHistory);
$("closeVersionsBtn").addEventListener("click", () => $("versionDialog").close());
$("fileEditor").addEventListener("scroll", syncEditorScroll);
["keyup", "click", "select", "focus"].forEach(type => $("fileEditor").addEventListener(type, updateCursorPosition));
$("addFileBtn").addEventListener("click", createBuilderFile);
$("addTabBtn").addEventListener("click", createBuilderFile);
$("codeViewBtn").addEventListener("click", () => setView("code"));
$("splitViewBtn").addEventListener("click", () => setView("split"));
$("fullScreenBtn").addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => setSaveStatus("Full screen is not available in this browser."));
});
document.addEventListener("fullscreenchange", () => {
    const active = Boolean(document.fullscreenElement);
    $("fullScreenBtn").setAttribute("aria-pressed", String(active));
    setLabel($("fullScreenBtn"), active ? "Exit Full Screen" : "Full Screen");
});
$("minimizeBtn").addEventListener("click", () => setMinimized($("minimizeBtn").getAttribute("aria-pressed") !== "true"));
$("aiEditToggle").addEventListener("click", () => setAiEditOpen($("aiEditBody").hidden));
$("closeAssistantBtn").addEventListener("click", () => setAssistantOpen(false));
$("showAssistantBtn").addEventListener("click", () => setAssistantOpen(true));
$("generateTab").addEventListener("click", () => setAssistantMode("generate"));
$("editTab").addEventListener("click", () => setAssistantMode("edit"));
$("applyEditBtn").addEventListener("click", () => applyAiEdit("editPrompt", "applyEditBtn"));
$("applyEditAltBtn").addEventListener("click", () => applyAiEdit("editPromptAlt", "applyEditAltBtn"));
$("editPrompt").addEventListener("input", () => $("editPromptAlt").value = $("editPrompt").value);
$("editPromptAlt").addEventListener("input", () => $("editPrompt").value = $("editPromptAlt").value);
document.querySelectorAll("[data-prompt]").forEach(button => button.addEventListener("click", () => {
    const box = $("websitePrompt");
    const isPreset = Array.from(document.querySelectorAll("[data-prompt]")).some(item => item.dataset.prompt === box.value);
    if (box.value.trim() && !isPreset && !window.confirm("Replace the current description with this quick prompt?")) return;
    box.value = button.dataset.prompt;
    setAssistantMode("generate");
    box.focus();
}));
$("publishWebsiteBtn").addEventListener("click", async () => {
    if (!activeProject?.id) {
        setSaveStatus("Open a saved website project first.");
        return;
    }
    captureEditor();
    if (saveInProgress) {
        setSaveStatus("Save is already in progress. Please wait.");
        return;
    }
    if (!workingFiles.some(file => file.path === "index.html")) {
        setSaveStatus("Generate or import a website with index.html before publishing.");
        return;
    }
    if (isDirty) {
        setSaveStatus("Saving changes before publishing...");
        await saveWebsite();
    }
    if (saveInProgress || isDirty) {
        setSaveStatus("Save did not complete. Please resolve the save issue before publishing.");
        return;
    }
    setSaveStatus("Website changes are saved. Publishing is not connected yet because the Cloudflare Pages publish API is not configured.");
});
$("settingsBtn").addEventListener("click", () => {
    if (!activeProject) return;
    captureEditor();
    if (isDirty && !window.confirm("You have unsaved changes that will be lost. Open settings anyway?")) return;
    window.location.assign(`/website-builder/project.html?id=${encodeURIComponent(activeProject.id)}&settings=1`);
});
$("ownerAdminBtn").addEventListener("click", () => {
    if (!activeProject?.id) {
        setSaveStatus("Open a saved website project before accessing Owner Admin.");
        return;
    }
    const query = `?projectId=${encodeURIComponent(activeProject.id)}`;
    window.open(`/website-builder/owner-admin.html${query}`, "_blank", "noopener");
});
$("websiteAdminBtn").addEventListener("click", async () => {
    if (!activeProject || !workingFiles.some(file => /(^|\/)admin\.html$/i.test(file.path))) {
        window.alert("Open a website that has an admin.html file first.");
        return;
    }
    const url = `/api/website-builder/preview-admin/${encodeURIComponent(activeProject.id)}`;
    try {
        let result = await api(`${url}/provision`, { method: "POST" });
        if (!result.created) {
            if (!window.confirm("Website Admin is already active. Create a new temporary password? The old password will stop working.")) return;
            result = await api(`${url}/reset`, { method: "POST" });
        }
        window.prompt(`Admin email: ${result.email}\nCopy this temporary password (shown once), then log in on admin.html and set your own password.`, result.temporaryPassword);
    } catch (error) {
        window.alert(error.message);
    }
});
$("closeAssetsBtn").addEventListener("click", () => $("assetDialog").close());
$("helpBtn").addEventListener("click", () => $("helpDialog").showModal());
$("closeHelpBtn").addEventListener("click", () => $("helpDialog").close());
$("userMenuBtn").addEventListener("click", () => {
    const open = $("userMenuBtn").parentElement.classList.toggle("open");
    $("userMenuBtn").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", event => {
    const menu = $("userMenuBtn").parentElement;
    if (!menu.contains(event.target)) {
        menu.classList.remove("open");
        $("userMenuBtn").setAttribute("aria-expanded", "false");
    }
});

$("newProjectBtn").addEventListener("click", () => {
    $("createPanel").hidden = false;
    $("projectName").focus();
});
$("closeCreateBtn").addEventListener("click", () => $("createPanel").hidden = true);
$("closeEditorBtn").addEventListener("click", () => {
    captureEditor();
    setWorkspaceView(false);
});
$("refreshBtn").addEventListener("click", loadProjects);
$("backBtn").addEventListener("click", () => window.location.assign("/"));
$("generateBtn").addEventListener("click", generateWebsite);
$("saveBtn").addEventListener("click", saveWebsite);
$("refreshPreviewBtn").addEventListener("click", refreshPreview);
$("openPreviewBtn").addEventListener("click", openPreviewInNewTab);
$("assetUploadInput").addEventListener("change", event => {
    const files = Array.from(event.target.files || []);
    if (files.length) uploadProjectAssets(files);
});
$("zipUploadInput").addEventListener("change", event => {
    const file = event.target.files && event.target.files[0];
    if (file) importWebsiteZip(file);
});
$("exportZipBtn").addEventListener("click", exportWebsiteZip);
$("fileSelect").addEventListener("change", event => switchFile(event.target.value));
$("fileTree").addEventListener("click", event => {
    const item = event.target.closest("button[data-path]");
    if (item) selectTreeItem(item.dataset.path, item.dataset.kind);
});
$("newFileBtn").addEventListener("click", createBuilderFile);
$("newFolderBtn").addEventListener("click", createBuilderFolder);
$("renameFileBtn").addEventListener("click", renameBuilderItem);
$("duplicateFileBtn").addEventListener("click", duplicateBuilderFile);
$("moveFileBtn").addEventListener("click", moveBuilderItem);
$("deleteFileBtn").addEventListener("click", deleteBuilderItem);
$("fileEditor").addEventListener("input", () => {
    captureEditor();
    renderEditorView();
    schedulePreviewRefresh();
});

$("createForm").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("createSubmit");
    setBusy(button, true, "Creating...", "Create Project");
    try {
        const data = await api("/api/website-builder/projects", {
            method: "POST",
            body: JSON.stringify({
                name: $("projectName").value.trim(),
                description: $("projectDescription").value.trim()
            })
        });
        $("createForm").reset();
        $("createPanel").hidden = true;
        await loadProjects();
        if (data.project) await openProject(data.project);
    } catch (error) {
        setStatus(error.message, "error");
    } finally {
        setBusy(button, false, "Creating...", "Create Project");
    }
});

onAuthStateChanged(auth, user => {
    if (!user) {
        window.location.replace("/");
        return;
    }
    currentUser = user;
    $("userEmail").textContent = user.email || "Signed in";
    if (user.photoURL) {
        const photo = document.createElement("img");
        photo.src = user.photoURL;
        photo.alt = "";
        photo.referrerPolicy = "no-referrer";
        $("avatar").replaceChildren(photo);
    } else {
        $("avatar").textContent = (user.email || "A").charAt(0).toUpperCase();
    }
    loadProjects().then(async () => {
        const params = new URLSearchParams(window.location.search);
        const projectId = params.get("projectId");
        if (!projectId || !/^[a-f0-9-]{36}$/i.test(projectId)) return;
        try {
            const detail = await api(`/api/website-builder/projects/${encodeURIComponent(projectId)}`);
            if (detail.project) {
                await openProject(detail.project);
                if (params.get("focusPrompt") === "1") {
                    const target = $(workingFiles.length ? "editPrompt" : "websitePrompt");
                    target.scrollIntoView({ behavior: "smooth", block: "center" });
                    target.focus({ preventScroll: true });
                } else if (params.get("focusPreview") === "1") {
                    $("websitePreview").scrollIntoView({ behavior: "smooth", block: "center" });
                } else if (params.get("focusAssets") === "1") {
                    $("assetDialog").showModal();
                }
            }
        } catch (error) {
            setStatus(error.message, "error");
        }
    });
});















