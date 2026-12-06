const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  clipboard,
  shell,
  screen,
  globalShortcut,
  Tray,
  nativeImage,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { Telemetry } = require("./telemetry.cjs");
const { openStore } = require("./store.cjs");

const buildEnvironments = {
  development: {
    productName: "LuminaDesk Dev",
    folder: "LuminaDesk-Dev",
    database: "luminadesk-dev.sqlite",
    renderer: "dist-dev",
    ghostShortcut: "Alt+Shift+D",
  },
  staging: {
    productName: "LuminaDesk Staging",
    folder: "LuminaDesk-Staging",
    database: "luminadesk-staging.sqlite",
    renderer: "dist-staging",
    ghostShortcut: "Alt+Shift+S",
  },
  production: {
    productName: "LuminaDesk",
    folder: "LuminaDesk",
    database: "luminadesk.sqlite",
    renderer: "dist",
    ghostShortcut: "Alt+Shift+G",
  },
};
const environment = app.isPackaged
  ? (require("./package.json").luminaEnvironment ?? "production")
  : (process.env.LUMINA_ENV ?? "development");
if (!Object.hasOwn(buildEnvironments, environment)) {
  throw new Error(`Unknown LuminaDesk environment: ${environment}`);
}
const build = buildEnvironments[environment];
const productionMode =
  environment !== "development" || process.env.LUMINA_MODE === "production";
const windowTitle = `澄镜专注 · ${build.productName}`;
const userData = path.join(app.getPath("appData"), build.folder);
fs.mkdirSync(userData, { recursive: true });
app.setName(build.productName);
app.setPath("userData", userData);
app.setPath("sessionData", userData);
const telemetry = new Telemetry();
let store = null;
let telemetryTimer = null;
let recoveryTimer = null;
let sessionMeta = null;

let mainWindow = null;
let tray = null;
let dragState = null;
let compactState = null;
let isCompact = false;
let saveStateTimer = null;

const COMPACT_WIDTH = 520;
const COMPACT_HEIGHT = 240;
const COMPACT_EXPANDED_HEIGHT = 560;

function windowStatePath() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function recoveryPath() {
  return path.join(app.getPath("userData"), "session-recovery.json");
}

function writeRecoverySnapshot() {
  if (!productionMode || !telemetry.active) return;
  try {
    const payload = {
      version: 1,
      startedAt: telemetry.startTime || Date.now(),
      updatedAt: Date.now(),
      meta: sessionMeta ?? { scene: "writing", plannedSec: 1500 },
      summary: telemetry.buildSummary(),
    };
    fs.writeFileSync(recoveryPath(), JSON.stringify(payload), "utf8");
  } catch (error) {
    console.warn("Unable to write recovery snapshot:", error.message);
  }
}

function clearRecoverySnapshot() {
  try {
    fs.rmSync(recoveryPath(), { force: true });
  } catch {
    /* ignore */
  }
}

function readRecoverySnapshot() {
  try {
    const parsed = JSON.parse(fs.readFileSync(recoveryPath(), "utf8"));
    if (!parsed?.summary || Date.now() - parsed.updatedAt > 12 * 60 * 60 * 1000) {
      clearRecoverySnapshot();
      return null;
    }
    if ((parsed.summary.elapsedSec ?? 0) < 60) {
      clearRecoverySnapshot();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function loadWindowState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(windowStatePath(), "utf8"));
    if (!parsed?.bounds) return null;
    const bounds = parsed.bounds;
    if (
      ![bounds.x, bounds.y, bounds.width, bounds.height].every((n) =>
        Number.isFinite(n),
      )
    ) {
      return null;
    }
    return {
      bounds: {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.max(900, Math.round(bounds.width)),
        height: Math.max(620, Math.round(bounds.height)),
      },
      maximized: Boolean(parsed.maximized),
    };
  } catch {
    return null;
  }
}

function saveWindowState() {
  if (!mainWindow) return;
  try {
    const bounds =
      isCompact && compactState
        ? compactState.bounds
        : mainWindow.isMaximized()
          ? mainWindow.getNormalBounds()
          : mainWindow.getBounds();
    const payload = JSON.stringify({
      bounds,
      maximized: !isCompact && mainWindow.isMaximized(),
    });
    fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
    fs.writeFileSync(windowStatePath(), payload, "utf8");
  } catch (error) {
    console.warn("Unable to save window state:", error.message);
  }
}

