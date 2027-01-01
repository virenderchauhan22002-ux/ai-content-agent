(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get("projectId") || "";
  const tokenKey = `aica_owner_admin_session_${projectId}`;
  const host = window.location.hostname;
  const apiOrigin = (host === "ai-content-agent-a9820.web.app" || host === "ai-content-agent-a9820.firebaseapp.com")
    ? "https://ai-content-agent-3hb3.onrender.com"
    : ((host === "localhost" || host === "127.0.0.1") && window.location.port === "5500")
      ? "http://127.0.0.1:3000"
      : window.location.origin;
  const apiUrl = path => new URL(path, apiOrigin).toString();
  const loginUrl = `/website-builder/owner-admin.html?projectId=${encodeURIComponent(projectId)}`;

  const state = {
    email: "",
    collection: "",
    records: [],
    editingId: null,
    loading: false
  };

  function getToken() {
    return sessionStorage.getItem(tokenKey) || "";
  }

  function clearToken() {
    sessionStorage.removeItem(tokenKey);
  }

  function validProjectId(value) {
    return /^[a-f0-9-]{36}$/i.test(value);
  }

  function validCollectionName(value) {
    return /^[a-z][a-z0-9_-]{0,47}$/.test(value);
  }

  function showMessage(message, isError = false) {
    const element = $("statusMessage");
    element.textContent = message;
    element.hidden = !message;
    element.style.borderColor = isError ? "#d99" : "";
    element.style.color = isError ? "#922" : "";
  }

  async function api(path, options = {}) {
    const token = getToken();

    if (!token) {
      window.location.replace(loginUrl);
      throw new Error("Your session has expired. Please sign in again.");
    }

    const response = await fetch(
      apiUrl(`/api/website-builder/owner-admin/${encodeURIComponent(projectId)}${path}`),
      {
        ...options,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(options.headers || {})
        }
      }
    );

    let result = {};

    try {
      result = await response.json();
    } catch {
      throw new Error("The server returned an invalid response.");
    }

    if (response.status === 401 || response.status === 403) {
      clearToken();
      window.location.replace(loginUrl);
      throw new Error(result.message || "Your session is no longer authorized.");
    }

    if (!response.ok || result.success === false) {
      throw new Error(result.message || `Request failed (${response.status}).`);
    }

    return result;
  }

  function showView(viewName) {
    const isData = viewName === "data";

    $("overviewView").hidden = isData;
    $("dataView").hidden = !isData;
    $("pageTitle").textContent = isData ? "Data Manager" : "Overview";

    document.querySelectorAll("[data-view]").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === viewName);
    });
  }

  function renderRecords() {
    const container = $("recordsContainer");
    const count = $("recordCount");

    count.textContent = `${state.records.length} record(s)`;

    if (!state.records.length) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No records found</h3>
          <p>This collection currently has no saved records.</p>
        </div>
      `;
      return;
    }

    container.replaceChildren();

    state.records.forEach((record) => {
      const row = document.createElement("article");
      row.className = "record-row";

      const info = document.createElement("div");
      info.className = "record-info";

      const id = document.createElement("div");
      id.className = "record-id";
      id.textContent = record.id;

      const preview = document.createElement("div");
      preview.className = "record-preview";

      try {
        preview.textContent = JSON.stringify(record.data || {});
      } catch {
        preview.textContent = "Record data";
      }

      info.append(id, preview);

      const actions = document.createElement("div");
      actions.className = "record-actions";

      const edit = document.createElement("button");
      edit.className = "small-button";
      edit.type = "button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => openEditor(record));

      const remove = document.createElement("button");
      remove.className = "small-button danger";
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => deleteRecord(record.id));

      actions.append(edit, remove);
      row.append(info, actions);
      container.append(row);
    });
  }

  async function loadCollection() {
    const collection = $("collectionName").value.trim();

    if (!validCollectionName(collection)) {
      showMessage(
        "Collection must start with a lowercase letter and contain only lowercase letters, numbers, underscores or hyphens (maximum 48 characters).",
        true
      );
      return;
    }

    if (state.loading) return;

    state.loading = true;
    $("loadCollectionButton").disabled = true;
    $("refreshButton").disabled = true;
    showMessage("Loading saved records...");

    try {
      const result = await api(
        `/data/${encodeURIComponent(collection)}`,
        { method: "GET" }
      );

      state.collection = collection;
      state.records = Array.isArray(result.records) ? result.records : [];

      $("collectionName").value = collection;
      $("recordsTitle").textContent = collection;
      $("createRecordButton").disabled = false;

      renderRecords();
      showMessage(`Loaded ${state.records.length} saved record(s).`);
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      state.loading = false;
      $("loadCollectionButton").disabled = false;
      $("refreshButton").disabled = false;
    }
  }

  function openEditor(record = null) {
    if (!state.collection) {
      showMessage("Load a collection first.", true);
      return;
    }

    state.editingId = record ? record.id : null;

    $("editorTitle").textContent = record ? "Edit record" : "Create record";
    $("recordJson").value = JSON.stringify(record ? record.data : {}, null, 2);
    $("editorError").textContent = "";
    $("recordEditor").hidden = false;
    $("recordJson").focus();

    $("recordEditor").scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  function validateData(data) {
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data)
    ) {
      throw new Error("Record must be a JSON object.");
    }

    const serialized = JSON.stringify(data);

    if (new TextEncoder().encode(serialized).length > 65536) {
      throw new Error("Record data exceeds the 64 KB limit.");
    }

    function inspect(value, depth = 0) {
      if (depth > 8) return false;

      if (Array.isArray(value)) {
        return value.length <= 500 &&
          value.every(item => inspect(item, depth + 1));
      }

      if (value && typeof value === "object") {
        return Object.entries(value).every(([key, item]) => {
          if (
            !key ||
            key.length > 128 ||
            ["__proto__", "prototype", "constructor"].includes(key)
          ) {
            return false;
          }

          return inspect(item, depth + 1);
        });
      }

      return value === null ||
        typeof value === "string" ||
        typeof value === "boolean" ||
        (typeof value === "number" && Number.isFinite(value));
    }

    if (!inspect(data)) {
      throw new Error("Record contains unsupported or unsafe values.");
    }

    return data;
  }

  async function saveRecord() {
    $("editorError").textContent = "";

    let data;

    try {
      data = validateData(JSON.parse($("recordJson").value));
    } catch (error) {
      $("editorError").textContent =
        error instanceof SyntaxError
          ? "Invalid JSON. Please correct the JSON syntax."
          : error.message;
      return;
    }

    const button = $("saveRecordButton");
    button.disabled = true;

    try {
      const editingId = state.editingId;

      if (editingId) {
        await api(
          `/data/${encodeURIComponent(state.collection)}/${encodeURIComponent(editingId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ data })
          }
        );
      } else {
        await api(
          `/data/${encodeURIComponent(state.collection)}`,
          {
            method: "POST",
            body: JSON.stringify({ data })
          }
        );
      }

      $("recordEditor").hidden = true;
      state.editingId = null;

      await loadCollection();
      showMessage(editingId ? "Record updated successfully." : "Record created successfully.");
    } catch (error) {
      $("editorError").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function deleteRecord(recordId) {
    const confirmed = window.confirm(
      `Permanently delete record "${recordId}" from "${state.collection}"? This cannot be undone.`
    );

    if (!confirmed) return;

    try {
      await api(
        `/data/${encodeURIComponent(state.collection)}/${encodeURIComponent(recordId)}`,
        { method: "DELETE" }
      );

      await loadCollection();

      if (state.records.some((record) => record.id === recordId)) {
        throw new Error("Delete verification failed: record still exists.");
      }

      showMessage("Record permanently deleted and absence verified.");
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  async function logout() {
    const button = $("logoutButton");
    button.disabled = true;

    try {
      await api("/logout", { method: "POST" });
    } catch (error) {
      console.warn("Owner Admin logout request:", error.message);
    } finally {
      clearToken();
      window.location.replace(loginUrl);
    }
  }

  async function initialize() {
    if (!validProjectId(projectId) || !getToken()) {
      clearToken();
      window.location.replace(loginUrl);
      return;
    }

    try {
      const session = await api("/session", { method: "GET" });

      if (session.mustChangePassword === true) {
        clearToken();
        window.location.replace(loginUrl);
        return;
      }

      state.email = session.email || "";

      $("accountEmail").textContent = state.email;
      $("overviewEmail").textContent = state.email;
      $("projectIdentifier").textContent = projectId;
      $("dataAccessStatus").textContent = "Authorized";

      showView("overview");
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => showView(button.dataset.view));
  });

  document.querySelectorAll("[data-open-view]").forEach((button) => {
    button.addEventListener("click", () => showView(button.dataset.openView));
  });

  $("loadCollectionButton").addEventListener("click", loadCollection);
  $("refreshButton").addEventListener("click", loadCollection);
  $("createRecordButton").addEventListener("click", () => openEditor());
  $("saveRecordButton").addEventListener("click", saveRecord);
  $("cancelEditorButton").addEventListener("click", () => {
    $("recordEditor").hidden = true;
    state.editingId = null;
  });
  $("logoutButton").addEventListener("click", logout);

  $("collectionName").addEventListener("keydown", (event) => {
    if (event.key === "Enter") loadCollection();
  });

  initialize();
})();
