import { appLabel, ghostShortcut } from "../lib/buildInfo";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { SceneId, Settings } from "../types";
import {
  applyThemeVars,
  formatClock,
  readStoredSettings,
  SCENES,
  sceneById,
  SETTINGS_STORAGE_KEY,
} from "../lib/data";
import {
  countUpMilestones,
  cycleTimerDisplayMode,
  formatEstimatedEndTime,
  formatFuzzyClock,
  normalizeTimerDisplayMode,
  resolveTimerFlowState,
  TIMER_MODE_LABELS,
} from "../lib/timerDisplay";
import { getActiveBreakProgress, getRoutineById } from "../lib/restRoutines";
import { resolveOrbitStatus } from "../lib/kpmGame";
import { Icon } from "./icons";
import { TimerRing } from "./TimerRing";

const PRESETS = [25, 50, 90];

const DEFAULT_STATE: DesktopState = {
  mode: "idle",
  paused: false,
  scene: "writing",
  durationMin: 25,
  breakMin: 5,
  countUp: false,
  plannedSec: 1500,
  elapsedSec: 0,
  restTotalSec: 300,
  restElapsedSec: 0,
  kpm: 0,
  cpm: 0,
  keyCount: 0,
  typingKeys: 0,
  deleteCount: 0,
  clickCount: 0,
  wheelCount: 0,
  netInput: 0,
  deleteRate: 0,
  curve: [],
  driftAlert: false,
  ghost: false,
  latestFinished: null,
};

