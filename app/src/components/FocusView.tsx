import { ghostShortcut, ghostShortcutCode } from "../lib/buildInfo";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type {
  FocusConfig,
  KpmGameSkin,
  OnFinish,
  TimerDisplayMode,
} from "../types";
import { formatClock, sceneById } from "../lib/data";
import {
  countUpMilestones,
  formatEstimatedEndTime,
  formatFuzzyClock,
  resolveTimerFlowState,
  TIMER_MODE_LABELS,
} from "../lib/timerDisplay";
import { Icon } from "./icons";
import { OrbitCompanion } from "./OrbitCompanion";
import { TimerRing } from "./TimerRing";
import { Sparkline } from "./Sparkline";
import { FocusScene } from "./FocusScene";

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const matchesPostureWarn = (status?: string) =>
  status === "slouch" || status === "too_close" || status === "tilt";

export function FocusView({
  config,
  production,
  compact,
  autoSnap,
  timerDisplayMode = "classic",
  lowPower = true,
  kpmGameEnabled = true,
  kpmGameSkin = "orbit",
  onCycleTimerMode,
  onToggleOrbitSkin,
  externalState,
  onFinish,
  onCancel,
  onBackToDashboard,
  onCollapse,
  onToast,
}: {
  config: FocusConfig;
  production: boolean;
  compact: boolean;
  autoSnap: boolean;
  timerDisplayMode?: TimerDisplayMode;
  lowPower?: boolean;
  kpmGameEnabled?: boolean;
  kpmGameSkin?: KpmGameSkin;
  onCycleTimerMode?: () => void;
  onToggleOrbitSkin?: () => void;
  externalState?: DesktopState | null;
  onFinish: OnFinish;
  onCancel: () => void;
  onBackToDashboard?: () => void;
  onCollapse?: () => void;
  onToast: (message: string) => void;
}) {
  const syncedMode = Boolean(externalState || window.luminaDesktop?.supportsDesktopWidget);
  const scene = sceneById(externalState?.scene ?? config.scene);
  const durationSec = (externalState?.durationMin ?? config.durationMin) * 60;
  const [elapsed, setElapsed] = useState(0);
  const elapsedRef = useRef(0);
  const [paused, setPaused] = useState(false);
  const wasPausedRef = useRef(false);
  const [ghost, setGhost] = useState(false);
  const [postureAlert, setPostureAlert] = useState(false);
  const [postureWatch, setPostureWatch] = useState(false);
  const [postureReason, setPostureReason] = useState<string | null>(null);
  const [drift, setDrift] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [live, setLive] = useState({
    elapsedSec: 0,
    keyCount: 0,
    typingKeys: 0,
    deleteCount: 0,
    clickCount: 0,
    wheelCount: 0,
  });
  const [capsulePos, setCapsulePos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const [telemetry, setTelemetry] = useState(() => ({
    kpm: production ? 0 : scene.baseKpm,
    cpm: production ? 0 : scene.baseCpm,
    history: Array.from({ length: 20 }, (_, index) =>
      production
        ? 0
        : Math.round(scene.baseKpm * (0.9 + Math.sin(index / 3) * 0.08)),
    ),
  }));
  const finishedRef = useRef(false);
  const telemetryStoppedRef = useRef(false);
  const kpmSamplesRef = useRef<
    Array<{ t: number; kpm: number; cpm: number }>
  >([]);
  const lastGhostToggleRef = useRef(0);
  const viewRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const capsuleRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    width: number;
    height: number;
    maxX: number;
    maxY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!externalState) return;
    setElapsed(externalState.elapsedSec);
    elapsedRef.current = externalState.elapsedSec;
    setPaused(externalState.paused);
    setGhost(externalState.ghost);
    setDrift(externalState.driftAlert);
    setPostureAlert(Boolean(externalState.postureAlert));
    setPostureWatch(
      Boolean(
        externalState.postureEnabled &&
          (externalState.postureAlert ||
            matchesPostureWarn(externalState.postureStatus)),
      ),
    );
    setPostureReason(externalState.postureReason ?? null);
    setLive({
      elapsedSec: externalState.elapsedSec,
      keyCount: externalState.keyCount,
      typingKeys: externalState.typingKeys,
      deleteCount: externalState.deleteCount,
      clickCount: externalState.clickCount,
      wheelCount: externalState.wheelCount,
    });
    setTelemetry((previous) => ({
      kpm: externalState.kpm,
      cpm: externalState.cpm,
      history: [...previous.history.slice(-23), externalState.kpm],
    }));
  }, [externalState]);

  const finish = useCallback(() => {
    if (syncedMode) {
      void window.luminaDesktop?.finishFocus?.()?.catch(() => {
        onToast("专注保存失败 · 请再次点击结束重试");
      });
      return;
    }
    if (finishedRef.current) return;
    finishedRef.current = true;
    const seconds = clamp(elapsedRef.current, 1, config.countUp ? 86_400 : durationSec);
    const base = {
      elapsedSeconds: seconds,
      plannedSeconds: durationSec,
      scene: config.scene,
      timelapse: config.timelapse,
      posture: config.posture,
    };
    if (production) {
      telemetryStoppedRef.current = true;
      const zeroStats = {
        netInput: 0,
        deleteRate: 0,
        kpm: 0,
        cpm: 0,
        curve: [],
        keyCount: 0,
        clickCount: 0,
        deleteCount: 0,
      };
      const api = window.luminaDesktop;
      if (!api?.stopTelemetry) {
        onFinish({ ...base, stats: zeroStats });
        return;
      }
      api
        .stopTelemetry()
        .then((summary) =>
          onFinish({
            ...base,
            stats: {
              netInput: summary.netInput,
              deleteRate: summary.deleteRate,
              kpm: summary.kpm,
              cpm: summary.cpm,
              curve: summary.curve,
              keyCount: summary.keyCount,
              clickCount: summary.clickCount,
              deleteCount: summary.deleteCount,
            },
          }),
        )
        .catch(() => onFinish({ ...base, stats: zeroStats }));
      return;
    }
    onFinish(base);
  }, [
    config.countUp,
    config.posture,
    config.scene,
    config.timelapse,
    durationSec,
    onFinish,
    onToast,
    production,
    syncedMode,
  ]);

  useEffect(() => {
    if (syncedMode || paused) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = (now - last) / 1000;
      last = now;
      setElapsed((previous) => {
        const next = previous + delta;
        elapsedRef.current = next;
        return next;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [paused, syncedMode]);

  useEffect(() => {
    if (!syncedMode && !config.countUp && elapsed >= durationSec) finish();
  }, [config.countUp, durationSec, elapsed, finish, syncedMode]);

  useEffect(() => {
    if (syncedMode || !production || !window.luminaDesktop) return;
    const api = window.luminaDesktop;
    let alive = true;
    telemetryStoppedRef.current = false;
    const applySnapshot = (snapshot: TelemetrySnapshot) => {
      if (!alive) return;
      kpmSamplesRef.current.push({
        t: snapshot.elapsedSec,
        kpm: snapshot.kpm,
        cpm: snapshot.cpm,
      });
      if (kpmSamplesRef.current.length > 2400) {
        kpmSamplesRef.current = kpmSamplesRef.current.slice(-2400);
      }
      setLive({
        elapsedSec: snapshot.elapsedSec,
        keyCount: snapshot.keyCount,
        typingKeys: snapshot.typingKeys,
        deleteCount: snapshot.deleteCount,
        clickCount: snapshot.clickCount,
        wheelCount: snapshot.wheelCount,
      });
      setTelemetry((previous) => ({
        kpm: snapshot.kpm,
        cpm: snapshot.cpm,
        history: [...previous.history.slice(-23), snapshot.kpm],
      }));
    };
    api
      .startTelemetry({
        scene: config.scene,
        plannedSec: durationSec,
        timelapse: config.timelapse,
        posture: config.posture,
      })
      .then((result) => {
        if (!alive) return;
        if (!result.ok) {
          onToast("全局键鼠监听不可用 · 本次只记录时长");
          return;
        }
        applySnapshot(result.snapshot);
      })
      .catch(() => {
        if (alive) onToast("全局键鼠监听不可用 · 本次只记录时长");
      });
    api.onTelemetryTick(applySnapshot);
    return () => {
      alive = false;
      api.offTelemetryTick();
      if (!telemetryStoppedRef.current) {
        telemetryStoppedRef.current = true;
        api.stopTelemetry().catch(() => {});
      }
    };
  }, [
    config.posture,
    config.scene,
    config.timelapse,
    durationSec,
    onToast,
    production,
    syncedMode,
  ]);

  useEffect(() => {
    if (syncedMode || !production) return;
    if (paused) {
      wasPausedRef.current = true;
      window.luminaDesktop?.pauseTelemetry();
    } else if (wasPausedRef.current) {
      wasPausedRef.current = false;
      window.luminaDesktop?.resumeTelemetry();
    }
  }, [paused, production, syncedMode]);

  useEffect(() => {
    if (syncedMode || production || paused) return;
    const timer = window.setInterval(() => {
      setTelemetry((previous) => {
        const wave = Math.sin(Date.now() / 7600) * scene.baseKpm * 0.12;
        const target = scene.baseKpm + wave;
        const kpm = clamp(
          previous.kpm + (target - previous.kpm) * 0.22 + (Math.random() - 0.5) * 12,
          scene.baseKpm * 0.42,
          scene.baseKpm * 1.45,
        );
        const cpm = clamp(
          previous.cpm + (Math.random() - 0.5) * 4,
          Math.max(2, scene.baseCpm * 0.5),
          scene.baseCpm * 1.8,
        );
        return {
          kpm: Math.round(kpm),
          cpm: Math.round(cpm),
          history: [...previous.history.slice(-23), kpm],
        };
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [paused, production, scene.baseCpm, scene.baseKpm, syncedMode]);

  useEffect(() => {
    if (syncedMode || production || !config.posture || paused) return;
    const show = window.setTimeout(() => {
      setPostureAlert(true);
      setPostureWatch(true);
    }, 13_000);
    const hide = window.setTimeout(() => {
      setPostureAlert(false);
      setPostureWatch(false);
    }, 20_000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, [config.posture, paused, production, syncedMode]);

  useEffect(() => {
    if (syncedMode || production) return;
    if (config.scene !== "writing" || snoozed || paused) return;
    const timer = window.setTimeout(() => setDrift(true), 36_000);
    return () => window.clearTimeout(timer);
  }, [config.scene, paused, production, snoozed, syncedMode]);

  useEffect(() => {
    if (
      syncedMode ||
      !production ||
      config.scene !== "writing" ||
      snoozed ||
      paused ||
      drift
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (snoozed || paused || drift) return;
      const curElapsed = elapsedRef.current;
      if (curElapsed < 300) return;
      const samples = kpmSamplesRef.current;
      const baselineSamples = samples.filter((sample) => sample.t <= 300);
      const recent = samples.filter((sample) => sample.t >= curElapsed - 180);
      if (baselineSamples.length < 30 || recent.length < 60) return;
      const mean = (values: number[]) =>
        values.reduce((sum, value) => sum + value, 0) / values.length;
      const baseline = mean(baselineSamples.map((sample) => sample.kpm));
      const recentKpm = mean(recent.map((sample) => sample.kpm));
      const recentCpm = mean(recent.map((sample) => sample.cpm));
      if (baseline >= 25 && recentKpm < baseline * 0.25 && recentCpm < 3) {
        setDrift(true);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [config.scene, drift, paused, production, snoozed, syncedMode]);

  const toggleGhost = useCallback(() => {
    if (syncedMode) {
      void window.luminaDesktop?.setGhost?.(!ghost);
      return;
    }
    const now = Date.now();
    if (now - lastGhostToggleRef.current < 260) return;
    lastGhostToggleRef.current = now;
    const next = !ghost;
    setGhost(next);
    onToast(
      next
        ? "鼠标穿透已开启 · 按 ⌥ ⇧ G 关闭"
        : "鼠标穿透已关闭，胶囊恢复可交互",
    );
  }, [ghost, onToast, syncedMode]);

  useEffect(() => {
    if (!compact || syncedMode) return;
    const api = window.luminaDesktop;
    if (!api) return;
    if (ghost) {
      api.setClickThrough(true);
      return () => api.setClickThrough(false);
    }

    if (api.supportsAutoClickThrough === false) return;

    let inside = false;
    const onMove = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const over = Boolean(
        target?.closest(
          ".capsule-shell, .capsule, .capsule-label, .capsule-panel, .capsule-toast, .drift-bubble",
        ),
      );
      if (over !== inside) {
        inside = over;
        api.setClickThrough(!over);
      }
    };
    api.setClickThrough(true);
    window.addEventListener("mousemove", onMove, true);
    return () => {
      window.removeEventListener("mousemove", onMove, true);
      api.setClickThrough(false);
    };
  }, [compact, ghost, syncedMode]);

  useEffect(() => {
    if (!compact || syncedMode) return;
    window.luminaDesktop?.onGhostToggle(toggleGhost);
    return () => window.luminaDesktop?.offGhostToggle();
  }, [compact, syncedMode, toggleGhost]);

  useEffect(() => {
    if (!compact || syncedMode) return;
    window.luminaDesktop?.setCompactExpanded(
      panelOpen || postureAlert || (drift && !ghost),
    );
    return () => window.luminaDesktop?.setCompactExpanded(false);
  }, [compact, drift, ghost, panelOpen, postureAlert, syncedMode]);

  const togglePauseAction = useCallback(() => {
    if (syncedMode) {
      void window.luminaDesktop?.togglePause?.();
    } else {
      setPaused((previous) => !previous);
    }
  }, [syncedMode]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!syncedMode && event.altKey && event.shiftKey && event.code === ghostShortcutCode) {
        event.preventDefault();
        toggleGhost();
      }
      if (event.code === "Space" && !event.altKey && !event.metaKey) {
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
        event.preventDefault();
        togglePauseAction();
      }
      if (event.code === "Escape" && ghost) {
        if (syncedMode) void window.luminaDesktop?.setGhost?.(false);
        else {
          setGhost(false);
          onToast("鼠标穿透已关闭");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ghost, onToast, syncedMode, toggleGhost, togglePauseAction]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    const element = capsuleRef.current;
    if (!element) return;
    if (compact) {
      event.preventDefault();
      window.luminaDesktop?.dragStart(event.screenX, event.screenY);
      setDragging(true);
      element.setPointerCapture(event.pointerId);
      return;
    }
    const wrap = wrapRef.current;
    const container = viewRef.current;
    if (!wrap || !container) return;
    const wrapRect = wrap.getBoundingClientRect();
    const viewRect = container.getBoundingClientRect();
    dragRef.current = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: wrapRect.left - viewRect.left,
      originY: wrapRect.top - viewRect.top,
      width: wrapRect.width,
      height: wrapRect.height,
      maxX: Math.max(12, viewRect.width - wrapRect.width - 12),
      maxY: Math.max(66, viewRect.height - wrapRect.height - 12),
      moved: false,
    };
    setDragging(true);
    element.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (compact) {
      if (dragging) window.luminaDesktop?.dragMove(event.screenX, event.screenY);
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    const deltaX = event.clientX - drag.startClientX;
    const deltaY = event.clientY - drag.startClientY;
    if (!drag.moved && Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) {
      return;
    }
    drag.moved = true;
    const nextX = clamp(drag.originX + deltaX, 12, drag.maxX);
    const nextY = clamp(drag.originY + deltaY, 66, drag.maxY);
    setCapsulePos({ x: nextX, y: nextY });
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = capsuleRef.current;
    if (element?.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
    if (compact) {
      window.luminaDesktop?.dragEnd();
      setDragging(false);
      return;
    }
    const drag = dragRef.current;
    setDragging(false);
    dragRef.current = null;
    if (!drag?.moved || !autoSnap) return;
    const container = viewRef.current;
    const viewWidth = container?.clientWidth ?? window.innerWidth;
    const viewHeight = container?.clientHeight ?? window.innerHeight;
    const edge = 36;
    setCapsulePos((prev) => {
      if (!prev) return prev;
      let { x, y } = prev;
      let snapped = false;
      if (x < edge) {
        x = 12;
        snapped = true;
      } else if (x + drag.width > viewWidth - edge) {
        x = Math.max(12, viewWidth - drag.width - 12);
        snapped = true;
      }
      if (y < 66 + 18) {
        y = 66;
        snapped = true;
      } else if (y + drag.height > viewHeight - edge) {
        y = Math.max(66, viewHeight - drag.height - 12);
        snapped = true;
      }
      if (snapped) {
        onToast("已贴边吸附 · 鼠标滑过可展开");
      }
      return { x, y };
    });
  };

  const countUp = externalState ? externalState.countUp : config.countUp;
  const remaining = countUp ? elapsed : Math.max(0, durationSec - elapsed);
  const display =
    timerDisplayMode === "fuzzy"
      ? formatFuzzyClock(remaining, elapsed, durationSec, countUp)
      : formatClock(remaining);
  const etaLabel = formatEstimatedEndTime(remaining, {
    paused,
    countUp,
    prefix: "预计",
  });
  const flowState = resolveTimerFlowState({
    active: true,
    paused,
    countUp,
    remainingSec: remaining,
    kpm: telemetry.kpm,
  });
  const progress = countUp
    ? (elapsed % 900) / 900
    : clamp(elapsed / Math.max(1, durationSec), 0, 1);
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes(),
  ).padStart(2, "0")}`;
  const netInput = externalState
    ? externalState.netInput
    : Math.max(0, Math.round(live.typingKeys / 2.5) - live.deleteCount);
  const orbitDistance =
    externalState?.orbitDistance ??
    Number(((elapsed / 60) * (scene.id === "writing" ? 1.8 : 1.5)).toFixed(1));
  const sessionStart = new Date(Date.now() - elapsed * 1000);
  const startClock = `${String(sessionStart.getHours()).padStart(2, "0")}:${String(
    sessionStart.getMinutes(),
  ).padStart(2, "0")}`;

  return (
    <div ref={viewRef} className={`focus-view ${ghost ? "is-ghost" : ""}`}>
      <FocusScene />
      <div className="focus-dim" />

      <div className="focus-chrome">
        <div className="focus-status">
          <span className="focus-status__live">
            <i />
          </span>
          <b>{paused ? "已暂停" : "专注中"}</b>
          <span className="focus-status__divider" />
          <span>{scene.name}</span>
          {(externalState?.timelapseEnabled ?? config.timelapse) && (
            <span className="lapse-chip">
              <i />
              LAPSE · {externalState?.timelapseInterval ?? 30}s
              {externalState?.timelapseFrames
                ? ` · ${externalState.timelapseFrames}帧`
                : ""}
            </span>
          )}
          {(externalState?.postureEnabled ?? config.posture) && (
            <span className={`posture-chip ${postureWatch ? "is-watch" : ""}`}>
              <Icon name="posture" size={12} />
              {postureAlert
                ? postureReason ?? "坐姿提醒"
                : externalState?.postureStatus === "missing_model"
                  ? "未下载模型"
                  : externalState?.postureStatus === "uncalibrated"
                    ? "待坐直定标"
                    : externalState?.postureStatus === "no_camera"
                      ? "摄像头异常"
                      : postureWatch
                        ? "姿态轻微偏移"
                        : "坐姿良好"}
            </span>
          )}
        </div>
        <div className="focus-chrome__right">
          <span className="chrome-clock">{clock}</span>
          {onBackToDashboard && (
            <button
              type="button"
              className="chrome-btn"
              onClick={onBackToDashboard}
              title="专注保持后台运行，切回软件主界面查看数据与待办"
            >
              <Icon name="layout" size={14} />
              查看主界面
            </button>
          )}
          {onCollapse && (
            <button
              type="button"
              className="chrome-btn"
              onClick={onCollapse}
              title="收起完整界面，回到桌面小组件"
            >
              <Icon name="chevron-down" size={14} />
              收起桌面
            </button>
          )}
          <button
            type="button"
            className={`chrome-btn ${ghost ? "is-active" : ""}`}
            onClick={toggleGhost}
          >
            <Icon name="eye" size={14} />
            {ghost ? "穿透中" : "鼠标穿透"}
            <kbd>{ghostShortcut}</kbd>
          </button>
          <button
            type="button"
            className="chrome-btn chrome-btn--icon"
            onClick={onCancel}
            title="放弃本轮并返回"
            aria-label="放弃本轮并返回"
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className={`capsule-wrap ${ghost ? "is-ghost" : ""} ${
          dragging ? "is-dragging" : ""
        }`}
        style={
          capsulePos
            ? { left: capsulePos.x, top: capsulePos.y, right: "auto", bottom: "auto" }
            : undefined
        }
      >
        <div className={`capsule-shell ${panelOpen ? "is-expanded" : ""}`}>
          <div className="capsule-label">
            <span>
              <i className="rec-dot" />
              {scene.name}
              {kpmGameEnabled ? ` · ${orbitDistance.toFixed(1)}` : " · 本地记录中"}
            </span>
            <span>
              {ghost ? `穿透中 · ${ghostShortcut} 关闭` : paused ? "已暂停" : "拖动可贴边"}
            </span>
          </div>
        <div
          ref={capsuleRef}
          className={`capsule ${paused ? "is-paused" : ""}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div className="cap-timer">
            <TimerRing
              size={58}
              stroke={2.6}
              progress={progress}
              visualMode={timerDisplayMode}
              phases={!countUp}
              milestones={countUp ? countUpMilestones(elapsed) : 0}
              flowState={flowState}
              lowPower={lowPower}
              className="timer-ring--mini"
            >
              <span className={`cap-pip ${paused ? "is-paused" : ""}`} />
            </TimerRing>
            <button
              type="button"
              className="cap-time cap-time--btn"
              onClick={onCycleTimerMode}
              title={`点击切换计时显示模式（当前：${TIMER_MODE_LABELS[timerDisplayMode]}）`}
            >
              <strong className={timerDisplayMode === "fuzzy" ? "is-fuzzy" : ""}>
                {display}
              </strong>
              <span>
                {paused
                  ? "已暂停"
                  : etaLabel ?? (countUp ? "正计时" : "剩余")}
              </span>
            </button>
          </div>
          <i className="cap-divider" />
          <div className="cap-stat">
            <span>KPM</span>
            <b>{telemetry.kpm}</b>
            <Sparkline data={telemetry.history} width={48} height={18} />
          </div>
          <div className="cap-stat cap-stat--plain">
            <span>CPM</span>
            <b>{telemetry.cpm}</b>
          </div>
          {(externalState?.postureEnabled ?? config.posture) && (
            <span
              className={`posture-dot ${postureWatch ? "is-watch" : ""}`}
              title={
                postureAlert
                  ? postureReason ?? "坐姿提醒：肩颈前倾"
                  : postureWatch
                    ? "坐姿轻微偏移"
                    : "坐姿良好"
              }
            />
          )}
          <button
            type="button"
            className={`cap-panel-toggle ${panelOpen ? "is-open" : ""}`}
            onClick={() => setPanelOpen((previous) => !previous)}
            title={panelOpen ? "收起本轮数据" : "展开本轮数据"}
            aria-label={panelOpen ? "收起本轮数据" : "展开本轮数据"}
            aria-expanded={panelOpen}
          >
            <Icon name="chevron-down" size={15} />
          </button>
          <div className="cap-actions">
            <button
              type="button"
              onClick={togglePauseAction}
              disabled={externalState?.finishSaveFailed}
              title={paused ? "继续专注" : "暂停"}
              aria-label={paused ? "继续专注" : "暂停"}
            >
              <Icon name={paused ? "play" : "pause"} size={14} />
            </button>
            <button
              type="button"
              onClick={finish}
              title={externalState?.finishSaveFailed ? "重试保存专注记录" : "结束并生成复盘"}
              aria-label={externalState?.finishSaveFailed ? "重试保存专注记录" : "结束并生成复盘"}
            >
              <Icon name="stop" size={13} />
            </button>
          </div>
        </div>

        {panelOpen && (
          <section className="capsule-panel" aria-label="本轮实时数据">
            <header className="capsule-panel__head">
              <div>
                <span className="eyebrow">LIVE SESSION</span>
                <b>本轮数据</b>
              </div>
              <button type="button" onClick={() => setPanelOpen(false)}>
                收起
                <Icon name="chevron-down" size={13} />
              </button>
            </header>

            <div className="capsule-panel__grid">
              <div>
                <span>已专注</span>
                <b>{formatClock(elapsed)}</b>
              </div>
              <div>
                <span>有效输入</span>
                <b>{netInput.toLocaleString("zh-CN")}</b>
                <em>字</em>
              </div>
              <div>
                <span>实时 KPM</span>
                <b>{telemetry.kpm}</b>
              </div>
              <div>
                <span>实时 CPM</span>
                <b>{telemetry.cpm}</b>
              </div>
            </div>

            <div className="capsule-panel__progress">
              <div>
                <span>{countUp ? "正计时" : "本轮进度"}</span>
                <b>{Math.round(progress * 100)}%</b>
              </div>
              <span className="capsule-panel__bar">
                <i style={{ width: `${Math.round(progress * 100)}%` }} />
              </span>
            </div>

            <div className="capsule-panel__chart">
              <div>
                <span>输入节奏</span>
                <small>最近 24 秒 KPM</small>
              </div>
              <Sparkline
                data={telemetry.history}
                width={380}
                height={46}
              />
            </div>

            {kpmGameEnabled && (
              <OrbitCompanion
                distance={orbitDistance}
                kpm={telemetry.kpm}
                scene={scene.id}
                paused={paused}
                lowPower={lowPower}
                skin={kpmGameSkin}
                velocity={externalState?.orbitVelocity}
                resonanceSec={externalState?.orbitResonanceSec}
                compact
                onToggleSkin={onToggleOrbitSkin}
              />
            )}

            <footer className="capsule-panel__foot">
              <span>
                <i className="rec-dot" />
                {scene.name} · {startClock} 开始
              </span>
              <span>
                按键 {live.keyCount} · 删除 {live.deleteCount} · 点击{" "}
                {live.clickCount}
              </span>
            </footer>
          </section>
        )}
        </div>

        {postureAlert && (
          <div className="capsule-toast capsule-toast--posture" role="status">
            <span className="capsule-toast__icon">
              <Icon name="posture" size={16} />
            </span>
            <div className="capsule-toast__body">
              <b>坐姿微提醒</b>
              <p>{postureReason || "肩颈有点前倾，坐直一点点。"}</p>
              {syncedMode && (
                <div className="capsule-toast__actions">
                  <button
                    type="button"
                    onClick={() => void window.luminaDesktop?.snoozePosture?.(0)}
                  >
                    已坐直
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.luminaDesktop?.snoozePosture?.(5)}
                  >
                    5 分钟免扰
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {drift && !ghost && (
          <div className="drift-bubble" role="dialog" aria-label="节奏提醒">
            <div className="drift-bubble__head">
              <span className="drift-bubble__icon">
                <Icon name="eye" size={15} />
              </span>
              <div>
                <b>节奏慢下来了</b>
                <p>是在深度思考，还是分心了？</p>
              </div>
            </div>
            <div className="drift-bubble__actions">
              <button
                type="button"
                className="drift-btn drift-btn--quiet"
                onClick={() => {
                  if (syncedMode) {
                    void window.luminaDesktop?.snoozeDrift?.(15);
                  } else {
                    setDrift(false);
                    setSnoozed(true);
                  }
                  onToast("已开启 15 分钟免扰 · 继续沉浸");
                }}
              >
                我在思考 · 15 分钟免扰
              </button>
              <button
                type="button"
                className="drift-btn"
                onClick={() => {
                  if (syncedMode) {
                    void window.luminaDesktop?.snoozeDrift?.(0);
                  } else {
                    setDrift(false);
                    setSnoozed(true);
                  }
                  onToast("已重新聚焦 · 本轮不再提醒");
                }}
              >
                重新聚焦
              </button>
            </div>
          </div>
        )}
      </div>

      {paused && (
        <div className="pause-badge">
          <Icon name="pause" size={13} />
          已暂停 · 按空格继续
        </div>
      )}
    </div>
  );
}
