const { contextBridge, ipcRenderer } = require("electron");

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