function scheduleSaveWindowState() {
  if (isCompact) return;
  if (saveStateTimer) clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(() => {
    saveStateTimer = null;
    saveWindowState();
  }, 350);
}

function showMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  try {
    const image = nativeImage.createFromPath(
      path.join(__dirname, "assets", "tray.png"),
    );
    tray = new Tray(image);
    tray.setToolTip(windowTitle);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "显示澄镜专注", click: showMainWindow },
        { label: "隐藏窗口", click: () => mainWindow?.hide() },
        { type: "separator" },
        { label: "退出", click: () => app.quit() },
      ]),
    );
    tray.on("click", showMainWindow);
  } catch (error) {
    // GNOME without an AppIndicator extension has no tray host.
    console.warn("Tray unavailable:", error.message);
    tray = null;
  }
}

function createWindow() {
  const saved = loadWindowState();
  const area = screen.getPrimaryDisplay().workArea;
  const width = saved?.bounds.width ?? 1240;
  const height = saved?.bounds.height ?? 800;
  const x = saved?.bounds.x ?? Math.round(area.x + area.width - width - 24);
  const y = saved?.bounds.y ?? Math.round(area.y + 24);

  mainWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 900,
    minHeight: 620,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: true,
    title: windowTitle,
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
  const rendererPath = app.isPackaged
    ? path.join(process.resourcesPath, "renderer", "index.html")
    : path.join(__dirname, "..", "app", build.renderer, "index.html");
  mainWindow.loadFile(rendererPath, {
    query: { app: "1", mode: productionMode ? "production" : "review" },
  });

  mainWindow.once("ready-to-show", () => {
    if (saved?.maximized) mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on("move", scheduleSaveWindowState);
  mainWindow.on("resize", scheduleSaveWindowState);
  mainWindow.on("close", saveWindowState);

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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMainWindow);
  app.whenReady().then(async () => {
    try {
      store = await openStore(
        path.join(userData, build.database),
      );
    } catch (error) {
      console.warn("Unable to open session store:", error.message);
    }
    createWindow();
    createTray();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  });
}

app.on("before-quit", () => {
  saveWindowState();
  writeRecoverySnapshot();
  if (telemetryTimer) clearInterval(telemetryTimer);
  if (recoveryTimer) clearInterval(recoveryTimer);
  telemetry.stopHook();
  store?.close();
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
  let nx = Math.round(dragState.wx + Number(point.x) - dragState.x);
  let ny = Math.round(dragState.wy + Number(point.y) - dragState.y);
  if (isCompact) {
    const bounds = mainWindow.getBounds();
    const area = screen.getDisplayNearestPoint({ x: nx, y: ny }).workArea;
    nx = Math.min(Math.max(nx, area.x), area.x + area.width - bounds.width);
    ny = Math.min(Math.max(ny, area.y), area.y + area.height - bounds.height);
  }
  mainWindow.setPosition(nx, ny);
});

ipcMain.on("window:drag-end", () => {
  dragState = null;
  if (!mainWindow || !isCompact) return;
  const bounds = mainWindow.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  let x = bounds.x;
  let y = bounds.y;
  if (x < area.x + 18) x = area.x;
  else if (x + bounds.width > area.x + area.width - 18) {
    x = area.x + area.width - bounds.width;
  }
  if (y < area.y + 18) y = area.y;
  else if (y + bounds.height > area.y + area.height - 18) {
    y = area.y + area.height - bounds.height;
  }
  if (x !== bounds.x || y !== bounds.y) mainWindow.setPosition(x, y);
});

function enterCompact() {
  if (!mainWindow || isCompact) return;
  const bounds = mainWindow.getBounds();
  compactState = {
    bounds,
    maximized: mainWindow.isMaximized(),
    alwaysOnTop: mainWindow.isAlwaysOnTop(),
  };
  if (compactState.maximized) mainWindow.unmaximize();
  isCompact = true;
  mainWindow.setMinimumSize(380, 150);
  mainWindow.setResizable(false);
  mainWindow.setSkipTaskbar(true);
  mainWindow.setAlwaysOnTop(true, "floating");
  try {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    /* not supported on every Linux WM */
  }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  mainWindow.setBounds({
    x: area.x + area.width - COMPACT_WIDTH - 22,
    y: area.y + area.height - COMPACT_HEIGHT - 22,
    width: COMPACT_WIDTH,
    height: COMPACT_HEIGHT,
  });
  try {
    globalShortcut.register(build.ghostShortcut, () => {
      mainWindow?.webContents.send("ghost:toggle");
    });
  } catch {
    /* registration may fail if another app owns it */
  }
}

function exitCompact() {
  if (!mainWindow || !isCompact) return;
  isCompact = false;
  mainWindow.setIgnoreMouseEvents(false);
  try {
    mainWindow.setVisibleOnAllWorkspaces(false);
  } catch {
    /* ignore */
  }
  globalShortcut.unregister(build.ghostShortcut);
  mainWindow.setResizable(true);
  mainWindow.setMinimumSize(1000, 700);
  mainWindow.setSkipTaskbar(false);
  mainWindow.setAlwaysOnTop(Boolean(compactState?.alwaysOnTop));
  if (compactState?.bounds) mainWindow.setBounds(compactState.bounds);
  if (compactState?.maximized) mainWindow.maximize();
  compactState = null;
  scheduleSaveWindowState();
}

function setCompactExpanded(expanded) {
  if (!mainWindow || !isCompact) return;
  const bounds = mainWindow.getBounds();
  const height = expanded ? COMPACT_EXPANDED_HEIGHT : COMPACT_HEIGHT;
  const bottom = bounds.y + bounds.height;
  mainWindow.setBounds({
    x: bounds.x,
    y: bottom - height,
    width: COMPACT_WIDTH,
    height,
  });
}

ipcMain.on("window:compact-start", () => enterCompact());
ipcMain.on("window:compact-end", () => exitCompact());
ipcMain.on("window:compact-expand", (_event, expanded) =>
  setCompactExpanded(Boolean(expanded)),
);
ipcMain.on("window:set-click-through", (_event, active) => {
  if (!mainWindow || !isCompact) return;
  mainWindow.setIgnoreMouseEvents(Boolean(active), { forward: true });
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

ipcMain.handle("app:info", () => ({
  mode: productionMode ? "production" : "review",
  version: app.getVersion(),
  platform: process.platform,
}));

ipcMain.handle("telemetry:start", (_event, meta) => {
  if (telemetryTimer) clearInterval(telemetryTimer);
  if (recoveryTimer) clearInterval(recoveryTimer);
  clearRecoverySnapshot();
  sessionMeta = meta ?? null;
  const result = telemetry.startSession();
  if (result.ok) {
    telemetryTimer = setInterval(() => {
      mainWindow?.webContents.send("telemetry:tick", telemetry.snapshot());
    }, 1000);
    recoveryTimer = setInterval(writeRecoverySnapshot, 30_000);
  }
  return result;
});

ipcMain.handle("telemetry:pause", () => telemetry.pause());
ipcMain.handle("telemetry:resume", () => telemetry.resume());
ipcMain.handle("telemetry:snapshot", () => telemetry.snapshot());
ipcMain.handle("telemetry:stop", () => {
  if (telemetryTimer) clearInterval(telemetryTimer);
  if (recoveryTimer) clearInterval(recoveryTimer);
  telemetryTimer = null;
  recoveryTimer = null;
  const summary = telemetry.stop();
  clearRecoverySnapshot();
  sessionMeta = null;
  return summary;
});

ipcMain.handle("recovery:get", () => readRecoverySnapshot());
ipcMain.handle("recovery:clear", () => {
  clearRecoverySnapshot();
  return true;
});

ipcMain.handle("data:list-sessions", () => store?.listSessions() ?? []);
ipcMain.handle("data:save-session", (_event, session) => {
  if (!store) return false;
  store.saveSession(session);
  return true;
});

ipcMain.handle("clipboard:write", (_event, text) => {
  clipboard.writeText(String(text ?? ""));
  return true;
});
