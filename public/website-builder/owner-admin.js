(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const projectId = params.get("projectId") || "";
  const host = window.location.hostname;
  const apiOrigin = (host === "ai-content-agent-a9820.web.app" || host === "ai-content-agent-a9820.firebaseapp.com")
    ? "https://ai-content-agent-3hb3.onrender.com"
    : ((host === "localhost" || host === "127.0.0.1") && window.location.port === "5500")
      ? "http://127.0.0.1:3000"
      : window.location.origin;
  const apiBase = `${apiOrigin}/api/website-builder/owner-admin/${encodeURIComponent(projectId)}`;

  const $ = (id) => document.getElementById(id);
  const loginPanel = $("loginPanel");
  const passwordPanel = $("passwordPanel");
  const statusMessage = $("statusMessage");

  const tokenKey = `aica_owner_admin_session_${projectId}`;

  function validProjectId(value) {
    return /^[a-f0-9-]{36}$/i.test(value);
  }

  function showMessage(message, success = false) {
    statusMessage.textContent = message;
    statusMessage.classList.toggle("success", success);
  }

  function showLogin() {
    loginPanel.hidden = false;
    passwordPanel.hidden = true;
    $("pageIntro").textContent = "Sign in to manage your website.";
  }

  function showPasswordChange() {
    loginPanel.hidden = true;
    passwordPanel.hidden = false;
    $("pageIntro").textContent = "Secure your administrator account.";
    $("newPassword").focus();
  }

  function getToken() {
    return sessionStorage.getItem(tokenKey) || "";
  }

  function saveToken(token) {
    sessionStorage.setItem(tokenKey, token);
  }

  function clearToken() {
    sessionStorage.removeItem(tokenKey);
  }

  async function request(path, options = {}) {
    const headers = {
      "Content-Type": "application/json",
      ...(options.headers || {})
    };

    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      headers,
      credentials: "same-origin"
    });

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The server returned an invalid response.");
    }

    if (!response.ok || result.success !== true) {
      if (response.status === 401 && path !== "/login") {
        clearToken();
        showLogin();
      }
      throw new Error(result.message || "The request could not be completed.");
    }

    return result;
  }

  async function verifyExistingSession() {
    if (!getToken()) {
      showLogin();
      return;
    }

    try {
      const result = await request("/session", { method: "GET" });
      $("email").value = result.email || "";

      if (result.mustChangePassword === true) {
        showPasswordChange();
        showMessage("Please set a new password to continue.");
      } else {
        window.location.replace(
          `/website-builder/owner-admin-dashboard.html?projectId=${encodeURIComponent(projectId)}`
        );
      }
    } catch (error) {
      clearToken();
      showLogin();
      showMessage(error.message || "Please sign in again.");
    }
  }

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    const button = $("loginButton");
    button.disabled = true;
    showMessage("Signing in...");

    try {
      const result = await request("/login", {
        method: "POST",
        body: JSON.stringify({
          email: $("email").value.trim(),
          password: $("password").value
        })
      });

      if (!result.sessionToken) {
        throw new Error("The server did not return a valid session.");
      }

      saveToken(result.sessionToken);
      $("password").value = "";
      $("email").value = result.email || $("email").value;

      if (result.mustChangePassword === true) {
        showPasswordChange();
        showMessage("First login detected. Set a new password to continue.");
      } else {
        window.location.replace(
          `/website-builder/owner-admin-dashboard.html?projectId=${encodeURIComponent(projectId)}`
        );
      }
    } catch (error) {
      showMessage(error.message || "Sign in failed.");
    } finally {
      button.disabled = false;
    }
  });

  $("passwordForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    const newPassword = $("newPassword").value;
    const confirmPassword = $("confirmPassword").value;

    if (newPassword.length < 12 || newPassword.length > 128) {
      showMessage("Password must contain 12 to 128 characters.");
      return;
    }

    if (newPassword !== confirmPassword) {
      showMessage("The passwords do not match.");
      return;
    }

    const button = $("changePasswordButton");
    button.disabled = true;
    showMessage("Updating your password...");

    try {
      await request("/change-password", {
        method: "POST",
        body: JSON.stringify({ newPassword })
      });

      $("newPassword").value = "";
      $("confirmPassword").value = "";
      showMessage("Password updated successfully. Opening Owner Admin...", true);

      window.location.replace(
        `/website-builder/owner-admin-dashboard.html?projectId=${encodeURIComponent(projectId)}`
      );
    } catch (error) {
      showMessage(error.message || "Password update failed.");
    } finally {
      button.disabled = false;
    }
  });

  if (!validProjectId(projectId)) {
    loginPanel.hidden = true;
    passwordPanel.hidden = true;
    showMessage("A valid website project ID is required.");
    return;
  }

  verifyExistingSession();
})();
