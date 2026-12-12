const { contextBridge, ipcRenderer } = require("electron");

// The window can now hold the hosted sign-in page, which is a different
// origin. Its scripts must not see the desktop bridge, so the bridge is only
// published on the platform's own origin. The main process passes that origin
// in, because the page cannot be trusted to declare it.
const trustedOriginArgument = process.argv.find((argument) =>
  argument.startsWith("--tenvik-trusted-origin="),
);
const trustedOrigin = trustedOriginArgument
  ? trustedOriginArgument.slice("--tenvik-trusted-origin=".length)
  : null;

const currentLocation = globalThis.location;
const isPlatformPage =
  !trustedOrigin ||
  currentLocation?.protocol === "file:" ||
  currentLocation?.origin === trustedOrigin;

if (isPlatformPage) {
  contextBridge.exposeInMainWorld("tenvikDesktop", {
    startNativeLogin: (mode = "login", selectAccount = false) => ipcRenderer.send("tenvik:native-login", mode, selectAccount),
    getSiteRuntimeStatus: () => ipcRenderer.invoke("tenvik:site-runtime-status"),
    openSetupBroker: () => ipcRenderer.invoke("tenvik:open-setup-broker"),
    onNativeLoginError: (callback) => {
      const handler = (_event, message) => callback(String(message || "Native sign-in failed."));
      ipcRenderer.on("tenvik:native-login-error", handler);
      return () => ipcRenderer.removeListener("tenvik:native-login-error", handler);
    },
    checkForUpdates: () => ipcRenderer.send("tenvik:update-check"),
    downloadUpdate: () => ipcRenderer.send("tenvik:update-download"),
    installUpdate: () => ipcRenderer.send("tenvik:update-install"),
  });
}
