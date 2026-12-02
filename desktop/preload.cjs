const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tenvikDesktop", {
  startNativeLogin: () => ipcRenderer.send("tenvik:native-login"),
  onNativeLoginError: (callback) => {
    const handler = (_event, message) => callback(String(message || "Native sign-in failed."));
    ipcRenderer.on("tenvik:native-login-error", handler);
    return () => ipcRenderer.removeListener("tenvik:native-login-error", handler);
  },
  checkForUpdates: () => ipcRenderer.send("tenvik:update-check"),
  downloadUpdate: () => ipcRenderer.send("tenvik:update-download"),
  installUpdate: () => ipcRenderer.send("tenvik:update-install"),
});
