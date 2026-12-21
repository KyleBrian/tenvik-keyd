const fsSync = require("fs");
const path = require("node:path");
const fs = require("node:fs/promises");
const { randomBytes, createHash, randomUUID } = require("node:crypto");
const net = require("node:net");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const execFileAsync = promisify(execFile);
const { fileURLToPath } = require("node:url");
const { app, BrowserWindow, shell, ipcMain, safeStorage } = require("electron");
const { autoUpdater } = require("electron-updater");
const { friendlyUpdateError, getUpdateView } = require("./update-feedback.cjs");

// Packaged Electron apps have closed stdout/stderr pipes; writing to them throws
// EPIPE and crashes the main process. Swallow those errors.
process.stdout?.on?.("error", () => {});
process.stderr?.on?.("error", () => {});

const appUrl = process.env.TENVIK_APP_URL || "https://v0-tenvikisup.vercel.app";
const parsedAppUrl = new URL(appUrl);

if (parsedAppUrl.protocol !== "https:" && parsedAppUrl.hostname !== "localhost") {
  throw new Error("TENVIK_APP_URL must use HTTPS outside localhost.");
}

const trustedOrigin = parsedAppUrl.origin;

// The hosted sign-in page lives on a different origin. The window holds it
// instead of sending the operator to the system browser, so the main process
// asks the platform for that origin once and allows that one origin, and only
// that one, alongside its own.
let hostedAuthOrigin = null;

async function loadHostedAuthOrigin() {
  try {
    const response = await fetch(new URL("/api/auth/hosted-origin", trustedOrigin), {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return;
    const body = await response.json();
    const origin = new URL(String(body?.origin ?? "")).origin;
    if (origin.startsWith("https://") && origin !== trustedOrigin) {
      hostedAuthOrigin = origin;
    }
  } catch {
    // No hosted origin known: sign-in falls back to the system browser.
  }
}

function isSignInOrigin(target) {
  if (Boolean(hostedAuthOrigin) && target.origin === hostedAuthOrigin) return true;
  // Auth0's hosted page always lives on an auth0.com host. Allow it even
  // before the hosted-origin fetch resolves, so sign-in is never blocked.
  try {
    const url = target instanceof URL ? target : new URL(target);
    return url.protocol === "https:" && url.hostname.endsWith(".auth0.com");
  } catch {
    return false;
  }
}
const desktopEntryUrl = new URL("/desktop", trustedOrigin).toString();
const offlinePagePath = path.join(__dirname, "offline.html");
const nativeVerifierPath = path.join(app.getPath("userData"), "native-login.bin");
const gotSingleInstanceLock = app.requestSingleInstanceLock();
let pendingNativeSession = null;
let nativeCallbackInProgress = false;

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.setAsDefaultProtocolClient("tenvik");
}
const updateCheckIntervalMs = 4 * 60 * 60 * 1000;
let mainWindow = null;
let updateCheckInProgress = false;
let updateDownloaded = false;
let updateDownloadInProgress = false;
let manualUpdateCheck = false;
let lastUpdateStatus = { status: "idle" };
let updateInterval = null;

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.allowPrerelease = false;

function hasSecureNativeStorage() {
  if (!safeStorage.isEncryptionAvailable()) return false;

  // Electron's Linux basic_text backend is not protected by the user's
  // desktop keyring. Refuse native handoff rather than persist a verifier
  // encrypted with a predictable fallback key.
  if (
    process.platform === "linux" &&
    safeStorage.getSelectedStorageBackend?.() === "basic_text"
  ) {
    return false;
  }

  return true;
}

async function startNativeLogin(mode = "login", selectAccount = false) {
  if (mode !== "login" && mode !== "signup") {
    throw new Error("Unsupported native authentication mode.");
  }
  if (typeof selectAccount !== "boolean") {
    throw new Error("Unsupported native account-selection request.");
  }
  if (!hasSecureNativeStorage()) {
    throw new Error("Secure operating-system storage is unavailable. Use the browser sign-in instead.");
  }

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(32).toString("base64url");
  const pending = { verifier, state, createdAt: Date.now() };

  await fs.mkdir(path.dirname(nativeVerifierPath), { recursive: true });
  await fs.writeFile(nativeVerifierPath, safeStorage.encryptString(JSON.stringify(pending)), {
    mode: 0o600,
  });

  const loginUrl = new URL("/api/auth/native/start", trustedOrigin);
  loginUrl.searchParams.set("platform", "desktop");
  loginUrl.searchParams.set("challenge", challenge);
  loginUrl.searchParams.set("state", state);
  if (mode === "signup") loginUrl.searchParams.set("screen_hint", "signup");
  if (selectAccount) loginUrl.searchParams.set("prompt", "login");
  await shell.openExternal(loginUrl.toString());
}

async function handleNativeCallback(rawUrl) {
  let callback;
  try {
    callback = new URL(rawUrl);
  } catch {
    return;
  }

  if (
    callback.protocol !== "tenvik:" ||
    callback.hostname !== "auth" ||
    callback.pathname !== "/callback"
  ) {
    return;
  }

  const code = callback.searchParams.get("code");
  const state = callback.searchParams.get("state");
  if (!code || !state || !hasSecureNativeStorage() || nativeCallbackInProgress) {
    return;
  }
  nativeCallbackInProgress = true;

  let pending;
  try {
    const encrypted = await fs.readFile(nativeVerifierPath);
    pending = JSON.parse(safeStorage.decryptString(encrypted));
  } catch {
    nativeCallbackInProgress = false;
    return;
  }

  // Validate the callback before consuming the pending verifier. A stray
  // custom-scheme invocation must not cancel a legitimate login attempt.
  if (
    typeof pending.verifier !== "string" ||
    typeof pending.state !== "string" ||
    pending.state !== state ||
    !Number.isFinite(pending.createdAt) ||
    Date.now() - pending.createdAt > 10 * 60 * 1000
  ) {
    nativeCallbackInProgress = false;
    return;
  }

  try {
    await fs.unlink(nativeVerifierPath);
  } catch {
    nativeCallbackInProgress = false;
    return;
  }

  try {
    const response = await fetch(new URL("/api/auth/native/exchange", trustedOrigin), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, verifier: pending.verifier, state }),
    });
    if (!response.ok) throw new Error("The sign-in handoff expired. Start sign-in again.");

    const result = await response.json();
    if (
      typeof result.token !== "string" ||
      typeof result.expiresAt !== "string" ||
      typeof result.redirectTo !== "string" ||
      !result.redirectTo.startsWith("/") ||
      result.redirectTo.startsWith("//")
    ) {
      throw new Error("The sign-in service returned an invalid session.");
    }

    pendingNativeSession = result;
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
    } else {
      await applyNativeSession(mainWindow, result);
    }
  } catch (error) {
    const message = error && error.stack ? error.stack : String(error);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(
        "tenvik:native-login-error",
        `Tenvik could not complete sign-in: ${message.slice(0, 180)}`,
      );
    }
  } finally {
    nativeCallbackInProgress = false;
  }
}

