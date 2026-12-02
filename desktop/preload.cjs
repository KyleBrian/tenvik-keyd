const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tenvikDesktop", {
  getVersion: () => ipcRenderer.invoke("tenvik:get-version"),
  checkForUpdates: () => ipcRenderer.send("tenvik:update-check"),
  downloadUpdate: () => ipcRenderer.send("tenvik:update-download"),
  installUpdate: () => ipcRenderer.send("tenvik:update-install"),
  onUpdateStatus: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("tenvik:update-status", listener);
    return () => ipcRenderer.removeListener("tenvik:update-status", listener);
  },
});
