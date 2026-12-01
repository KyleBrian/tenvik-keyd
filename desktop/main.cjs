const { app, BrowserWindow, shell } = require("electron");
const { autoUpdater } = require("electron-updater");

const appUrl = process.env.TENVIK_APP_URL || "https://tenvik.co.ke";
const parsedAppUrl = new URL(appUrl);

if (parsedAppUrl.protocol !== "https:" && parsedAppUrl.hostname !== "localhost") {
  throw new Error("TENVIK_APP_URL must use HTTPS outside localhost.");
}

const trustedOrigin = parsedAppUrl.origin;

function openExternalIfSafe(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === "https:") void shell.openExternal(url.toString());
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
    backgroundColor: "#f7f7f5",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternalIfSafe(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, targetUrl) => {
    if (new URL(targetUrl).origin !== trustedOrigin) {
      event.preventDefault();
      openExternalIfSafe(targetUrl);
    }
  });

  void window.loadURL(parsedAppUrl.toString());
}

app.whenReady().then(() => {
  createWindow();

  if (app.isPackaged && ["win32", "linux"].includes(process.platform)) {
    setTimeout(() => {
      void autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    }, 5000);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
