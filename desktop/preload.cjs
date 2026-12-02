const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tenvikDesktop", {
  startNativeLogin: () => ipcRenderer.send("tenvik:native-login"),
  checkForUpdates: () => ipcRenderer.send("tenvik:update-check"),
  downloadUpdate: () => ipcRenderer.send("tenvik:update-download"),
  installUpdate: () => ipcRenderer.send("tenvik:update-install"),
});