async function applyNativeSession(window, result) {
  const expiresAt = new Date(result.expiresAt).getTime() / 1000;
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() / 1000) {
    throw new Error("The native sign-in session has expired.");
  }

  await window.webContents.session.cookies.set({
    url: trustedOrigin,
    name: "isp_session",
    value: result.token,
    path: "/",
    httpOnly: true,
    secure: parsedAppUrl.protocol === "https:",
    sameSite: "lax",
    expirationDate: expiresAt,
  });

  pendingNativeSession = null;
  await window.loadURL(new URL(result.redirectTo, trustedOrigin).toString());
}

function renderUpdateCentre() {
  if (!mainWindow || mainWindow.isDestroyed() || !lastUpdateStatus) return;

  const state = JSON.stringify(lastUpdateStatus);
  const view = JSON.stringify(getUpdateView(lastUpdateStatus));
  const script = `(() => {
    const state = ${state};
    const view = ${view};
    const rootId = "tenvik-desktop-update-centre";
    let root = document.getElementById(rootId);

    if (!root) {
      const style = document.createElement("style");
      style.textContent = [
        "#tenvik-desktop-update-centre { position:fixed; right:20px; bottom:20px; z-index:2147483000; font-family:Inter,ui-sans-serif,system-ui,sans-serif; color:#f5f7f5; }",
        "#tenvik-desktop-update-centre * { box-sizing:border-box; }",
        "#tenvik-desktop-update-centre button { cursor:pointer; font:inherit; }",
        "#tenvik-update-toggle { display:flex; align-items:center; gap:9px; border:1px solid rgba(255,255,255,.12); border-radius:999px; padding:10px 15px; background:#101713; color:#f5f7f5; box-shadow:0 12px 36px rgba(0,0,0,.28); font-size:12px; font-weight:700; }",
        "#tenvik-update-dot { width:8px; height:8px; border-radius:50%; background:#72e6bc; }",
        "#tenvik-update-panel { width:min(390px,calc(100vw - 40px)); margin-bottom:10px; overflow:hidden; border:1px solid rgba(255,255,255,.12); border-radius:17px; background:#101713; box-shadow:0 22px 60px rgba(0,0,0,.42); }",
        "#tenvik-update-panel[hidden] { display:none !important; }",
        "#tenvik-update-heading { display:flex; justify-content:space-between; align-items:flex-start; padding:15px 16px; border-bottom:1px solid rgba(255,255,255,.09); }",
        "#tenvik-update-heading strong { display:block; font-size:14px; }",
        "#tenvik-update-current { display:block; margin-top:4px; color:rgba(255,255,255,.48); font-size:11px; }",
        "#tenvik-update-close { border:0; background:transparent; color:rgba(255,255,255,.6); font-size:20px; line-height:1; padding:0 4px; }",
        "#tenvik-update-content { padding:16px; }",
        "#tenvik-update-title { margin:0; font-size:14px; font-weight:700; }",
        "#tenvik-update-description { margin:7px 0 0; color:rgba(255,255,255,.62); font-size:12px; line-height:1.6; }",
        "#tenvik-update-checking { display:flex; align-items:center; gap:9px; margin-top:13px; color:rgba(255,255,255,.7); font-size:11px; }",
        "#tenvik-update-checking[hidden], #tenvik-update-complete[hidden] { display:none !important; }",
        "#tenvik-update-spinner { width:14px; height:14px; flex:0 0 14px; border:2px solid rgba(114,230,188,.22); border-top-color:#72e6bc; border-radius:50%; animation:tenvik-update-spin .75s linear infinite; }",
        "#tenvik-update-complete { display:flex; align-items:center; gap:9px; margin-top:14px; padding:10px 11px; border:1px solid rgba(114,230,188,.2); border-radius:11px; background:rgba(114,230,188,.08); color:#a7f3d0; font-size:11px; font-weight:700; }",
        "#tenvik-update-checkmark { display:grid; width:23px; height:23px; place-items:center; border-radius:50%; background:#72e6bc; color:#07110d; font-size:14px; animation:tenvik-update-pop .35s cubic-bezier(.2,.8,.2,1) both; }",
        "#tenvik-update-dot.checking { animation:tenvik-update-pulse 1.2s ease-in-out infinite; }",
        "@keyframes tenvik-update-spin { to { transform:rotate(360deg); } }",
        "@keyframes tenvik-update-pop { from { transform:scale(.55); opacity:0; } to { transform:scale(1); opacity:1; } }",
        "@keyframes tenvik-update-pulse { 50% { opacity:.35; transform:scale(.8); } }",
        "@media (prefers-reduced-motion:reduce) { #tenvik-update-spinner, #tenvik-update-checkmark, #tenvik-update-dot.checking { animation:none; } }",
        "#tenvik-update-notes { max-height:112px; overflow:auto; margin-top:12px; padding:11px; border-radius:10px; background:rgba(255,255,255,.05); color:rgba(255,255,255,.68); white-space:pre-wrap; font-size:11px; line-height:1.6; }",
        "#tenvik-update-progress { height:7px; margin-top:14px; overflow:hidden; border-radius:99px; background:rgba(255,255,255,.12); }",
        "#tenvik-update-progress-fill { width:0; height:100%; border-radius:99px; background:#72e6bc; transition:width .2s ease; }",
        "#tenvik-update-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:15px; }",
        "#tenvik-update-actions button { border:1px solid rgba(255,255,255,.15); border-radius:10px; padding:9px 12px; background:transparent; color:#f5f7f5; font-size:11px; font-weight:700; }",
        "#tenvik-update-actions button.primary { border-color:#72e6bc; background:#72e6bc; color:#07110d; }",
        "#tenvik-update-actions button[hidden], #tenvik-update-notes[hidden], #tenvik-update-progress[hidden] { display:none !important; }",
        "@media (max-width:520px) { #tenvik-desktop-update-centre { right:12px; bottom:12px; } }"
      ].join("");
      document.head.appendChild(style);

      root = document.createElement("div");
      root.id = rootId;
      root.innerHTML = [
        '<section id="tenvik-update-panel" hidden role="status" aria-live="polite">',
        '<header id="tenvik-update-heading"><div><strong>Tenvik updates</strong><span id="tenvik-update-current"></span></div><button id="tenvik-update-close" type="button" aria-label="Close update centre">×</button></header>',
        '<div id="tenvik-update-content">',
        '<p id="tenvik-update-title">Keep Tenvik up to date</p>',
        '<p id="tenvik-update-description">Tenvik checks for updates automatically.</p>',
        '<div id="tenvik-update-checking" hidden><span id="tenvik-update-spinner" aria-hidden="true"></span><span>Checking the stable desktop release…</span></div>',
        '<div id="tenvik-update-complete" hidden><span id="tenvik-update-checkmark" aria-hidden="true">✓</span><span>Update downloaded and verified. Ready to install.</span></div>',
        '<pre id="tenvik-update-notes" hidden></pre>',
        '<div id="tenvik-update-progress" role="progressbar" aria-label="Update download progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden><div id="tenvik-update-progress-fill"></div></div>',
        '<div id="tenvik-update-actions">',
        '<button id="tenvik-update-check" type="button">Check for updates</button>',
        '<button id="tenvik-update-download" class="primary" type="button" hidden>Download update</button>',
        '<button id="tenvik-update-install" class="primary" type="button" hidden>Restart &amp; install</button>',
        '</div></div></section>',
        '<button id="tenvik-update-toggle" type="button"><span id="tenvik-update-dot"></span>Updates</button>'
      ].join("");
      document.body.appendChild(root);

      const panel = root.querySelector("#tenvik-update-panel");
      root.querySelector("#tenvik-update-toggle").addEventListener("click", () => {
        panel.hidden = !panel.hidden;
      });
      root.querySelector("#tenvik-update-close").addEventListener("click", () => { panel.hidden = true; });
      root.querySelector("#tenvik-update-check").addEventListener("click", () => window.tenvikDesktop?.checkForUpdates());
      root.querySelector("#tenvik-update-download").addEventListener("click", () => window.tenvikDesktop?.downloadUpdate());
      root.querySelector("#tenvik-update-install").addEventListener("click", () => window.tenvikDesktop?.installUpdate());
    }

    const panel = root.querySelector("#tenvik-update-panel");
    const title = root.querySelector("#tenvik-update-title");
    const description = root.querySelector("#tenvik-update-description");
    const notes = root.querySelector("#tenvik-update-notes");
    const checking = root.querySelector("#tenvik-update-checking");
    const complete = root.querySelector("#tenvik-update-complete");
    const progress = root.querySelector("#tenvik-update-progress");
    const progressFill = root.querySelector("#tenvik-update-progress-fill");
    const checkButton = root.querySelector("#tenvik-update-check");
    const downloadButton = root.querySelector("#tenvik-update-download");
    const installButton = root.querySelector("#tenvik-update-install");
    const dot = root.querySelector("#tenvik-update-dot");

    root.querySelector("#tenvik-update-current").textContent = state.currentVersion ? "Installed version " + state.currentVersion : "Desktop application";
    notes.textContent = state.releaseNotes || "";
    notes.hidden = !state.releaseNotes;
    checking.hidden = !view.checking;
    complete.hidden = !view.complete;
    progress.hidden = !view.downloading;
    progressFill.style.width = view.percent + "%";
    progressFill.parentElement?.setAttribute("aria-valuenow", String(view.percent));
    checkButton.hidden = !view.showCheckButton;
    checkButton.textContent = view.checkButtonLabel;
    downloadButton.hidden = !view.showDownloadButton;
    installButton.hidden = !view.showInstallButton;
    dot.style.background = view.warning ? "#f6c66b" : "#72e6bc";
    dot.classList.toggle("checking", view.checking);

    const messages = {
      idle: ["Keep Tenvik up to date", "Tenvik checks for new desktop versions automatically. You can also check manually."],
      checking: ["Checking for updates…", "Looking for the latest stable Tenvik release."],
      available: ["Version " + (state.version || "") + " is available", "Download the update now. Tenvik will keep running while it downloads."],
      downloading: ["Downloading version " + (state.version || ""), Math.round(state.percent || 0) + "% downloaded."],
      downloaded: ["Update ready to install", "Restart Tenvik to finish installing version " + (state.version || "") + "."],
      current: ["You're up to date", "You're running the latest desktop version."],
      error: ["We couldn't complete the update check", state.error || "Check your internet connection and try again."]
    };
    const message = messages[state.status] || messages.error;
    title.textContent = message[0];
    description.textContent = message[1];
    if (state.showPanel) panel.hidden = false;
  })();`;

  void mainWindow.webContents.executeJavaScript(script, true).catch((error) => {
    console.error("Unable to render Tenvik update centre:", error);
  });
}

