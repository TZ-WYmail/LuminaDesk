import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FocusConfig,
  OnFinish,
  RecapData,
  SceneId,
  Session,
  Settings,
  TodoItem,
  ViewState,
} from "./types";
import {
  applyThemeVars,
  buildRecapFromSession,
  buildYear,
  createLiveRecap,
  createSampleRecap,
  createSessionFromRecap,
  DEFAULT_CONFIG,
  DEFAULT_SETTINGS,
  dateKey,
  formatDateCN,
  mergeSessions,
  readStoredSettings,
  SETTINGS_STORAGE_KEY,
} from "./lib/data";
import { appVersion, withBuildLabel } from "./lib/buildInfo";
import { Dashboard } from "./components/Dashboard";
import { FocusView } from "./components/FocusView";
import { Recap } from "./components/Recap";
import { RestView } from "./components/RestView";
import { SettingsPanel } from "./components/SettingsPanel";
import { DesktopTitleBar } from "./components/DesktopTitleBar";
import { QAReview } from "./components/QAReview";
import { RecoveryPrompt } from "./components/RecoveryPrompt";
import { DropboxSyncModal } from "./components/DropboxSyncModal";
import { PostureCalibrationModal } from "./components/PostureCalibrationModal";
import {
  cycleTimerDisplayMode,
  normalizeTimerDisplayMode,
} from "./lib/timerDisplay";
import { cycleKpmGameSkin } from "./lib/kpmGame";
import { Icon } from "./components/icons";

const CONFIG_KEY = "luminadesk.config";
const SESSIONS_KEY = "luminadesk.sessions";
const TODOS_KEY = "luminadesk.todos";

const params =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search)
    : new URLSearchParams();
const tauriRuntime =
  typeof window !== "undefined" &&
  Boolean(
    (window as unknown as { __TAURI__?: unknown }).__TAURI__ ||
      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__,
  );
const productionMode = tauriRuntime || params.get("mode") === "production";

const initialView = (() => {
  const requested = params.get("view");
  return requested === "focus" || requested === "recap" || requested === "rest"
    ? (requested as ViewState)
    : "dashboard";
})();

function readObject<T extends object>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

function readSessions(): Session[] {
  try {
    const raw = window.localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Session[]) : [];
  } catch {
    return [];
  }
}

function buildStarterTodos(todayKey: string): TodoItem[] {
  const now = Date.now();
  return [
    {
      id: "demo-todo-1",
      title: "精读注意力机制论文第 3 节并整理推导笔记",
      note: "重点记录复杂度对比",
      dateKey: todayKey,
      startMin: 540,
      endMin: 615,
      scene: "reading",
      done: true,
      completedAt: now - 3600_000,
      createdAt: now - 7200_000,
      updatedAt: now - 3600_000,
    },
    {
      id: "demo-todo-2",
      title: "完成 LuminaDesk V1.5 核心模块编码与自测",
      note: "",
      dateKey: todayKey,
      startMin: 840,
      endMin: 930,
      scene: "writing",
      done: false,
      completedAt: null,
      createdAt: now - 5400_000,
      updatedAt: now - 5400_000,
    },
    {
      id: "demo-todo-3",
      title: "晚间复盘与明日研究提纲推演",
      note: "",
      dateKey: todayKey,
      startMin: null,
      endMin: null,
      scene: "paper",
      done: false,
      completedAt: null,
      createdAt: now - 1800_000,
      updatedAt: now - 1800_000,
    },
  ];
}

function readLocalTodos(todayKey: string): TodoItem[] {
  try {
    const raw = window.localStorage.getItem(TODOS_KEY);
    if (!raw) {
      return productionMode ? [] : buildStarterTodos(todayKey);
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TodoItem[]) : [];
  } catch {
    return productionMode ? [] : buildStarterTodos(todayKey);
  }
}

