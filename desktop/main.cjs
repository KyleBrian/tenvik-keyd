const path = require("node:path");
const { app, BrowserWindow, shell, ipcMain } = require("electron");
const { autoUpdater } = require("electron-updater");

const appUrl = process.env.TENVIK_APP_URL || "https://v0-tenvikisup.vercel.app";
const parsedAppUrl = new URL(appUrl);

if (parsedAppUrl.protocol !== "https:" && parsedAppUrl.hostname !== "localhost") {
  throw new Error("TENVIK_APP_URL must use HTTPS outside localhost.");
}

const trustedOrigin = parsedAppUrl.origin;
const updateCheckIntervalMs = 4 * 60 * 60 * 1000;
let mainWindow = null;
let updateCheckInProgress = false;
let updateDownloaded = false;
let lastUpdateStatus = null;
let updateInterval = null;

autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.allowPrerelease = false;

function publishUpdateStatus(status) {
  lastUpdateStatus = {
    currentVersion: app.getVersion(),
    ...status,
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tenvik:update-status", lastUpdateStatus);
  }
}

function getReleaseNotes(notes) {
  if (typeof notes === "string") return notes.slice(0, 5000);
  if (Array.isArray(notes)) {
    return notes
      .map((entry) => {
        if (typeof entry === "string") return entry;
        if (!entry || typeof entry !== "object") return "";
        const version = entry.version ? `Version ${entry.version}\n` : "";
        return `${version}${entry.note || ""}`;
      })
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 5000);
  }
  return "";
}

function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return false;
  }

  try {
    return new URL(event.sender.getURL()).origin === trustedOrigin;
  } catch {
    return false;
  }
}

async function checkForUpdates() {
  if (!app.isPackaged || !["win32", "linux"].includes(process.platform)) {
    publishUpdateStatus({
      status: "error",
      error: "Automatic desktop updates are available in installed Windows and Linux builds.",
    });
    return;
  }

  if (updateCheckInProgress) return;
  updateCheckInProgress = true;
  publishUpdateStatus({ status: "checking" });

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    updateCheckInProgress = false;
    publishUpdateStatus({
      status: "error",
      error: error instanceof Error ? error.message : "The update check failed.",
    });
  }
}

async function downloadUpdate() {
  if (!app.isPackaged || updateCheckInProgress || updateDownloaded) return;

  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    publishUpdateStatus({
      status: "error",
      error: error instanceof Error ? error.message : "The update download failed.",
    });
  }
}

autoUpdater.on("checking-for-update", () => {
  updateCheckInProgress = true;
  publishUpdateStatus({ status: "checking" });
});

autoUpdater.on("update-available", (info) => {
  updateCheckInProgress = false;
  updateDownloaded = false;
  publishUpdateStatus({
    status: "available",
    version: info.version,
    releaseNotes: getReleaseNotes(info.releaseNotes),
  });
});

autoUpdater.on("update-not-available", () => {
  updateCheckInProgress = false;
  publishUpdateStatus({
    status: "current",
    checkedAt: new Date().toISOString(),
  });
});

autoUpdater.on("download-progress", (progress) => {
  publishUpdateStatus({
    status: "downloading",
    version: lastUpdateStatus?.version,
    percent: progress.percent,
    bytesPerSecond: progress.bytesPerSecond,
  });
});

autoUpdater.on("update-downloaded", (info) => {
  updateCheckInProgress = false;
  updateDownloaded = true;
  publishUpdateStatus({
    status: "downloaded",
    version: info.version,
    releaseNotes: getReleaseNotes(info.releaseNotes),
  });
});

autoUpdater.on("error", (error) => {
  updateCheckInProgress = false;
  publishUpdateStatus({
    status: "error",
    error: error instanceof Error ? error.message : "The desktop update service reported an error.",
  });
  console.error("Tenvik desktop update error:", error);
});

ipcMain.handle("tenvik:get-version", (event) => {
  if (!isTrustedSender(event)) return null;
  return app.getVersion();
});

ipcMain.on("tenvik:update-check", (event) => {
  if (isTrustedSender(event)) void checkForUpdates();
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
      if (new URL(window.webContents.getURL()).origin === trustedOrigin) {
        showingOfflinePage = false;
        if (lastUpdateStatus) {
          window.webContents.send("tenvik:update-status", lastUpdateStatus);
        }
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
    setTimeout(() => void checkForUpdates(), 8000);
    updateInterval = setInterval(() => void checkForUpdates(), updateCheckIntervalMs);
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