function publishUpdateStatus(status) {
  lastUpdateStatus = {
    currentVersion: app.getVersion(),
    ...status,
  };
  renderUpdateCentre();
}

function getReleaseNotes(notes) {
  if (typeof notes === "string") return notes.slice(0, 5000);
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => {
        if (typeof entry === "string") return entry;
        if (!entry || typeof entry !== "object") return "";
        const version = entry.version ? "Version " + entry.version + ": " : "";
        return `${version}${entry.note || ""}`;
      })
      .filter(Boolean)
      .join("  ")
      .slice(0, 5000);
  }
  return "";
}

function isTrustedMainFrameSender(event) {
  if (!isTrustedSender(event)) return false;
  return event.senderFrame === event.sender.mainFrame;
}


async function openWindowsSetupBroker() {
  if (process.platform !== "win32") {
    throw new Error("The local setup assistant is available on Windows only.");
  }

  const programFiles = process.env.ProgramW6432 || process.env.ProgramFiles;
  if (!programFiles) throw new Error("The Windows Program Files directory could not be resolved.");

  const installRoot = path.resolve(programFiles, "Tenvik", "RouterConnector");
  const brokerPath = path.resolve(installRoot, "Tenvik.SetupBroker.exe");
  if (!brokerPath.startsWith(installRoot + path.sep)) {
    throw new Error("The setup assistant path is invalid.");
  }

  try {
    await fs.access(brokerPath);
  } catch {
    throw new Error("The Tenvik setup assistant is missing. Repair the Tenvik desktop installation and try again.");
  }

  // No credentials or user-controlled arguments cross this boundary. The
  // broker's embedded manifest requests UAC elevation and owns its own UI.
  const command = `Start-Process -FilePath '${brokerPath.replace(/'/g, "''")}' -Verb RunAs`;
  const encodedCommand = Buffer.from(command, "utf16le").toString("base64");
  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedCommand],
    { windowsHide: true, timeout: 15000 },
  );
}