function recapFromFinished(payload: FinishedSessionPayload): RecapData {
  const frames = payload.session.timelapseFrames ?? 0;
  const hasTimelapse = Boolean(payload.session.timelapsePath || frames > 0);
  return createLiveRecap(
    payload.elapsedSec,
    payload.plannedSec,
    payload.scene,
    new Date(),
    {
      netInput: payload.netInput,
      deleteRate: payload.deleteRate,
      kpm: payload.kpm,
      cpm: payload.cpm,
      curve: payload.curve,
    },
    {
      sessionId: payload.session.id,
      timelapseFrames: frames,
      timelapseInterval: payload.session.timelapseInterval ?? 30,
      hasTimelapse,
      orbitDistance: payload.orbitDistance ?? payload.session.orbitDistance ?? 0,
      postureScore: payload.postureScore ?? payload.session.posture ?? 0,
      postureAlerts: payload.postureAlerts ?? 0,
    },
  );
}

export default function App() {
  const desktopShell = Boolean(window.luminaDesktop?.isDesktop);
  const desktopWidget = Boolean(window.luminaDesktop?.supportsDesktopWidget);
  const [settings, setSettings] = useState<Settings>(() => readStoredSettings());
  const [config, setConfig] = useState<FocusConfig>(() =>
    readObject(CONFIG_KEY, DEFAULT_CONFIG),
  );
  const [todayStamp, setTodayStamp] = useState(() => dateKey(new Date()));
  const baseDays = useMemo(
    () => buildYear(new Date(), !productionMode),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [todayStamp],
  );
  const [added, setAdded] = useState<Session[]>(readSessions);
  const [remoteSessions, setRemoteSessions] = useState<Session[]>([]);
  const [localTodos, setLocalTodos] = useState<TodoItem[]>(() =>
    readLocalTodos(dateKey(new Date())),
  );
  const [remoteTodos, setRemoteTodos] = useState<TodoItem[]>([]);
  const [syncConfig, setSyncConfig] = useState<SyncConfigPublic | null>(null);
  const [nativeEnvironment, setNativeEnvironment] = useState<NativeAppEnvironment | null>(null);
  const [desktopState, setDesktopState] = useState<DesktopState | null>(null);
  const [webFocusing, setWebFocusing] = useState<boolean>(initialView === "focus");
  const [adaptiveTheme, setAdaptiveTheme] = useState<AdaptiveTheme | null>(null);
  const [recovery, setRecovery] = useState<RecoveryRecord | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const recoveryBusyRef = useRef(false);
  const [view, setView] = useState<ViewState>(initialView);
  const [recap, setRecap] = useState<RecapData | null>(() =>
    initialView === "recap" ? createSampleRecap() : null,
  );
  const [requestedDayKey, setRequestedDayKey] = useState<string | null>(() =>
    params.get("day"),
  );
  const [settingsOpen, setSettingsOpen] = useState(params.has("settings"));
  const [syncOpen, setSyncOpen] = useState(params.has("sync"));
  const [postureOpen, setPostureOpen] = useState(false);
  const [postureRevision, setPostureRevision] = useState(0);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [qaOpen, setQaOpen] = useState(params.has("qa"));
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const latestRecapRef = useRef<RecapData | null>(null);
  const prevDesktopModeRef = useRef<string | null>(null);
  const skipSettingsBroadcastRef = useRef(false);
  const autoCheckedUpdateRef = useRef(false);

  const hasNativeTodos = Boolean(window.luminaDesktop?.listTodos);
  const localSessions = productionMode ? remoteSessions : added;
  const activeTodos = hasNativeTodos ? remoteTodos : localTodos;

  const days = useMemo(
    () => mergeSessions(baseDays, localSessions),
    [baseDays, localSessions],
  );
  const isCompact =
    desktopShell && !desktopWidget && view === "focus" && settings.compactFocus;

  const handlePostureChanged = useCallback(
    () => setPostureRevision((prev) => prev + 1),
    [],
  );
  const handleClosePosture = useCallback(() => setPostureOpen(false), []);

  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  const refreshRemoteSessions = useCallback(async () => {
    if (!productionMode) return;
    try {
      const rows = await window.luminaDesktop?.listSessions();
      if (!rows) return;
      const sessions = (rows as unknown as Session[]).filter(
        (row) => row?.dateKey && row?.start && Number.isFinite(row.minutes),
      );
      setRemoteSessions(sessions);
    } catch {
      /* keep an empty history if the local database is unavailable */
    }
  }, []);

  const refreshRemoteTodos = useCallback(async () => {
    if (!window.luminaDesktop?.listTodos) return;
    try {
      const rows = await window.luminaDesktop.listTodos();
      if (Array.isArray(rows)) {
        setRemoteTodos(rows as unknown as TodoItem[]);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const refreshSyncConfig = useCallback(async () => {
    if (!window.luminaDesktop?.getSyncConfig) return;
    try {
      const cfg = await window.luminaDesktop.getSyncConfig();
      if (cfg) setSyncConfig(cfg);
    } catch {
      /* ignore */
    }
  }, []);

  const refreshRecovery = useCallback(async () => {
    if (!productionMode) return;
    try {
      const data = await window.luminaDesktop?.getRecovery();
      setRecovery(data ?? null);
    } catch {
      /* no recovery available */
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = dateKey(new Date());
      setTodayStamp((prev) => (prev === next ? prev : next));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    void refreshRemoteTodos();
    void refreshSyncConfig();
    if (!productionMode) return;
    void refreshRemoteSessions();
    void refreshRecovery();
  }, [
    refreshRecovery,
    refreshRemoteSessions,
    refreshRemoteTodos,
    refreshSyncConfig,
  ]);

  useEffect(() => {
    let alive = true;
    window.luminaDesktop?.getAppInfo()?.then(({ mode }) => {
      if (alive && mode !== "review") setNativeEnvironment(mode);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const checkUpdate = window.luminaDesktop?.checkAppUpdate;
    if (
      nativeEnvironment !== "production" ||
      !checkUpdate ||
      !(settings.autoCheckUpdates ?? true) ||
      autoCheckedUpdateRef.current
    ) {
      return;
    }
    const lastKey = "luminadesk.lastUpdateCheckAt";
    const lastAt = Number(window.localStorage.getItem(lastKey) || "0");
    if (Number.isFinite(lastAt) && Date.now() - lastAt < 6 * 3600_000) {
      autoCheckedUpdateRef.current = true;
      return;
    }
    autoCheckedUpdateRef.current = true;
    const timer = window.setTimeout(() => {
      window.localStorage.setItem(lastKey, String(Date.now()));
      checkUpdate()
        .then((info) => {
          setUpdateInfo(info);
          if (info.hasUpdate && info.latestVersion) {
            showToast(`发现新版本 v${info.latestVersion} · 可在设置中一键升级`);
          }
        })
        .catch(() => undefined);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [nativeEnvironment, settings.autoCheckUpdates, showToast]);

  useEffect(() => {
    const api = window.luminaDesktop;
    if (!api) return;
    const unsubTodos = api.onTodosUpdated?.(() => {
      void refreshRemoteTodos();
    });
    const unsubSync = api.onSyncUpdated?.((cfg) => {
      setSyncConfig(cfg);
    });
    return () => {
      unsubTodos?.();
      unsubSync?.();
    };
  }, [refreshRemoteTodos]);

  useEffect(() => {
    if (!desktopWidget) return;
    const api = window.luminaDesktop;
    if (!api) return;
    let alive = true;

    const applyDesktopState = (next: DesktopState) => {
      if (!alive) return;
      setDesktopState(next);
      setConfig((prev) => ({
        ...prev,
        durationMin: next.durationMin,
        breakMin: next.breakMin,
        scene: next.scene,
        countUp: next.countUp,
        ...(next.timelapseEnabled !== undefined
          ? { timelapse: next.timelapseEnabled }
          : {}),
      }));

      const prevMode = prevDesktopModeRef.current;
      prevDesktopModeRef.current = next.mode;

      // Only auto-transition view when mode changes, never overriding user navigation to Dashboard during focus!
      if (prevMode !== next.mode) {
        if (next.mode === "resting") {
          setView("rest");
        } else if (next.mode === "idle") {
          setView((prev) =>
            prev === "focus" || prev === "rest" ? "dashboard" : prev,
          );
        }
      }

      if (next.latestFinished) {
        latestRecapRef.current = recapFromFinished(next.latestFinished);
      }
    };

    api
      .getDesktopState?.()
      .then((next) => {
        if (next) applyDesktopState(next);
      })
      .catch(() => undefined);

    const unsubState = api.onFocusState?.(applyDesktopState);
    const unsubFinished = api.onFocusFinished?.((payload) => {
      if (!alive) return;
      const built = recapFromFinished(payload);
      latestRecapRef.current = built;
      setRecap(built);
      setView((current) => (current === "focus" ? "recap" : current));
    });
    const unsubVideo = api.onFocusVideoReady?.((payload) => {
      if (!alive) return;
      const built = recapFromFinished(payload);
      if (latestRecapRef.current?.sessionId === payload.session.id) {
        latestRecapRef.current = built;
      }
      setRecap((current) => current?.sessionId === payload.session.id ? built : current);
    });
    const unsubRest = api.onRestFinished?.(() => {
      if (!alive) return;
      setView("dashboard");
      setRecap(null);
      showToast("休息结束 · 准备好再开始下一轮");
    });
    const unsubSessions = api.onSessionsUpdated?.(() => {
      if (alive) void refreshRemoteSessions();
    });
    const unsubRecovery = api.onRecoveryUpdated?.(() => {
      if (alive) void refreshRecovery();
    });
    const unsubNavigate = api.onMainNavigate?.((target) => {
      if (!alive) return;
      if (target && target.startsWith("day:")) {
        const dayStr = target.slice(4).trim();
        setSettingsOpen(false);
        setSyncOpen(false);
        setView("dashboard");
        if (dayStr) setRequestedDayKey(dayStr);
      } else if (target === "recap" && latestRecapRef.current) {
        setRecap(latestRecapRef.current);
        setView("recap");
        api.clearLatestFinished?.();
      } else if (target === "settings") {
        setView("dashboard");
        setSettingsOpen(true);
      } else if (target === "sync") {
        setView("dashboard");
        setSyncOpen(true);
      } else if (target === "focus") {
        setView("focus");
      } else if (target === "rest") {
        setView("rest");
      } else {
        setView("dashboard");
      }
    });

    return () => {
      alive = false;
      unsubState?.();
      unsubFinished?.();
      unsubVideo?.();
      unsubRest?.();
      unsubSessions?.();
      unsubRecovery?.();
      unsubNavigate?.();
    };
  }, [desktopWidget, refreshRecovery, refreshRemoteSessions, showToast]);

  useEffect(() => {
    document.documentElement.classList.toggle("compact-mode", isCompact);
    return () => document.documentElement.classList.remove("compact-mode");
  }, [isCompact]);

  useEffect(() => {
    if (!desktopShell || desktopWidget) return;
    if (isCompact) window.luminaDesktop?.enterCompact();
    else window.luminaDesktop?.exitCompact();
  }, [desktopShell, desktopWidget, isCompact]);

  useEffect(() => {
    const api = window.luminaDesktop;
    if (!api) return;
    let alive = true;
    api
      .getDesktopTheme?.()
      .then((theme) => {
        if (alive && theme) setAdaptiveTheme(theme);
      })
      .catch(() => undefined);
    const unsubTheme = api.onAdaptiveTheme?.((theme) => {
      if (alive) setAdaptiveTheme(theme);
    });
    return () => {
      alive = false;
      unsubTheme?.();
    };
  }, []);

  useEffect(() => {
    const api = window.luminaDesktop;
    const unsubSettings = api?.onSettingsUpdated?.((payload) => {
      skipSettingsBroadcastRef.current = true;
      setSettings((prev) => ({
        ...prev,
        ...(payload as Partial<Settings>),
      }));
    });
    return () => {
      unsubSettings?.();
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    applyThemeVars(settings, adaptiveTheme);
    if (skipSettingsBroadcastRef.current) {
      skipSettingsBroadcastRef.current = false;
      return;
    }
    window.luminaDesktop?.notifySettingsChanged?.(settings);
  }, [adaptiveTheme, settings]);

  const cycleTimerMode = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      timerDisplayMode: cycleTimerDisplayMode(
        normalizeTimerDisplayMode(prev.timerDisplayMode),
      ),
    }));
  }, []);

  useEffect(() => {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(added));
  }, [added]);

  useEffect(() => {
    if (!hasNativeTodos) {
      window.localStorage.setItem(TODOS_KEY, JSON.stringify(localTodos));
    }
  }, [hasNativeTodos, localTodos]);

  useEffect(() => {
    const title =
      view === "focus"
        ? "专注中 · 澄镜专注"
        : view === "recap"
          ? "本轮复盘 · 澄镜专注"
          : "澄镜专注 · LuminaDesk";
    document.title = withBuildLabel(title);
  }, [view]);

  useEffect(() => {
    if (!desktopShell) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F2" && !isCompact && !productionMode) {
        event.preventDefault();
        setQaOpen((previous) => !previous);
      }
      if (
        desktopWidget &&
        event.key === "Escape" &&
        !settingsOpen &&
        !syncOpen &&
        !qaOpen &&
        !recovery &&
        view === "dashboard"
      ) {
        window.luminaDesktop?.hideMain?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    desktopShell,
    desktopWidget,
    isCompact,
    qaOpen,
    recovery,
    settingsOpen,
    syncOpen,
    view,
  ]);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const handleUpsertTodo = useCallback(
    async (todo: TodoItem) => {
      if (window.luminaDesktop?.upsertTodo) {
        try {
          await window.luminaDesktop.upsertTodo(todo);
          await refreshRemoteTodos();
        } catch {
          showToast("保存待办失败 · 请检查本地数据库");
        }
        return;
      }
      setLocalTodos((prev) => {
        const exists = prev.some((item) => item.id === todo.id);
        return exists
          ? prev.map((item) => (item.id === todo.id ? todo : item))
          : [...prev, todo];
      });
    },
    [refreshRemoteTodos, showToast],
  );

  const handleDeleteTodo = useCallback(
    async (id: string) => {
      if (window.luminaDesktop?.deleteTodo) {
        try {
          await window.luminaDesktop.deleteTodo(id);
          await refreshRemoteTodos();
        } catch {
          showToast("删除待办失败");
        }
        return;
      }
      setLocalTodos((prev) => prev.filter((item) => item.id !== id));
    },
    [refreshRemoteTodos, showToast],
  );

  const resolveRecovery = useCallback(async (action: "save" | "discard") => {
    if (!recovery || recoveryBusyRef.current) return;
    const api = window.luminaDesktop;
    if (!api) return;
    recoveryBusyRef.current = true;
    setRecoveryBusy(true);
    try {
      if (action === "save") {
        if (!api.saveRecovery) throw new Error("恢复命令不可用");
        const payload = await api.saveRecovery(recovery.startedAt);
        if (!payload) {
          await refreshRecovery();
          return;
        }
        const built = recapFromFinished(payload);
        setRecovery(null);
        setRecap(built);
        setView("recap");
        showToast("专注记录已保存 · 已生成本轮复盘");
      } else {
        await api.clearRecovery(recovery.startedAt);
        setRecovery(null);
        showToast("已丢弃未完成的专注记录");
      }
    } catch {
      showToast(action === "save"
        ? "恢复记录保存失败 · 快照未删除，可重试"
        : "恢复快照未删除 · 请重试");
    } finally {
      recoveryBusyRef.current = false;
      setRecoveryBusy(false);
    }
  }, [recovery, refreshRecovery, showToast]);

  const handleFinish: OnFinish = useCallback(
    ({ elapsedSeconds, plannedSeconds, scene, stats }) => {
      window.luminaDesktop?.exitCompact();
      setWebFocusing(false);
      const nextRecap = createLiveRecap(
        elapsedSeconds,
        plannedSeconds,
        scene,
        new Date(),
        stats,
      );
      setRecap(nextRecap);
      const session = createSessionFromRecap(nextRecap, scene);
      if (productionMode) {
        setRemoteSessions((previous) => [...previous, session]);
        window.luminaDesktop?.saveSession(session).catch(() => {
          showToast("本轮记录保存失败 · 请检查本地数据库");
        });
      } else {
        setAdded((previous) => [...previous, session]);
      }
      setView("recap");
    },
    [showToast],
  );

  const changeConfig = useCallback(
    (patch: Partial<FocusConfig>) => {
      setConfig((previous) => {
        const next = { ...previous, ...patch };
        if (desktopWidget) {
          void window.luminaDesktop?.setFocusConfig?.({
            durationMin: next.durationMin,
            breakMin: next.breakMin,
            scene: next.scene,
            countUp: next.countUp,
            timelapse: next.timelapse,
          });
        }
        return next;
      });
    },
    [desktopWidget],
  );

  const startFocus = useCallback(() => {
    setSettingsOpen(false);
    setSyncOpen(false);
    setRecap(null);
    latestRecapRef.current = null;
    if (desktopWidget) {
      void window.luminaDesktop?.startFocus?.(
        {
          durationMin: config.durationMin,
          breakMin: config.breakMin,
          scene: config.scene,
          countUp: config.countUp,
          timelapse: config.timelapse,
          posture: config.posture,
        },
        settings.compactFocus,
      )?.then(() => {
        setView(settings.compactFocus ? "dashboard" : "focus");
      }).catch((error) => {
        showToast(String(error));
        void refreshRecovery();
      });
      return;
    }
    setWebFocusing(true);
    if (settings.compactFocus) window.luminaDesktop?.enterCompact();
    setView("focus");
  }, [
    config.breakMin,
    config.countUp,
    config.durationMin,
    config.posture,
    config.scene,
    config.timelapse,
    desktopWidget,
    settings.compactFocus,
    refreshRecovery,
    showToast,
  ]);

  const cancelFocus = useCallback(() => {
    setWebFocusing(false);
    if (desktopWidget) {
      void window.luminaDesktop?.cancelFocus?.()?.then(() => {
        setView("dashboard");
        showToast("已放弃本轮 · 没有写入学习记录");
      }).catch(() => showToast("未能放弃本轮 · 请重试"));
      return;
    }
    window.luminaDesktop?.exitCompact();
    setView("dashboard");
    showToast("已放弃本轮 · 没有写入学习记录");
  }, [desktopWidget, showToast]);

  const closeRecap = useCallback(() => {
    window.luminaDesktop?.clearLatestFinished?.();
    latestRecapRef.current = null;
    setView("dashboard");
    setRecap(null);
    if (recap && !recap.isSample) {
      showToast("本轮专注已保存 · 回到总览");
    }
  }, [recap, showToast]);

  const startRest = useCallback(() => {
    window.luminaDesktop?.clearLatestFinished?.();
    latestRecapRef.current = null;
    if (desktopWidget) {
      void window.luminaDesktop?.startRest?.(config.breakMin);
    }
    setView("rest");
  }, [config.breakMin, desktopWidget]);

  const finishRest = useCallback(() => {
    if (desktopWidget) {
      void window.luminaDesktop?.finishRest?.();
    }
    setView("dashboard");
    setRecap(null);
    showToast("休息结束 · 准备好再开始下一轮");
  }, [desktopWidget, showToast]);

  const previewRecap = useCallback(() => {
    setSettingsOpen(false);
    setRecap(createSampleRecap());
    setView("recap");
  }, []);

  const openSessionRecap = useCallback((session: Session) => {
    const built = buildRecapFromSession(session);
    setRecap(built);
    setView("recap");
  }, []);

  const exportBackup = useCallback(() => {
    const cleanedSessions = (productionMode ? remoteSessions : added).map(
      ({ timelapsePath: _omit, ...rest }) => rest,
    );
    const payload = {
      app: "LuminaDesk",
      version: 2,
      excludesVideoData: true,
      exportedAt: new Date().toISOString(),
      settings,
      config,
      sessions: cleanedSessions,
      todos: activeTodos,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `luminadesk-backup-${dateKey(new Date())}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    showToast("备份已导出 · 明文 JSON（不含视频文件）");
  }, [activeTodos, added, config, remoteSessions, settings, showToast]);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    showToast("外观已恢复默认");
  }, [showToast]);

  const isAnyFocusing =
    desktopState?.mode === "focusing" || (!desktopWidget && webFocusing);
  const keepFocusMounted =
    view === "focus" || (!desktopWidget && webFocusing);

  const now = new Date();
  const still = params.has("still");

  const content = (
    <>
      {desktopShell && (
        <DesktopTitleBar
          production={productionMode}
          qaOpen={qaOpen}
          isFocusing={isAnyFocusing}
          currentView={view}
          onToggleFocusDashboard={() =>
            setView((cur) => (cur === "focus" ? "dashboard" : "focus"))
          }
          onOpenQa={() => setQaOpen(true)}
        />
      )}
      {!(
        desktopShell &&
        (view === "dashboard" || view === "rest" || view === "focus")
      ) && (
        <>
          <div className="wallpaper" aria-hidden="true">
            <span className="wallpaper__glow wallpaper__glow--one" />
            <span className="wallpaper__glow wallpaper__glow--two" />
            <span className="wallpaper__glow wallpaper__glow--three" />
            <span className="wallpaper__horizon" />
          </div>
          <div className="wallpaper-grain" aria-hidden="true" />
        </>
      )}

      {view === "dashboard" && (
        <main className="stage stage--dashboard">
          <Dashboard
            days={days}
            todos={activeTodos}
            config={config}
            production={productionMode}
            desktopState={desktopState}
            webFocusing={!desktopWidget && webFocusing}
            syncConfig={syncConfig}
            requestedDayKey={requestedDayKey}
            timerDisplayMode={normalizeTimerDisplayMode(settings.timerDisplayMode)}
            lowPower={settings.lowPower}
            postureRevision={postureRevision}
            kpmGameEnabled={settings.kpmGameEnabled ?? true}
            kpmGameSkin={settings.kpmGameSkin ?? "orbit"}
            availableUpdate={updateInfo?.hasUpdate ? updateInfo : null}
            onSelectKpmSkin={(kpmGameSkin) =>
              setSettings((prev) => ({ ...prev, kpmGameSkin }))
            }
            onCycleTimerMode={cycleTimerMode}
            onClearRequestedDayKey={() => setRequestedDayKey(null)}
            onChangeConfig={changeConfig}
            onStart={startFocus}
            onEnterFocusView={() => setView("focus")}
            onTogglePause={
              desktopWidget
                ? () => void window.luminaDesktop?.togglePause?.()
                : undefined
            }
            onFinishFocus={
              desktopWidget
                ? async () => {
                    try {
                      const finished = await window.luminaDesktop?.finishFocus?.();
                      if (finished) {
                        const built = recapFromFinished(finished);
                        latestRecapRef.current = built;
                        setRecap(built);
                        setView("recap");
                      }
                    } catch {
                      showToast("专注保存失败 · 请再次点击结束重试");
                    }
                  }
                : undefined
            }
            onCancelFocus={cancelFocus}
            onUpsertTodo={handleUpsertTodo}
            onDeleteTodo={handleDeleteTodo}
            onOpenSessionRecap={openSessionRecap}
            onOpenSync={() => setSyncOpen(true)}
            onOpenPostureCalib={() => setPostureOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onPreviewRecap={previewRecap}
            onToast={showToast}
          />
          <div className="desktop-meta desktop-meta--left">
            <span className="desktop-meta__dot" />
            桌面版 v{appVersion} · {productionMode ? "本地 SQLite 存储" : "演示预览模式"}
          </div>
          <div className="desktop-meta desktop-meta--right">
            {formatDateCN(now)} · 轨迹频率融合 · 延时摄影 · Dropbox 同步
          </div>
        </main>
      )}

      {keepFocusMounted && (
        <div
          style={
            view === "focus" ? { display: "contents" } : { display: "none" }
          }
        >
          <FocusView
            config={config}
            production={productionMode}
            compact={isCompact}
            autoSnap={settings.autoSnap}
            timerDisplayMode={normalizeTimerDisplayMode(settings.timerDisplayMode)}
            lowPower={settings.lowPower}
            kpmGameEnabled={settings.kpmGameEnabled ?? true}
            kpmGameSkin={settings.kpmGameSkin ?? "orbit"}
            onCycleTimerMode={cycleTimerMode}
            onToggleOrbitSkin={() =>
              setSettings((prev) => ({
                ...prev,
                kpmGameSkin: cycleKpmGameSkin(prev.kpmGameSkin ?? "orbit"),
              }))
            }
            externalState={desktopWidget ? desktopState : null}
            onFinish={handleFinish}
            onCancel={cancelFocus}
            onBackToDashboard={() => setView("dashboard")}
            onCollapse={
              desktopWidget && !desktopShell
                ? () => window.luminaDesktop?.hideMain?.()
                : undefined
            }
            onToast={showToast}
          />
        </div>
      )}

      {view === "recap" && recap && (
        <Recap
          recap={recap}
          production={productionMode}
          breakMin={config.breakMin}
          kpmGameSkin={settings.kpmGameSkin ?? "orbit"}
          onRest={startRest}
          onClose={closeRecap}
          onToast={showToast}
        />
      )}

      {view === "rest" && (
        <RestView
          minutes={desktopState?.breakMin ?? config.breakMin}
          scene={desktopState?.scene ?? config.scene}
          externalRemainingSec={
            desktopWidget && desktopState?.mode === "resting"
              ? Math.max(0, desktopState.restTotalSec - desktopState.restElapsedSec)
              : undefined
          }
          externalTotalSec={
            desktopWidget && desktopState?.mode === "resting"
              ? desktopState.restTotalSec
              : undefined
          }
          externalRoutineId={
            desktopWidget && desktopState?.mode === "resting"
              ? desktopState.restRoutineId
              : undefined
          }
          paused={Boolean(desktopWidget && desktopState?.mode === "resting" && desktopState.paused)}
          lowPower={settings.lowPower}
          audioCue={settings.restAudioCue ?? true}
          onToggleAudioCue={() =>
            setSettings((prev) => ({
              ...prev,
              restAudioCue: !(prev.restAudioCue ?? true),
            }))
          }
          onDone={finishRest}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          nativeEnvironment={nativeEnvironment}
          settings={settings}
          adaptiveTheme={adaptiveTheme}
          production={productionMode}
          initialUpdateInfo={updateInfo}
          onUpdateInfoChange={setUpdateInfo}
          onChange={(patch) =>
            setSettings((previous) => ({ ...previous, ...patch }))
          }
          onRefreshTheme={async () => {
            const next = await window.luminaDesktop?.refreshDesktopTheme?.();
            if (next) {
              setAdaptiveTheme(next);
              showToast(
                `已重新采样桌面 · ${
                  next.tone === "light" ? "浅色磨砂" : "深色琉璃"
                }`,
              );
            }
          }}
          onOpenSync={() => setSyncOpen(true)}
          onOpenPostureCalib={() => setPostureOpen(true)}
          onClose={() => setSettingsOpen(false)}
          onExport={exportBackup}
          onReset={resetSettings}
          onToast={showToast}
        />
      )}

      {syncOpen && (
        <DropboxSyncModal
          onClose={() => setSyncOpen(false)}
          onSynced={() => {
            void refreshRemoteSessions();
            void refreshRemoteTodos();
            void refreshSyncConfig();
          }}
          onToast={showToast}
        />
      )}

      {postureOpen && (
        <PostureCalibrationModal
          onClose={handleClosePosture}
          onChanged={handlePostureChanged}
          onToast={showToast}
        />
      )}

      {productionMode && recovery && (
        <RecoveryPrompt
          recovery={recovery}
          busy={recoveryBusy}
          onSave={() => void resolveRecovery("save")}
          onDiscard={() => void resolveRecovery("discard")}
        />
      )}

      {desktopShell && !productionMode && qaOpen && (
        <QAReview onClose={() => setQaOpen(false)} onToast={showToast} />
      )}

      {toast && (
        <div className="toast" key={toast.id} role="status" aria-live="polite">
          <span className="toast__icon">
            <Icon name="check" size={13} />
          </span>
          {toast.message}
        </div>
      )}
    </>
  );

  return (
    <div
      className={`app app--${view} ${still ? "is-still" : ""} ${
        settings.lowPower ? "is-low-power" : ""
      } ${desktopShell ? "is-desktop" : ""} ${
        desktopWidget ? "is-desktop-widget-host" : ""
      } ${isCompact ? "is-compact" : ""}`}
    >
      {desktopShell ? <div className="desktop-frame">{content}</div> : content}
    </div>
  );
}
