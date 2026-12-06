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
  ACCENTS,
  buildYear,
  createLiveRecap,
  createSampleRecap,
  createSessionFromRecap,
  DEFAULT_CONFIG,
  DEFAULT_SETTINGS,
  dateKey,
  formatDateCN,
  mergeSessions,
} from "./lib/data";
import { Dashboard } from "./components/Dashboard";
import { FocusView } from "./components/FocusView";
import { Recap } from "./components/Recap";
import { RestView } from "./components/RestView";
import { SettingsPanel } from "./components/SettingsPanel";
import { DesktopTitleBar } from "./components/DesktopTitleBar";
import { QAReview } from "./components/QAReview";
import { RecoveryPrompt } from "./components/RecoveryPrompt";
import { Icon } from "./components/icons";

const SETTINGS_KEY = "luminadesk.settings";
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

export default function App() {
  const desktopShell = Boolean(window.luminaDesktop?.isDesktop);
  const desktopWidget = Boolean(window.luminaDesktop?.supportsDesktopWidget);
  const [settings, setSettings] = useState<Settings>(() =>
    readObject(SETTINGS_KEY, DEFAULT_SETTINGS),
  );
  const [config, setConfig] = useState<FocusConfig>(() =>
    readObject(CONFIG_KEY, DEFAULT_CONFIG),
  );
  const [baseDays] = useState(() => buildYear(new Date(), !productionMode));
  const [added, setAdded] = useState<Session[]>(readSessions);
  const [remoteSessions, setRemoteSessions] = useState<Session[]>([]);
  const [recovery, setRecovery] = useState<RecoveryRecord | null>(null);
  const [view, setView] = useState<ViewState>(initialView);
  const [recap, setRecap] = useState<RecapData | null>(() =>
    initialView === "recap" ? createSampleRecap() : null,
  );
  const [settingsOpen, setSettingsOpen] = useState(params.has("settings"));
  const [qaOpen, setQaOpen] = useState(params.has("qa"));
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const localSessions = productionMode ? remoteSessions : added;
  const days = useMemo(
    () => mergeSessions(baseDays, localSessions),
    [baseDays, localSessions],
  );
  const isCompact =
    desktopShell && view === "focus" && settings.compactFocus && !desktopWidget;

  useEffect(() => {
    if (!productionMode) return;
    let alive = true;
    window.luminaDesktop
      ?.listSessions()
      .then((rows) => {
        if (!alive) return;
        const sessions = (rows as unknown as Session[]).filter(
          (row) => row?.dateKey && row?.start && Number.isFinite(row.minutes),
        );
        setRemoteSessions(sessions);
      })
      .catch(() => {
        /* keep an empty history if the local database is unavailable */
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!productionMode) return;
    let alive = true;
    window.luminaDesktop
      ?.getRecovery()
      .then((data) => {
        if (alive && data) setRecovery(data);
      })
      .catch(() => {
        /* no recovery available */
      });
    return () => {
      alive = false;
    };
  }, []);

  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("compact-mode", isCompact);
    return () => document.documentElement.classList.remove("compact-mode");
  }, [isCompact]);

  useEffect(() => {
    if (!desktopShell) return;
    if (isCompact) window.luminaDesktop?.enterCompact();
    else window.luminaDesktop?.exitCompact();
  }, [desktopShell, isCompact]);

  useEffect(() => {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    const accent = ACCENTS[settings.accent];
    const root = document.documentElement;
    root.style.setProperty("--glass-alpha", String(settings.glassAlpha));
    root.style.setProperty("--radius", `${settings.radius}px`);
    root.style.setProperty("--blur", `${settings.blur}px`);
    root.style.setProperty("--accent", accent.hex);
    root.style.setProperty("--accent-strong", accent.hex);
    root.style.setProperty("--accent-rgb", accent.rgb);
    root.style.setProperty("--accent-glow", accent.glow);
  }, [settings]);

  useEffect(() => {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  }, [config]);

  useEffect(() => {
    window.localStorage.setItem(SESSIONS_KEY, JSON.stringify(added));
  }, [added]);

  useEffect(() => {
    document.title =
      view === "focus"
        ? "专注中 · 澄镜专注"
        : view === "recap"
          ? "本轮复盘 · 澄镜专注"
          : "澄镜专注 · LuminaDesk";
  }, [view]);

  useEffect(() => {
    if (!desktopShell) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "F2" && !isCompact && !productionMode) {
        event.preventDefault();
        setQaOpen((previous) => !previous);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isCompact]);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const saveRecovery = useCallback(() => {
    if (!recovery) return;
    const sceneId = recovery.meta.scene as SceneId;
    const recap = createLiveRecap(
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
    const session = createSessionFromRecap(recap, sceneId);
    const started = new Date(recovery.startedAt);
    session.dateKey = dateKey(started);
    session.start = `${String(started.getHours()).padStart(2, "0")}:${String(
      started.getMinutes(),
    ).padStart(2, "0")}`;
    setRemoteSessions((previous) => [...previous, session]);
    window.luminaDesktop?.saveSession(session).catch(() => {
      showToast("恢复记录保存失败 · 请检查本地数据库");
    });
    window.luminaDesktop?.clearRecovery();
    setRecovery(null);
    setRecap(recap);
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

  const startFocus = useCallback(() => {
    setSettingsOpen(false);
    setRecap(null);
    if (settings.compactFocus && !desktopWidget) {
      window.luminaDesktop?.enterCompact();
    }
    setView("focus");
    if (desktopWidget) window.luminaDesktop?.hideMain();
  }, [desktopWidget, settings.compactFocus]);

  const cancelFocus = useCallback(() => {
    window.luminaDesktop?.exitCompact();
    setView("dashboard");
    showToast("已放弃本轮 · 没有写入学习记录");
  }, [showToast]);

  const closeRecap = useCallback(() => {
    setView("dashboard");
    setRecap(null);
    if (recap && !recap.isSample) {
      showToast("本轮专注已保存 · 回到总览");
    }
  }, [recap, showToast]);

  const startRest = useCallback(() => {
    setView("rest");
  }, []);

  const finishRest = useCallback(() => {
    setView("dashboard");
    setRecap(null);
    showToast("休息结束 · 准备好再开始下一轮");
  }, [showToast]);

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
    showToast("备份已导出 · 原型为明文 JSON");
  }, [added, config, remoteSessions, settings, showToast]);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    showToast("外观已恢复默认");
  }, [showToast]);

  const now = new Date();
  const still = params.has("still");

  return (
    <div
      className={`app app--${view} ${still ? "is-still" : ""} ${
        desktopShell ? "is-desktop" : ""
      } ${isCompact ? "is-compact" : ""}`}
    >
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
            onChangeConfig={(patch) => setConfig((previous) => ({ ...previous, ...patch }))}
            onStart={startFocus}
            onOpenSettings={() => setSettingsOpen(true)}
            onPreviewRecap={previewRecap}
            overlay={
              settingsOpen ? (
                <SettingsPanel
                  settings={settings}
                  production={productionMode}
                  onChange={(patch) =>
                    setSettings((previous) => ({ ...previous, ...patch }))
                  }
                  onClose={() => setSettingsOpen(false)}
                  onExport={exportBackup}
                  onReset={resetSettings}
                  onToast={showToast}
                />
              ) : null
            }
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
          onFinish={handleFinish}
          onCancel={cancelFocus}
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
        <RestView minutes={config.breakMin} onDone={finishRest} />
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
    </div>
  );
}