export function TimerWidget() {
  const [state, setState] = useState<DesktopState>(DEFAULT_STATE);
  const [settings, setSettings] = useState<Settings>(() => readStoredSettings());
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [focusActionError, setFocusActionError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    started: boolean;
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

    const unsubSettings = api?.onSettingsUpdated?.((payload) => {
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
      unsubSettings?.();
      unsubTheme?.();
    };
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

    const unsubState = api.onFocusState?.((next) => {
      if (alive) setState(next);
    });

    return () => {
      alive = false;
      unsubState?.();
    };
  }, []);

  useEffect(() => {
    if (state.mode !== "idle" && presetsOpen) {
      setPresetsOpen(false);
    }
  }, [presetsOpen, state.mode]);

  const driftVisible =
    state.mode === "focusing" && state.driftAlert && !state.ghost;
  const postureAlertVisible =
    state.mode === "focusing" &&
    Boolean(state.postureEnabled) &&
    Boolean(state.postureAlert) &&
    !state.ghost;

  useEffect(() => {
    window.luminaDesktop?.setTimerExpanded?.(
      (state.mode === "idle" && presetsOpen) || driftVisible || postureAlertVisible,
    );
  }, [driftVisible, postureAlertVisible, presetsOpen, state.mode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.code === "Space" &&
        !event.altKey &&
        !event.metaKey &&
        state.mode !== "idle"
      ) {
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
        event.preventDefault();
        void window.luminaDesktop?.togglePause?.();
      }
      if (event.code === "Escape" && state.ghost) {
        void window.luminaDesktop?.setGhost?.(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state.ghost, state.mode]);

  const updateConfig = useCallback(
    (patch: Partial<DesktopFocusConfig>) => {
      const next: DesktopFocusConfig = {
        durationMin: patch.durationMin ?? state.durationMin,
        breakMin: patch.breakMin ?? state.breakMin,
        scene: patch.scene ?? state.scene,
        countUp: patch.countUp ?? state.countUp,
      };
      setState((prev) => ({
        ...prev,
        ...next,
        plannedSec: next.countUp ? 0 : next.durationMin * 60,
      }));
      void window.luminaDesktop?.setFocusConfig?.(next);
    },
    [state.breakMin, state.countUp, state.durationMin, state.scene],
  );

  const cycleScene = () => {
    const idx = SCENES.findIndex((item) => item.id === state.scene);
    const next = SCENES[(idx + 1) % SCENES.length];
    updateConfig({ scene: next.id as SceneId });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, input, [data-no-drag]")) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      started: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = Math.abs(event.screenX - drag.startX);
    const dy = Math.abs(event.screenY - drag.startY);
    if (!drag.started && (dx >= 3 || dy >= 3)) {
      drag.started = true;
      setDragging(true);
      window.luminaDesktop?.dragStart(drag.startX, drag.startY);
    }
    if (drag.started) {
      window.luminaDesktop?.dragMove(event.screenX, event.screenY);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (drag.started) {
      window.luminaDesktop?.dragEnd();
      setDragging(false);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const timerMode = normalizeTimerDisplayMode(settings.timerDisplayMode);

  const cycleTimerMode = () => {
    const nextMode = cycleTimerDisplayMode(timerMode);
    const nextSettings: Settings = {
      ...readStoredSettings(),
      ...settings,
      timerDisplayMode: nextMode,
    };
    setSettings(nextSettings);
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(nextSettings));
    window.luminaDesktop?.notifySettingsChanged?.(nextSettings);
  };

  const scene = sceneById(state.scene);
  useEffect(() => {
    setFocusActionError(null);
  }, [state.mode]);

  const isFocusing = state.mode === "focusing";
  const isResting = state.mode === "resting";
  const isIdle = state.mode === "idle";

  const focusRemaining = state.countUp
    ? state.elapsedSec
    : Math.max(0, state.plannedSec - state.elapsedSec);
  const restRemaining = Math.max(0, state.restTotalSec - state.restElapsedSec);

  const clockText = isFocusing
    ? timerMode === "fuzzy"
      ? formatFuzzyClock(
          focusRemaining,
          state.elapsedSec,
          state.plannedSec,
          state.countUp,
        )
      : formatClock(focusRemaining)
    : isResting
      ? formatClock(restRemaining)
      : state.countUp
        ? "00:00"
        : formatClock(state.durationMin * 60);

  const etaLabel = isFocusing
    ? formatEstimatedEndTime(focusRemaining, {
        paused: state.paused,
        countUp: state.countUp,
        prefix: "预计",
      })
    : isResting
      ? formatEstimatedEndTime(restRemaining, {
          paused: state.paused,
          prefix: "恢复",
        })
      : null;

  const subLabel = state.finishSaveFailed
    ? "保存失败 · 点击结束重试"
    : focusActionError ?? (isFocusing
    ? state.paused
      ? "已暂停"
      : etaLabel
        ? `${state.countUp ? "正计时" : "剩余"} · ${etaLabel}`
        : state.countUp
          ? "正计时"
          : "剩余"
    : isResting
      ? state.paused
        ? "休息暂停"
        : etaLabel
          ? `休息 · ${etaLabel}`
          : "剩余休息"
      : state.countUp
        ? "正计时"
        : `专注时长 · ${TIMER_MODE_LABELS[timerMode]}`);

  const flowState = resolveTimerFlowState({
    active: isFocusing,
    paused: state.paused,
    countUp: state.countUp,
    remainingSec: focusRemaining,
    kpm: state.kpm,
  });

  const restRoutine = isResting ? getRoutineById(state.restRoutineId) : null;
  const restStepInfo =
    isResting && restRoutine
      ? getActiveBreakProgress(restRoutine, state.restTotalSec, state.restElapsedSec)
      : null;

  const orbitStatus =
    isFocusing && (settings.kpmGameEnabled ?? true)
      ? resolveOrbitStatus({
          distance: state.orbitDistance ?? 0,
          kpm: state.kpm,
          deleteRate: state.deleteRate,
          scene: state.scene,
          paused: state.paused,
        })
      : null;

  const progress = isFocusing
    ? state.countUp
      ? (state.elapsedSec % 900) / 900
      : Math.min(1, state.elapsedSec / Math.max(1, state.plannedSec))
    : isResting
      ? Math.min(1, state.restElapsedSec / Math.max(1, state.restTotalSec))
      : state.countUp
        ? 0.32
        : 0.05;

  return (
    <div className="tw-root">
      <div
        className={`tw-card ${isFocusing ? "is-focusing" : ""} ${
          isResting ? "is-resting" : ""
        } ${state.paused ? "is-paused" : ""} ${state.ghost ? "is-ghost" : ""} ${
          dragging ? "is-dragging" : ""
        } ${settings.lowPower ? "is-low-power" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <header className="tw-head">
          <div className="tw-status">
            <i className="tw-dot" />
            <span>
              {isFocusing
                ? `${scene.name} · ${state.paused ? "已暂停" : "专注中"}`
                : isResting
                  ? "休息放松中"
                  : `澄镜计时 · ${scene.name}`}
            </span>
            <em className="tw-pin-badge">置顶</em>
            {appLabel && <span className="build-label">{appLabel}</span>}
          </div>

          <div className="tw-head-actions">
            <button
              type="button"
              className="tw-icon-btn"
              onClick={() => window.luminaDesktop?.openMain?.("dashboard")}
              title="打开软件主界面（专注中也可随时查看）"
              aria-label="打开软件主界面"
            >
              <Icon name="layout" size={13} />
            </button>
            {isIdle && (
              <button
                type="button"
                className={`tw-icon-btn ${presetsOpen ? "is-active" : ""}`}
                onClick={() => setPresetsOpen((prev) => !prev)}
                title={presetsOpen ? "收起计时设置" : "调整时长与场景"}
                aria-label={presetsOpen ? "收起计时设置" : "调整时长与场景"}
                aria-expanded={presetsOpen}
              >
                <Icon name="chevron-down" size={14} />
              </button>
            )}
            {isFocusing && (
              <button
                type="button"
                className={`tw-icon-btn ${state.ghost ? "is-active" : ""}`}
                onClick={() => void window.luminaDesktop?.setGhost?.(!state.ghost)}
                title={`鼠标穿透 (${ghostShortcut})`}
                aria-label="切换鼠标穿透"
              >
                <Icon name="eye" size={14} />
              </button>
            )}
            <button
              type="button"
              className="tw-icon-btn tw-icon-btn--quit"
              onClick={() => window.luminaDesktop?.quitApp?.()}
              title="退出澄镜专注"
              aria-label="退出澄镜专注"
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        </header>

        <div className="tw-body">
          <div className="tw-timer">
            <TimerRing
              size={64}
              stroke={3}
              progress={progress}
              tone={isResting ? "rest" : "accent"}
              visualMode={isResting ? "classic" : timerMode}
              phases={isFocusing && !state.countUp}
              milestones={isFocusing && state.countUp ? countUpMilestones(state.elapsedSec) : 0}
              flowState={flowState}
              lowPower={settings.lowPower}
              className="timer-ring--mini"
            >
              <span
                className={`cap-pip ${state.paused ? "is-paused" : ""} ${
                  isResting ? "is-rest" : ""
                }`}
              />
            </TimerRing>
            <button
              type="button"
              className="tw-clock tw-clock--btn"
              data-no-drag
              onClick={cycleTimerMode}
              title={`点击切换计时表盘（当前：${TIMER_MODE_LABELS[timerMode]}）`}
            >
              <strong className={timerMode === "fuzzy" && isFocusing ? "is-fuzzy" : ""}>
                {clockText}
              </strong>
              <span>{subLabel}</span>
            </button>
          </div>

          <div className="tw-controls">
            {isIdle && (
              <>
                <button
                  type="button"
                  className="tw-chip"
                  onClick={cycleScene}
                  title="点击切换学习场景"
                >
                  {scene.name}
                </button>
                <button
                  type="button"
                  className="tw-start-btn"
                  onClick={() => {
                    setPresetsOpen(false);
                    setFocusActionError(null);
                    void window.luminaDesktop?.startFocus?.(
                      {
                        durationMin: state.durationMin,
                        breakMin: state.breakMin,
                        scene: state.scene,
                        countUp: state.countUp,
                        timelapse: state.timelapseEnabled ?? true,
                        posture: state.postureEnabled ?? true,
                      },
                      false,
                    )?.catch(() => setFocusActionError("无法开始 · 请检查主窗口"));
                  }}
                >
                  <Icon name="play" size={14} />
                  开始
                </button>
              </>
            )}

            {isFocusing && (
              <>
                {state.postureEnabled && (state.postureScore ?? 0) > 0 && (
                  <div
                    className={`tw-mini-posture ${
                      state.postureAlert ? "is-alert" : ""
                    }`}
                    title={
                      state.postureAlert
                        ? state.postureReason || "需要调整坐姿"
                        : `本轮坐姿达标率 ${state.postureScore}%`
                    }
                  >
                    <span>体态</span>
                    <b>{state.postureScore}%</b>
                  </div>
                )}
                <div className="tw-mini-kpm" title="最近 60 秒按键频率">
                  <span>KPM</span>
                  <b>{state.kpm}</b>
                </div>
                <button
                  type="button"
                  className="tw-act-btn"
                  disabled={state.finishSaveFailed}
                  onClick={() => void window.luminaDesktop?.togglePause?.()}
                  title={state.paused ? "继续专注 (空格)" : "暂停专注 (空格)"}
                  aria-label={state.paused ? "继续专注" : "暂停专注"}
                >
                  <Icon name={state.paused ? "play" : "pause"} size={14} />
                </button>
                <button
                  type="button"
                  className="tw-act-btn tw-act-btn--stop"
                  onClick={() => void window.luminaDesktop?.finishFocus?.()?.catch(() => undefined)}
                  title={state.finishSaveFailed ? "重试保存专注记录" : "结束本轮并保存"}
                  aria-label={state.finishSaveFailed ? "重试保存专注记录" : "结束本轮并保存"}
                >
                  <Icon name="stop" size={13} />
                </button>
                <button
                  type="button"
                  className="tw-act-btn tw-act-btn--cancel"
                  onClick={() => {
                    setFocusActionError(null);
                    void window.luminaDesktop?.cancelFocus?.()?.catch(() => setFocusActionError("未能放弃本轮 · 请重试"));
                  }}
                  title="放弃本轮（不保存）"
                  aria-label="放弃本轮"
                >
                  <Icon name="close" size={13} />
                </button>
              </>
            )}

            {isResting && (
              <>
                <button
                  type="button"
                  className="tw-act-btn"
                  onClick={() => void window.luminaDesktop?.togglePause?.()}
                  title={state.paused ? "继续休息" : "暂停休息"}
                  aria-label={state.paused ? "继续休息" : "暂停休息"}
                >
                  <Icon name={state.paused ? "play" : "pause"} size={14} />
                </button>
                <button
                  type="button"
                  className="tw-chip tw-chip--rest"
                  onClick={() => void window.luminaDesktop?.finishRest?.()}
                >
                  跳过休息
                </button>
              </>
            )}
          </div>
        </div>

        {isResting && restRoutine && restStepInfo && (
          <div className="tw-rest-cue-bar" data-no-drag>
            <button
              type="button"
              className="tw-rest-cue-main"
              onClick={() => window.luminaDesktop?.openMain?.("rest")}
              title="打开全屏休息伴学跟做页"
            >
              <span className="tw-rest-cue-tag">
                {restRoutine.shortTitle} {restStepInfo.stepIndex + 1}/
                {restStepInfo.steps.length}
              </span>
              <b>{restStepInfo.step.title}</b>
              <em>{formatClock(restStepInfo.stepRemainingSec)}</em>
            </button>
            <button
              type="button"
              className="tw-rest-cue-shuffle"
              onClick={() => void window.luminaDesktop?.shuffleRestRoutine?.()}
              title="换一套休息引导"
              aria-label="换一套休息引导"
            >
              <Icon name="refresh" size={11} />
            </button>
          </div>
        )}

        {isIdle && state.latestFinished && !presetsOpen && (
          <div className="tw-finished-bar">
            <span>
              刚完成 {state.latestFinished.session.minutes} 分钟 · 有效输入{" "}
              {state.latestFinished.netInput} 字
            </span>
            <button
              type="button"
              className="tw-finished-rest"
              onClick={() => void window.luminaDesktop?.startRest?.(state.breakMin)}
            >
              休息 {state.breakMin}m
            </button>
            <button
              type="button"
              className="tw-finished-close"
              onClick={() => window.luminaDesktop?.clearLatestFinished?.()}
              aria-label="忽略提示"
            >
              <Icon name="close" size={11} />
            </button>
          </div>
        )}

        {isIdle && presetsOpen && (
          <div className="tw-drawer">
            <div className="tw-presets">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={
                    !state.countUp && state.durationMin === preset ? "is-active" : ""
                  }
                  onClick={() => updateConfig({ durationMin: preset, countUp: false })}
                >
                  {preset}m
                </button>
              ))}
              <button
                type="button"
                className={state.countUp ? "is-active" : ""}
                onClick={() => updateConfig({ countUp: true })}
              >
                ∞ 正计时
              </button>
              <div className="tw-stepper">
                <button
                  type="button"
                  onClick={() =>
                    updateConfig({
                      durationMin: Math.max(5, state.durationMin - 5),
                      countUp: false,
                    })
                  }
                  aria-label="减少 5 分钟"
                >
                  -
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateConfig({
                      durationMin: Math.min(180, state.durationMin + 5),
                      countUp: false,
                    })
                  }
                  aria-label="增加 5 分钟"
                >
                  +
                </button>
              </div>
            </div>
            <div className="tw-scenes">
              {SCENES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={state.scene === item.id ? "is-active" : ""}
                  onClick={() => updateConfig({ scene: item.id })}
                >
                  {item.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {driftVisible && !postureAlertVisible && (
          <div className="tw-drawer tw-drift">
            <div className="tw-drift-copy">
              <b>节奏慢下来了</b>
              <span>是在深度思考，还是有点分心了？</span>
            </div>
            <div className="tw-drift-actions">
              <button
                type="button"
                className="tw-chip"
                onClick={() => void window.luminaDesktop?.snoozeDrift?.(15)}
              >
                15 分钟免扰
              </button>
              <button
                type="button"
                className="tw-chip tw-chip--accent"
                onClick={() => void window.luminaDesktop?.snoozeDrift?.(0)}
              >
                继续聚焦
              </button>
            </div>
          </div>
        )}

        {postureAlertVisible && (
          <div className="tw-drawer tw-drift tw-posture">
            <div className="tw-drift-copy">
              <b>坐姿守护提醒</b>
              <span>{state.postureReason || "肩颈偏斜持续超过 15 秒，稍微坐直吧"}</span>
            </div>
            <div className="tw-drift-actions">
              <button
                type="button"
                className="tw-chip"
                onClick={() => void window.luminaDesktop?.snoozePosture?.(5)}
              >
                5 分钟免扰
              </button>
              <button
                type="button"
                className="tw-chip tw-chip--accent"
                onClick={() => void window.luminaDesktop?.snoozePosture?.(0)}
              >
                已坐直
              </button>
            </div>
          </div>
        )}

        {orbitStatus && (
          <div
            className={`tw-orbit-track is-${orbitStatus.band}`}
            title={`${orbitStatus.waypoint.name} · ${orbitStatus.distance.toFixed(1)} ly (${orbitStatus.bandLabel})`}
          >
            <i
              style={{
                width: `${Math.max(6, Math.round(orbitStatus.progressToNext * 100))}%`,
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
