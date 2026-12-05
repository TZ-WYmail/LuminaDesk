const { app, BrowserWindow, Menu, ipcMain, clipboard, shell } = require("electron");
const path = require("node:path");

let mainWindow = null;
let dragState = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 860,
    minWidth: 980,
    minHeight: 720,
    show: false,
    frame: false,
    backgroundColor: "#06121a",
    title: "澄镜专注 · LuminaDesk",
    icon: path.join(__dirname, "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, "..", "app", "dist", "index.html"), {
    query: { app: "1" },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

ipcMain.on("window:minimize", () => mainWindow?.minimize());
ipcMain.on("window:close", () => mainWindow?.close());

ipcMain.on("window:drag-start", (_event, point) => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  const [wx, wy] = mainWindow.getPosition();
  dragState = { x: Number(point.x), y: Number(point.y), wx, wy };
});

ipcMain.on("window:drag-move", (_event, point) => {
  if (!mainWindow || !dragState) return;
  const nx = Math.round(dragState.wx + Number(point.x) - dragState.x);
  const ny = Math.round(dragState.wy + Number(point.y) - dragState.y);
  mainWindow.setPosition(nx, ny);
});

ipcMain.on("window:drag-end", () => {
  dragState = null;
});

ipcMain.handle("window:toggle-pin", () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isAlwaysOnTop();
  mainWindow.setAlwaysOnTop(next);
  return next;
});

ipcMain.handle("window:toggle-maximize", () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});

ipcMain.handle("clipboard:write", (_event, text) => {
  clipboard.writeText(String(text ?? ""));
  return true;
});
