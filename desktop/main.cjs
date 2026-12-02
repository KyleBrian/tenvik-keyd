const path = require("node:path");
const { app, BrowserWindow, shell } = require("electron");
const { autoUpdater } = require("electron-updater");

const appUrl = process.env.TENVIK_APP_URL || "https://v0-tenvikisup.vercel.app";
const parsedAppUrl = new URL(appUrl);

if (parsedAppUrl.protocol !== "https:" && parsedAppUrl.hostname !== "localhost") {
  throw new Error("TENVIK_APP_URL must use HTTPS outside localhost.");
}

const trustedOrigin = parsedAppUrl.origin;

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
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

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
        // Keep same-origin target=_blank links inside the existing app window.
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
      // Allow the retry link to attempt the hosted app again. If it fails,
      // did-fail-load can display the local fallback again.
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
      }
    } catch {
      // Local file pages and non-URL states are not trusted app pages.
    }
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

  autoUpdater.on("error", (error) => {
    console.error("Tenvik desktop update check failed:", error);
  });

  if (app.isPackaged && ["win32", "linux"].includes(process.platform)) {
    setTimeout(() => {
      void autoUpdater.checkForUpdatesAndNotify().catch((error) => {
        console.error("Tenvik desktop update check could not start:", error);
      });
    }, 5000);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
