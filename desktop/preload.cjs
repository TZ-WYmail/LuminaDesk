const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("luminaDesktop", {
  isDesktop: true,
  platform: process.platform,
  minimize: () => ipcRenderer.send("window:minimize"),
  close: () => ipcRenderer.send("window:close"),
  togglePin: () => ipcRenderer.invoke("window:toggle-pin"),
  toggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
  dragStart: (x, y) => ipcRenderer.send("window:drag-start", { x, y }),
  dragMove: (x, y) => ipcRenderer.send("window:drag-move", { x, y }),
  dragEnd: () => ipcRenderer.send("window:drag-end"),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
});
