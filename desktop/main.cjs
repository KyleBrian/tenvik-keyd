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
