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
  enterCompact: () => ipcRenderer.send("window:compact-start"),
  exitCompact: () => ipcRenderer.send("window:compact-end"),
  setCompactExpanded: (expanded) =>
    ipcRenderer.send("window:compact-expand", Boolean(expanded)),
  setClickThrough: (active) =>
    ipcRenderer.send("window:set-click-through", Boolean(active)),
  onGhostToggle: (callback) => {
    ipcRenderer.removeAllListeners("ghost:toggle");
    ipcRenderer.on("ghost:toggle", () => callback());
  },
  offGhostToggle: () => ipcRenderer.removeAllListeners("ghost:toggle"),
  copyText: (text) => ipcRenderer.invoke("clipboard:write", text),
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  startTelemetry: (meta) => ipcRenderer.invoke("telemetry:start", meta),
  pauseTelemetry: () => ipcRenderer.invoke("telemetry:pause"),
  resumeTelemetry: () => ipcRenderer.invoke("telemetry:resume"),
  snapshotTelemetry: () => ipcRenderer.invoke("telemetry:snapshot"),
  stopTelemetry: () => ipcRenderer.invoke("telemetry:stop"),
  onTelemetryTick: (callback) => {
    ipcRenderer.removeAllListeners("telemetry:tick");
    ipcRenderer.on("telemetry:tick", (_event, payload) => callback(payload));
  },
  offTelemetryTick: () => ipcRenderer.removeAllListeners("telemetry:tick"),
  getRecovery: () => ipcRenderer.invoke("recovery:get"),
  clearRecovery: () => ipcRenderer.invoke("recovery:clear"),
  listSessions: () => ipcRenderer.invoke("data:list-sessions"),
  saveSession: (session) => ipcRenderer.invoke("data:save-session", session),
});