function getSiteRuntimeStatus() {
  if (process.platform !== "win32") {
    return Promise.resolve(null);
  }

  const pipePath = "\\\\.\\pipe\\tenvik-site-runtime-v1";
  const requestId = randomUUID();
  const request = Buffer.from(JSON.stringify({
    protocolVersion: 1,
    requestId,
    operation: "runtime.getStatus",
    payload: {},
  }), "utf8");

  if (request.length < 1 || request.length > 64 * 1024) {
    return Promise.reject(new Error("The local site-runtime request is invalid."));
  }

  const frame = Buffer.allocUnsafe(4 + request.length);
  frame.writeInt32LE(request.length, 0);
  request.copy(frame, 4);

  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipePath);
    let received = Buffer.alloc(0);
    let expectedLength = null;
    let settled = false;

    const fail = (message) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(message));
    };

    socket.setTimeout(10000, () => fail("The Tenvik site service did not respond in time."));

    socket.once("connect", () => socket.write(frame));
    socket.on("data", (chunk) => {
      if (settled) return;
      received = Buffer.concat([received, chunk]);
      if (expectedLength === null && received.length >= 4) {
        expectedLength = received.readInt32LE(0);
        if (expectedLength < 1 || expectedLength > 64 * 1024) {
          fail("The Tenvik site service returned an invalid response.");
          return;
        }
      }
      if (expectedLength !== null && received.length >= expectedLength + 4) {
        try {
          const response = JSON.parse(received.subarray(4, expectedLength + 4).toString("utf8"));
          if (
            response.protocolVersion !== 1 ||
            response.requestId !== requestId ||
            typeof response.ok !== "boolean"
          ) {
            throw new Error("Invalid response envelope.");
          }
          if (!response.ok) {
            throw new Error(response.errorCode || "site_runtime_request_failed");
          }
          if (
            !response.data ||
            response.data.state !== "running" ||
            typeof response.data.configured !== "boolean" ||
            !Number.isInteger(response.data.routerCount) ||
            typeof response.data.managementEnrolled !== "boolean"
          ) {
            throw new Error("Invalid runtime status payload.");
          }
          settled = true;
          socket.end();
          resolve(response.data);
        } catch {
          fail("The Tenvik site service returned an invalid status response.");
        }
      }
    });
    socket.once("error", () => fail("The Tenvik site service is not available. Complete setup or start the service, then try again."));
    socket.once("end", () => {
      if (!settled) fail("The Tenvik site service closed the connection before responding.");
    });
  });
}

