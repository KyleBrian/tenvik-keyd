const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { app, BrowserWindow, shell, ipcMain } = require("electron");
const { autoUpdater } = require("electron-updater");

const appUrl = process.env.TENVIK_APP_URL || "https://tenvik-keyd.vercel.app";
const parsedAppUrl = new URL(appUrl);

if (parsedAppUrl.protocol !== "https:" && parsedAppUrl.hostname !== "localhost") {
  throw new Error("TENVIK_APP_URL must use HTTPS outside localhost.");
}

const trustedOrigin = parsedAppUrl.origin;
const offlinePagePath = path.join(__dirname, "offline.html");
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

function renderUpdateCentre() {
  if (!mainWindow || mainWindow.isDestroyed() || !lastUpdateStatus) return;

  const state = JSON.stringify(lastUpdateStatus);
  const script = `(() => {
    const state = ${state};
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
    checking.hidden = state.status !== "checking";
    complete.hidden = state.status !== "downloaded";
    progress.hidden = state.status !== "downloading";
    progressFill.style.width = Math.max(0, Math.min(100, state.percent || 0)) + "%";
    progressFill.parentElement?.setAttribute("aria-valuenow", String(Math.round(Math.max(0, Math.min(100, state.percent || 0)))));
    checkButton.hidden = !["idle", "current", "error"].includes(state.status);
    checkButton.textContent = state.status === "error" ? "Try again" : "Check for updates";
    downloadButton.hidden = state.status !== "available";
    installButton.hidden = state.status !== "downloaded";
    dot.style.background = ["available", "downloaded", "error"].includes(state.status) ? "#f6c66b" : "#72e6bc";
    dot.classList.toggle("checking", state.status === "checking");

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

function friendlyUpdateError(error, fallback) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const message = raw.toLowerCase();

  if (
    message.includes("404") ||
    message.includes("latest.yml") ||
    message.includes("latest-linux.yml")
  ) {
    return "The stable desktop update metadata was not found. Check that a Windows or Linux desktop release—not an Android release—is marked as the latest GitHub release, then try again.";
  }

  if (
    message.includes("401") || message.includes("403") ||
    message.includes("authentication token") ||
    message.includes("not authorized")
  ) {
    return "GitHub refused access to the desktop update files. Confirm the desktop release is public and includes its updater metadata.";
  }

  if (/enotfound|econnreset|etimedout|network|internet|fetch failed/.test(message)) {
    return "Tenvik could not reach GitHub. Check your connection and try again.";
  }

  return raw.trim().slice(0, 500) || fallback;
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

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: "#090B0F",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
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
        query: { retryUrl: parsedAppUrl.toString() },
      })
      .catch((error) => {
        console.error("Unable to load the local Tenvik offline page:", error);
      });
  };

  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.origin === trustedOrigin) {
        showingOfflinePage = false;
        void window.loadURL(target.toString()).catch((error) => {
          console.error("Unable to navigate to an internal Tenvik page:", error);
          showOfflinePage();
        });
        return { action: "deny" };
      }
    } catch {
      // Unsupported window targets are denied below.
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

    if (target.origin === trustedOrigin) {
      showingOfflinePage = false;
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
    try {
      const loadedUrl = window.webContents.getURL();
      const loaded = new URL(loadedUrl);
      const isOfflinePage = loaded.protocol === "file:" && fileURLToPath(loaded) === offlinePagePath;
      if (isOfflinePage || loaded.origin === trustedOrigin) {
        showingOfflinePage = isOfflinePage;
        setTimeout(() => renderUpdateCentre(), 1200);
      }
    } catch {
      // Local file pages and non-URL states are not trusted app pages.
    }
  });

  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });

  void window.loadURL(parsedAppUrl.toString()).catch((error) => {
    console.error("Unable to load the Tenvik application:", error);
    showOfflinePage();
  });
}

app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId("ke.co.tenvik.desktop");
  }

  createWindow();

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
