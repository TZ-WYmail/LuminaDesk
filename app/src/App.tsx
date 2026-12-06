import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FocusConfig,
  OnFinish,
  RecapData,
  SceneId,
  Session,
  Settings,
  ViewState,
} from "./types";
import {
  applyThemeVars,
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
import { withBuildLabel } from "./lib/buildInfo";
import { Dashboard } from "./components/Dashboard";
import { FocusView } from "./components/FocusView";
import { Recap } from "./components/Recap";
import { RestView } from "./components/RestView";
import { SettingsPanel } from "./components/SettingsPanel";
import { DesktopTitleBar } from "./components/DesktopTitleBar";
import { QAReview } from "./components/QAReview";
import { RecoveryPrompt } from "./components/RecoveryPrompt";
import { Icon } from "./components/icons";

const CONFIG_KEY = "luminadesk.config";
const SESSIONS_KEY = "luminadesk.sessions";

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

function recapFromFinished(payload: FinishedSessionPayload): RecapData {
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
  const [desktopState, setDesktopState] = useState<DesktopState | null>(null);
  const [adaptiveTheme, setAdaptiveTheme] = useState<AdaptiveTheme | null>(null);
  const [recovery, setRecovery] = useState<RecoveryRecord | null>(null);
  const [view, setView] = useState<ViewState>(initialView);
  const [recap, setRecap] = useState<RecapData | null>(() =>
    initialView === "recap" ? createSampleRecap() : null,
  );
  const [settingsOpen, setSettingsOpen] = useState(params.has("settings"));
  const [qaOpen, setQaOpen] = useState(params.has("qa"));
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const latestRecapRef = useRef<RecapData | null>(null);

  const localSessions = productionMode ? remoteSessions : added;
  const days = useMemo(
    () => mergeSessions(baseDays, localSessions),
    [baseDays, localSessions],
  );
  const isCompact =
    desktopShell && !desktopWidget && view === "focus" && settings.compactFocus;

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
    if (!productionMode) return;
    void refreshRemoteSessions();
    void refreshRecovery();
  }, [refreshRecovery, refreshRemoteSessions]);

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
      }));
      if (next.mode === "focusing") {
        setView("focus");
      } else if (next.mode === "resting") {
        setView("rest");
      } else {
        setView((prev) => (prev === "focus" || prev === "rest" ? "dashboard" : prev));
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
      void refreshRemoteSessions();
      setView((current) => (current === "focus" ? "recap" : current));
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
      if (target === "recap" && latestRecapRef.current) {
        setRecap(latestRecapRef.current);
        setView("recap");
        api.clearLatestFinished?.();
      } else if (target === "settings") {
        setView("dashboard");
        setSettingsOpen(true);
      } else {
        setView((current) =>
          current === "recap" && latestRecapRef.current ? "recap" : "dashboard",
        );
      }
    });

    return () => {
      alive = false;
      unsubState?.();
      unsubFinished?.();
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
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    applyThemeVars(settings, adaptiveTheme);
    window.luminaDesktop?.notifySettingsChanged?.(settings);
  }, [adaptiveTheme, settings]);

  useEffect(() => {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(added));
  }, [added]);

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
        !qaOpen &&
        !recovery &&
        view === "dashboard"
      ) {
        window.luminaDesktop?.hideMain?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktopShell, desktopWidget, isCompact, qaOpen, recovery, settingsOpen, view]);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const saveRecovery = useCallback(() => {
    if (!recovery) return;
    const sceneId = recovery.meta.scene as SceneId;
    const nextRecap = createLiveRecap(
      recovery.summary.elapsedSec,
      recovery.meta.plannedSec,
      sceneId,
      new Date(),
      {
        netInput: recovery.summary.netInput,
        deleteRate: recovery.summary.deleteRate,
        kpm: recovery.summary.kpm,
        cpm: recovery.summary.cpm,
        curve: recovery.summary.curve,
      },
    );
    const session = createSessionFromRecap(nextRecap, sceneId);
    const started = new Date(recovery.startedAt);
    session.dateKey = dateKey(started);
    session.start = `${String(started.getHours()).padStart(2, "0")}:${String(
      started.getMinutes(),
    ).padStart(2, "0")}`;
    (session as Session & { startedAt?: number }).startedAt = recovery.startedAt;
    setRemoteSessions((previous) => [...previous, session]);
    window.luminaDesktop?.saveSession(session).catch(() => {
      showToast("恢复记录保存失败 · 请检查本地数据库");
    });
    window.luminaDesktop?.clearRecovery();
    setRecovery(null);
    setRecap(nextRecap);
    setView("recap");
    showToast("未完成记录已合并 · 已生成本轮复盘");
  }, [recovery, showToast]);

  const discardRecovery = useCallback(() => {
    window.luminaDesktop?.clearRecovery();
    setRecovery(null);
    showToast("已丢弃未完成的专注记录");
  }, [showToast]);

  const handleFinish: OnFinish = useCallback(
    ({ elapsedSeconds, plannedSeconds, scene, stats }) => {
      window.luminaDesktop?.exitCompact();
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
          });
        }
        return next;
      });
    },
    [desktopWidget],
  );

  const startFocus = useCallback(() => {
    setSettingsOpen(false);
    setRecap(null);
    latestRecapRef.current = null;
    if (desktopWidget) {
      void window.luminaDesktop?.startFocus?.(
        {
          durationMin: config.durationMin,
          breakMin: config.breakMin,
          scene: config.scene,
          countUp: config.countUp,
        },
        true,
      );
      setView("focus");
      return;
    }
    if (settings.compactFocus) window.luminaDesktop?.enterCompact();
    setView("focus");
  }, [config.breakMin, config.countUp, config.durationMin, config.scene, desktopWidget, settings.compactFocus]);

  const cancelFocus = useCallback(() => {
    if (desktopWidget) {
      void window.luminaDesktop?.cancelFocus?.();
      setView("dashboard");
      showToast("已放弃本轮 · 没有写入学习记录");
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

  const exportBackup = useCallback(() => {
    const payload = {
      app: "LuminaDesk",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      config,
      sessions: productionMode ? remoteSessions : added,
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
    showToast("备份已导出 · 明文 JSON");
  }, [added, config, remoteSessions, settings, showToast]);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    showToast("外观已恢复默认");
  }, [showToast]);

  const now = new Date();
  const still = params.has("still");

  const content = (
    <>
      {desktopShell && (
        <DesktopTitleBar
          production={productionMode}
          qaOpen={qaOpen}
          onOpenQa={() => setQaOpen(true)}
        />
      )}
      <div className="wallpaper" aria-hidden="true">
        <span className="wallpaper__glow wallpaper__glow--one" />
        <span className="wallpaper__glow wallpaper__glow--two" />
        <span className="wallpaper__glow wallpaper__glow--three" />
        <span className="wallpaper__horizon" />
      </div>
      <div className="wallpaper-grain" aria-hidden="true" />

      {view === "dashboard" && (
        <main className="stage stage--dashboard">
          <Dashboard
            days={days}
            config={config}
            production={productionMode}
            onChangeConfig={changeConfig}
            onStart={startFocus}
            onOpenSettings={() => setSettingsOpen(true)}
            onPreviewRecap={previewRecap}
          />
          <div className="desktop-meta desktop-meta--left">
            <span className="desktop-meta__dot" />
            桌面评审版 v0.1 · 历史数据为演示生成
          </div>
          <div className="desktop-meta desktop-meta--right">
            {formatDateCN(now)} · 开始学习 → 悬浮胶囊 → AI 复盘
          </div>
        </main>
      )}

      {view === "focus" && (
        <FocusView
          config={config}
          production={productionMode}
          compact={isCompact}
          autoSnap={settings.autoSnap}
          externalState={desktopWidget ? desktopState : null}
          onFinish={handleFinish}
          onCancel={cancelFocus}
          onCollapse={
            desktopWidget && !desktopShell
              ? () => window.luminaDesktop?.hideMain?.()
              : undefined
          }
          onToast={showToast}
        />
      )}

      {view === "recap" && recap && (
        <Recap
          recap={recap}
          production={productionMode}
          breakMin={config.breakMin}
          onRest={startRest}
          onClose={closeRecap}
          onToast={showToast}
        />
      )}

      {view === "rest" && (
        <RestView
          minutes={desktopState?.breakMin ?? config.breakMin}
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
          onDone={finishRest}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          adaptiveTheme={adaptiveTheme}
          production={productionMode}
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
          onClose={() => setSettingsOpen(false)}
          onExport={exportBackup}
          onReset={resetSettings}
          onToast={showToast}
        />
      )}

      {productionMode && recovery && (
        <RecoveryPrompt
          recovery={recovery}
          onSave={saveRecovery}
          onDiscard={discardRecovery}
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
        desktopShell ? "is-desktop" : ""
      } ${desktopWidget ? "is-desktop-widget-host" : ""} ${
        isCompact ? "is-compact" : ""
      }`}
    >
      {desktopShell ? <div className="desktop-frame">{content}</div> : content}
    </div>
  );
}