function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return false;
  }

  const senderUrl = event.sender.getURL();

  try {
    const sender = new URL(senderUrl);
    if (sender.protocol === "file:") {
      return fileURLToPath(sender) === offlinePagePath;
    }
    return sender.origin === trustedOrigin;
  } catch {
    return false;
  }
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged || !["win32", "linux"].includes(process.platform)) {
    publishUpdateStatus({
      status: "error",
      showPanel: manual,
      error: "Automatic desktop updates are available in installed Windows and Linux builds.",
    });
    return;
  }

  if (updateDownloaded || updateDownloadInProgress || updateCheckInProgress) {
    if (manual) publishUpdateStatus({ ...lastUpdateStatus, showPanel: true });
    return;
  }
  updateCheckInProgress = true;
  manualUpdateCheck = manual;
  publishUpdateStatus({ status: "checking", showPanel: manual });

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    updateCheckInProgress = false;
    publishUpdateStatus({
      status: "error",
      showPanel: manual,
      error: friendlyUpdateError(error, "The update check failed. Try again in a moment."),
    });
  }
}

async function downloadUpdate() {
  if (!app.isPackaged || updateCheckInProgress || updateDownloaded || updateDownloadInProgress) return;

  updateDownloadInProgress = true;
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    updateDownloadInProgress = false;
    publishUpdateStatus({
      status: "error",
      showPanel: true,
      error: friendlyUpdateError(error, "The update download failed. Try again in a moment."),
    });
  }
}

