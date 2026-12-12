import { appLabel } from "../lib/buildInfo";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Session, Settings } from "../types";
import {
  applyThemeVars,
  buildHeatmap,
  buildYear,
  dateKey,
  formatClock,
  formatDateCN,
  formatMinutes,
  mergeSessions,
  readStoredSettings,
  sceneById,
  SETTINGS_STORAGE_KEY,
  streakDays,
  totalsForDay,
  weekdayCN,
  weekTotals,
} from "../lib/data";
import { BrandMark, Icon } from "./icons";
import { cycleKpmGameSkin, computeCareerOrbitStats } from "../lib/kpmGame";
import { OrbitCompanion } from "./OrbitCompanion";
import { TodayRhythmChart } from "./TodayRhythmChart";

export function DesktopWidget() {
  const [state, setState] = useState<DesktopState | null>(null);
  const [settings, setSettings] = useState<Settings>(() => readStoredSettings());
  const [sessions, setSessions] = useState<Session[]>([]);
  const [recovery, setRecovery] = useState<RecoveryRecord | null>(null);
  const [todayStamp, setTodayStamp] = useState(() => dateKey(new Date()));

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    let settingsCache = readStoredSettings();
    let adaptiveCache: AdaptiveTheme | null = null;

    const apply = () => applyThemeVars(settingsCache, adaptiveCache);
    apply();

    const onStorage = (event: StorageEvent) => {
      if (event.key === SETTINGS_STORAGE_KEY) {
        settingsCache = readStoredSettings();
        setSettings(settingsCache);
        apply();
      }
    };
    window.addEventListener("storage", onStorage);

    const api = window.luminaDesktop;
    api
      ?.getDesktopTheme?.()
      .then((theme) => {
        adaptiveCache = theme;
        apply();
      })
      .catch(() => undefined);

    const unsub = api?.onSettingsUpdated?.((payload) => {
      settingsCache = { ...readStoredSettings(), ...(payload as Partial<Settings>) };
      setSettings(settingsCache);
      apply();
    });
    const unsubTheme = api?.onAdaptiveTheme?.((theme) => {
      adaptiveCache = theme;
      apply();
    });

    return () => {
      window.removeEventListener("storage", onStorage);
      unsub?.();
      unsubTheme?.();
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = dateKey(new Date());
      setTodayStamp((prev) => (prev === next ? prev : next));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const rows = await window.luminaDesktop?.listSessions();
      if (!rows) return;
      const valid = (rows as unknown as Session[]).filter(
        (row) => row?.dateKey && row?.start && Number.isFinite(row.minutes),
      );
      setSessions(valid);
    } catch {
      /* keep existing sessions */
    }
  }, []);

  const loadRecovery = useCallback(async () => {
    try {
      const rec = await window.luminaDesktop?.getRecovery();
      setRecovery(rec ?? null);
    } catch {
      setRecovery(null);
    }
  }, []);

  useEffect(() => {
    const api = window.luminaDesktop;
    if (!api) return;
    let alive = true;

    api
      .getDesktopState?.()
      .then((next) => {
        if (alive && next) setState(next);
      })
      .catch(() => undefined);

    void loadSessions();
    void loadRecovery();

    const unsubState = api.onFocusState?.((next) => {
      if (!alive) return;
      setState((prev) => {
        if (
          prev &&
          prev.mode !== "focusing" &&
          next.mode !== "focusing" &&
          prev.mode === next.mode &&
          prev.ghost === next.ghost &&
          (prev.latestFinished?.session.id ?? null) ===
            (next.latestFinished?.session.id ?? null)
        ) {
          return prev;
        }
        return next;
      });
    });
    const unsubSessions = api.onSessionsUpdated?.(() => {
      if (alive) void loadSessions();
    });
    const unsubRecovery = api.onRecoveryUpdated?.(() => {
      if (alive) void loadRecovery();
    });
    const unsubFinished = api.onFocusFinished?.(() => {
      if (alive) {
        void loadSessions();
      }
    });

    return () => {
      alive = false;
      unsubState?.();
      unsubSessions?.();
      unsubRecovery?.();
      unsubFinished?.();
    };
  }, [loadRecovery, loadSessions]);

  const now = useMemo(() => new Date(), [todayStamp]);
  const baseDays = useMemo(() => buildYear(now, false), [now]);
  const days = useMemo(() => mergeSessions(baseDays, sessions), [baseDays, sessions]);
  const today = days[days.length - 1];
  const todayTotals = totalsForDay(today);
  const week = weekTotals(days);
  const streak = streakDays(days);
  const { columns } = useMemo(() => buildHeatmap(days, now, 22), [days, now]);

  const bestHour = useMemo(() => {
    const recent = days.slice(-7).flatMap((day) => day.sessions);
    if (!recent.length) return null;
    const counts = new Map<number, number>();
    recent.forEach((session) => {
      const hour = Number(session.start.slice(0, 2));
      counts.set(hour, (counts.get(hour) ?? 0) + session.minutes);
    });
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return best ? `${String(best[0]).padStart(2, "0")}:00` : null;
  }, [days]);

  const justDraggedRef = useRef(false);

  const openFullApp = (view?: string) => {
    window.luminaDesktop?.openMain?.(view);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-stop-open]")) return;
    justDraggedRef.current = false;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = Math.abs(event.screenX - drag.startX);
    const dy = Math.abs(event.screenY - drag.startY);
    if (!drag.moved && (dx >= 5 || dy >= 5)) {
      drag.moved = true;
      justDraggedRef.current = true;
      window.luminaDesktop?.dragStart(drag.startX, drag.startY);
    }
    if (drag.moved) {
      window.luminaDesktop?.dragMove(event.screenX, event.screenY);
    }
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag?.moved) {
      window.luminaDesktop?.dragEnd();
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.moved) {
      window.luminaDesktop?.dragEnd();
    }
  };

  const handleCardClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      return;
    }
    if ((event.target as HTMLElement).closest("[data-stop-open]")) return;
    openFullApp(state?.latestFinished ? "recap" : "dashboard");
  };

  const focusing = state?.mode === "focusing";
  const resting = state?.mode === "resting";
  const scene = sceneById(state?.scene ?? "writing");
  const focusProgress = state
    ? state.countUp
      ? (state.elapsedSec % 900) / 900
      : Math.min(1, state.elapsedSec / Math.max(1, state.plannedSec))
    : 0;

  return (
    <div className="dw-root">
      <div
        className={`dw-card ${settings.lowPower ? "is-low-power" : ""}`}
        role="button"
        tabIndex={0}
        aria-label="点击打开完整澄镜专注界面"
        onClick={handleCardClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openFullApp(state?.latestFinished ? "recap" : "dashboard");
          }
        }}
      >
        <header className="dw-head">
          <div className="dw-brand-wrap">
            <BrandMark size={24} />
            <div className="dw-brand">
              <b>{focusing ? "实时学习数据" : "今日学习数据"}</b>
              <small>
                {formatDateCN(today.date)} · {weekdayCN(today.date)}
              </small>
            </div>
          </div>
          <div className="dw-head-right">
            {appLabel && <span className="build-label">{appLabel}</span>}
            <span className="dw-streak">
              {streak > 0 ? (
                <>
                  <Icon name="flame" size={11} />
                  连续 {streak} 天
                </>
              ) : (
                <>
                  <Icon name="sparkles" size={11} />
                  今天开始
                </>
              )}
            </span>
            <span className="dw-layer-tag">桌面置底</span>
          </div>
        </header>

        {state?.ghost && (
          <div className="dw-banner dw-banner--ghost" data-stop-open>
            <span>计时器当前为鼠标穿透状态</span>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void window.luminaDesktop?.setGhost?.(false);
              }}
            >
              恢复交互
            </button>
          </div>
        )}

        {!focusing && recovery && (
          <div className="dw-banner dw-banner--warn">
            <Icon name="refresh" size={13} />
            <span>
              检测到未完成记录（
              {Math.max(1, Math.round(recovery.summary.elapsedSec / 60))} 分钟）· 点击恢复
            </span>
          </div>
        )}

        {!focusing && !recovery && state?.latestFinished && (
          <div className="dw-banner dw-banner--accent">
            <Icon name="sparkles" size={13} />
            <span>
              本轮完成 {state.latestFinished.session.minutes} 分钟 · 点击查看复盘
            </span>
          </div>
        )}

        {focusing && state ? (
          <div className="dw-live">
            <div className="dw-live-head">
              <span>
                <i className="rec-dot" />
                {scene.name} · {state.paused ? "已暂停" : "实时记录中"}
                {state.timelapseEnabled && (
                  <em className="dw-lapse-tag">
                    LAPSE {state.timelapseFrames ?? 0}帧
                  </em>
                )}
              </span>
              <b>{state.countUp ? "正计时" : `${Math.round(focusProgress * 100)}%`}</b>
            </div>

            <div className="dw-live-progress">
              <i style={{ width: `${Math.round(focusProgress * 100)}%` }} />
            </div>

            <div className="dw-live-grid">
              <div>
                <span>已专注</span>
                <b>{formatClock(state.elapsedSec)}</b>
              </div>
              <div>
                <span>有效输入</span>
                <b>{state.netInput.toLocaleString("zh-CN")}</b>
                <em>字</em>
              </div>
              <div>
                <span>实时 KPM</span>
                <b>{state.kpm}</b>
              </div>
              <div>
                <span>实时 CPM</span>
                <b>{state.cpm}</b>
              </div>
            </div>

            {(settings.kpmGameEnabled ?? true) && (
              <OrbitCompanion
                distance={state.orbitDistance ?? 0}
                careerDistance={
                  computeCareerOrbitStats(sessions, state.orbitDistance ?? 0)
                    .totalDistance
                }
                kpm={state.kpm}
                deleteRate={state.deleteRate}
                scene={state.scene}
                paused={state.paused}
                lowPower={settings.lowPower}
                skin={settings.kpmGameSkin ?? "orbit"}
                velocity={state.orbitVelocity}
                resonanceSec={state.orbitResonanceSec}
                compact
                onToggleSkin={() => {
                  const nextSkin = cycleKpmGameSkin(
                    settings.kpmGameSkin ?? "orbit",
                  );
                  const nextSettings: Settings = {
                    ...readStoredSettings(),
                    ...settings,
                    kpmGameSkin: nextSkin,
                  };
                  setSettings(nextSettings);
                  window.localStorage.setItem(
                    SETTINGS_STORAGE_KEY,
                    JSON.stringify(nextSettings),
                  );
                  window.luminaDesktop?.notifySettingsChanged?.(nextSettings);
                }}
              />
            )}

            <TodayRhythmChart
              sessions={today.sessions}
              liveState={state}
              isToday
              variant="widget"
              onSelectOverview={() => openFullApp("dashboard")}
            />

            <div className="dw-today-strip">
              <span>今日已完成 {today.sessions.length} 段 · 点击打开主界面</span>
              <b>累计 {formatMinutes(todayTotals.minutes)}</b>
            </div>
          </div>
        ) : (
          <div className="dw-overview">
            <div className="dw-hero">
              <div>
                <span>{resting ? "休息放松中 · 今日专注" : "今日已专注"}</span>
                <strong>
                  {todayTotals.minutes >= 60 ? (
                    <>
                      {Math.floor(todayTotals.minutes / 60)}
                      <em>h</em> {todayTotals.minutes % 60}
                      <em>m</em>
                    </>
                  ) : (
                    <>
                      {todayTotals.minutes}
                      <em>m</em>
                    </>
                  )}
                </strong>
              </div>
              <div className="dw-hero-side">
                <span>本周累计</span>
                <b>{formatMinutes(week.current)}</b>
              </div>
            </div>

            <div className="dw-metrics">
              <div>
                <span>有效输入</span>
                <b>{todayTotals.netInput.toLocaleString("zh-CN")}</b>
                <em>字</em>
                <small>修正 {(todayTotals.deleteRate * 100).toFixed(1)}%</small>
              </div>
              <div>
                <span>平均 KPM</span>
                <b>{todayTotals.kpm}</b>
                <em>键/分</em>
                <small>CPM {todayTotals.cpm}</small>
              </div>
              <div>
                <span>今日分段</span>
                <b>{today.sessions.length}</b>
                <em>段</em>
                <small>{bestHour ? `峰值 ${bestHour}` : "待记录"}</small>
              </div>
            </div>

            <TodayRhythmChart
              sessions={today.sessions}
              liveState={state}
              isToday
              variant="widget"
              onSelectOverview={() => openFullApp(`day:${today.key}`)}
            />

            <div className="dw-heat" data-stop-open>
              <div className="dw-heat-head">
                <span>近 22 周热力 · 点击格子回顾</span>
                <span className="dw-heat-legend">
                  少
                  {[0, 1, 2, 3, 4].map((lvl) => (
                    <i key={lvl} className={`heat-cell level-${lvl}`} />
                  ))}
                  多
                </span>
              </div>
              <div
                className="dw-heat-grid"
                style={{
                  gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))`,
                }}
              >
                {columns.map((weekCol) =>
                  weekCol.cells.map((cell) => (
                    <button
                      key={cell.key}
                      type="button"
                      disabled={cell.future}
                      title={`${cell.key} · ${cell.minutes} 分钟（点击回顾当日数据）`}
                      className={`heat-cell dw-heat-cell-btn level-${cell.level} ${
                        cell.future ? "is-future" : ""
                      }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (!cell.future) {
                          openFullApp(`day:${cell.key}`);
                        }
                      }}
                    />
                  )),
                )}
              </div>
            </div>
          </div>
        )}

        <footer className="dw-foot">
          <span>
            <i className="dw-priv-dot" />
            仅本机 SQLite · 无网络请求
          </span>
          <span className="dw-open-cta">
            点击查看完整应用
            <Icon name="chevron-right" size={13} />
          </span>
        </footer>
      </div>
    </div>
  );
}