autoUpdater.on("checking-for-update", () => {
  updateCheckInProgress = true;
  publishUpdateStatus({ status: "checking", showPanel: manualUpdateCheck });
});

autoUpdater.on("update-available", (info) => {
  updateCheckInProgress = false;
  manualUpdateCheck = false;
  updateDownloaded = false;
  publishUpdateStatus({
    status: "available",
    showPanel: true,
    version: info.version,
    releaseNotes: getReleaseNotes(info.releaseNotes),
  });
});

autoUpdater.on("update-not-available", () => {
  updateCheckInProgress = false;
  const showPanel = manualUpdateCheck;
  manualUpdateCheck = false;
  publishUpdateStatus({
    status: "current",
    showPanel,
    checkedAt: new Date().toISOString(),
  });
});

autoUpdater.on("download-progress", (progress) => {
  updateDownloadInProgress = true;
  publishUpdateStatus({
    status: "downloading",
    showPanel: false,
    version: lastUpdateStatus?.version,
    percent: progress.percent,
    bytesPerSecond: progress.bytesPerSecond,
  });
});

autoUpdater.on("update-downloaded", (info) => {
  updateCheckInProgress = false;
  updateDownloadInProgress = false;
  updateDownloaded = true;
  publishUpdateStatus({
    status: "downloaded",
    showPanel: true,
    version: info.version,
    releaseNotes: getReleaseNotes(info.releaseNotes),
  });
});

autoUpdater.on("error", (error) => {
  updateCheckInProgress = false;
  const showPanel = manualUpdateCheck || updateDownloadInProgress;
  updateDownloadInProgress = false;
  publishUpdateStatus({
    status: "error",
    showPanel,
    error: friendlyUpdateError(error, "The desktop update service reported an error. Try again in a moment."),
  });
  manualUpdateCheck = false;
  console.error("Tenvik desktop update error:", error);
});

ipcMain.handle("tenvik:open-setup-broker", async (event) => {
  if (!isTrustedMainFrameSender(event)) {
    throw new Error("Untrusted Tenvik desktop IPC sender.");
  }
  await openWindowsSetupBroker();
  return { opened: true };
});

ipcMain.handle("tenvik:site-runtime-status", async (event) => {
  if (!isTrustedMainFrameSender(event)) {
    throw new Error("Untrusted Tenvik desktop IPC sender.");
  }
  return getSiteRuntimeStatus();
});

ipcMain.on("tenvik:native-login", (event, mode, selectAccount = false) => {
  if (isTrustedSender(event)) {
    void startNativeLogin(mode, selectAccount).catch((error) => {
      event.sender.send(
        "tenvik:native-login-error",
        error instanceof Error && error.message.includes("Secure operating-system storage")
          ? error.message
          : "Tenvik could not open the system browser. Please try again.",
      );
    });
  }
});

ipcMain.on("tenvik:update-check", (event) => {
  if (isTrustedSender(event)) void checkForUpdates(true);
});

ipcMain.on("tenvik:update-download", (event) => {
  if (isTrustedSender(event)) void downloadUpdate();
});

ipcMain.on("tenvik:update-install", (event) => {
  if (isTrustedSender(event) && updateDownloaded) {
    autoUpdater.quitAndInstall(false, true);
  }
});

function openExternalIfSafe(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (["https:", "mailto:", "tel:"].includes(url.protocol)) {
      void shell.openExternal(url.toString()).catch((error) => {
        console.error("Unable to open external link:", error);
      });
    }
  } catch {
    // Ignore malformed or unsupported navigation targets.
  }
}

/*
 * Sign-in recovery.
 *
 * Auth0 keeps the state of one sign-in attempt in a transaction cookie. When
 * that transaction has already been used, has expired, or the tenant's own
 * session cookie is gone, Auth0 answers with an error page — "Oops! Something
 * went wrong" / "couldn't find your session" — instead of the login form. The
 * operator cannot get past that page without clearing the app's cookies by
 * hand. So the app clears the stale transaction and opens sign-in again, once.
 */
let lastSignInUrl = new URL("/auth/login?returnTo=%2Fdesktop", trustedOrigin).toString();
let signInRecoveries = 0;

/**
 * True for the entry a sign-in starts from: the platform's own sign-in route,
 * or the hosted page it hands the operator to. The retry reopens whichever
 * one the operator actually used, so a sign-up attempt stays a sign-up.
 */
function isSignInEntry(target) {
  if (isSignInOrigin(target)) return true;
  return target.origin === trustedOrigin && target.pathname === "/auth/login";
}

const signInErrorText =
  /couldn.t find your session|something went wrong|invalid_request|state does not match/i;

async function clearSignInCookies(webSession) {
  let cookies = [];
  try {
    cookies = await webSession.cookies.get({});
  } catch {
    return;
  }

  for (const cookie of cookies) {
    const onAuth0 =
      cookie.domain === "auth0.com" || cookie.domain.endsWith(".auth0.com");
    const transactionCookie = cookie.name.startsWith("__txn_");
    if (!onAuth0 && !transactionCookie) continue;

    const host = cookie.domain.replace(/^\./, "");
    const url = `${cookie.secure ? "https" : "http"}://${host}${cookie.path || "/"}`;
    try {
      await webSession.cookies.remove(url, cookie.name);
    } catch {
      // A cookie that cannot be removed must not stop the retry.
    }
  }
}

async function recoverFailedSignIn(window, loaded) {
  if (window.isDestroyed()) return;

  let text = "";
  try {
    text = await window.webContents.executeJavaScript(
      "document.body ? document.body.innerText : ''",
      true,
    );
  } catch {
    return;
  }

  if (!signInErrorText.test(String(text))) return;

  // One automatic retry only, so a tenant that always fails cannot loop.
  if (signInRecoveries > 0) return;
  signInRecoveries += 1;

  try {
    fsSync.appendFileSync(
      path.join(app.getPath("userData"), "sign-in-debug.log"),
      `[${new Date().toISOString()}] url=${loaded.toString().slice(0, 200)} text=${String(text).replace(/\s+/g, " ").slice(0, 300)}\n`,
    );
  } catch {
    // The log is a convenience, not part of the flow.
  }

  await clearSignInCookies(window.webContents.session);
  if (window.isDestroyed()) return;
  await window.loadURL(lastSignInUrl).catch((error) => {
    console.error("Unable to restart sign-in:", error);
  });
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: "#090B0F",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      // The bridge is published only on the platform's own origin.
      additionalArguments: [`--tenvik-trusted-origin=${trustedOrigin}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = window;
  let showingOfflinePage = false;

  const showOfflinePage = () => {
    if (showingOfflinePage || window.isDestroyed()) return;
    showingOfflinePage = true;

    void window
      .loadFile(path.join(__dirname, "offline.html"), {
        query: { retryUrl: desktopEntryUrl },
      })
      .catch((error) => {
        console.error("Unable to load the local Tenvik offline page:", error);
      });
  };

  window.webContents.setWindowOpenHandler(({ url }) => {
    let target = null;
    try {
      target = new URL(url);
    } catch {
      openExternalIfSafe(url);
      return { action: "deny" };
    }

    const navigateInside = () => {
      showingOfflinePage = false;
      void window.loadURL(target.toString()).catch((error) => {
        console.error("Unable to navigate to an internal Tenvik page:", error);
        showOfflinePage();
      });
    };

    if (target.origin === trustedOrigin || isSignInOrigin(target)) {
      navigateInside();
      return { action: "deny" };
    }

    // The hosted sign-in origin may still be loading. Wait for it before
    // deciding, so a click that lands in this window is not bounced out to
    // the system browser.
    if (hostedAuthOrigin === null) {
      void loadHostedAuthOrigin().then(() => {
        if (window.isDestroyed()) return;
        if (isSignInOrigin(target)) navigateInside();
        else openExternalIfSafe(url);
      });
      return { action: "deny" };
    }

    openExternalIfSafe(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, targetUrl) => {
    let target;

    try {
      target = new URL(targetUrl);
    } catch {
      event.preventDefault();
      return;
    }

    if (target.protocol === "file:") {
      try {
        // Permit only the exact offline fallback bundled with this application.
        const requestedLocalPath = path.resolve(fileURLToPath(target));
        const bundledOfflinePath = path.resolve(offlinePagePath);
        if (requestedLocalPath === bundledOfflinePath) return;
        console.error("Blocked unexpected local Tenvik navigation:", {
          requestedLocalPath,
          bundledOfflinePath,
        });
      } catch (error) {
        console.error("Unable to resolve local navigation target:", error);
      }
      event.preventDefault();
      return;
    }

    if (target.origin === trustedOrigin || isSignInOrigin(target)) {
      showingOfflinePage = false;
      if (isSignInEntry(target)) lastSignInUrl = targetUrl;
      return;
    }

    // The hosted origin may still be loading when the operator clicks. Wait
    // for it instead of sending the click to the system browser, so sign-in
    // stays in this window.
    if (hostedAuthOrigin === null) {
      event.preventDefault();
      void loadHostedAuthOrigin().then(() => {
        if (window.isDestroyed()) return;
        if (isSignInOrigin(target)) {
          showingOfflinePage = false;
          void window.loadURL(targetUrl).catch((error) => {
            console.error("Unable to navigate to an internal Tenvik page:", error);
            showOfflinePage();
          });
        } else {
          openExternalIfSafe(targetUrl);
        }
      });
      return;
    }

    event.preventDefault();
    openExternalIfSafe(targetUrl);
  });

  window.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      console.error("Tenvik main-frame navigation failed:", errorCode, errorDescription);
      showOfflinePage();
    },
  );

  window.webContents.on("did-finish-load", () => {
    let loaded;
    try {
      loaded = new URL(window.webContents.getURL());
    } catch {
      return;
    }

    // Auth0 answers a used or expired sign-in transaction with an error page
    // instead of the login form. Clear the stale transaction and open the
    // sign-in again, so the operator is not left on a dead end.
    if (isSignInOrigin(loaded)) {
      void recoverFailedSignIn(window, loaded);
      return;
    }

    const isOfflinePage = loaded.protocol === "file:" && fileURLToPath(loaded) === offlinePagePath;
    if (isOfflinePage || loaded.origin === trustedOrigin) {
      showingOfflinePage = isOfflinePage;
      signInRecoveries = 0;
      setTimeout(() => renderUpdateCentre(), 1200);
    }
  });

  // Show the window only once its first frame has painted, so the operator
  // never sees the empty window colour while /desktop is still loading.
  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });

  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  void (async () => {
    try {
      if (pendingNativeSession) {
        await applyNativeSession(window, pendingNativeSession);
      } else {
        await window.loadURL(desktopEntryUrl);
      }
    } catch (error) {
      console.error("Unable to load the Tenvik application:", error);
      showOfflinePage();
    }
  })();
}

app.on("second-instance", (_event, commandLine) => {
  const callback = commandLine.find((argument) => argument.startsWith("tenvik://"));
  if (callback) void handleNativeCallback(callback);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  void handleNativeCallback(url);
});

app.whenReady().then(async () => {
  const initialCallback = process.argv.find((argument) => argument.startsWith("tenvik://"));
  if (initialCallback) void handleNativeCallback(initialCallback);

  if (process.platform === "win32") {
    app.setAppUserModelId("ke.co.tenvik.desktop");
  }

  // The window opens now. The hosted sign-in origin is only needed when the
  // operator reaches the secure page, so it is fetched alongside the first
  // page instead of holding the window back by up to five seconds.
  try { console.log("about to createWindow"); } catch(e){}
  void loadHostedAuthOrigin();
  createWindow();
  try { console.log("createWindow called"); } catch(e){}

  if (app.isPackaged && ["win32", "linux"].includes(process.platform)) {
    setTimeout(() => void checkForUpdates(false), 8000);
    updateInterval = setInterval(() => void checkForUpdates(false), updateCheckIntervalMs);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  if (updateInterval) clearInterval(updateInterval);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
