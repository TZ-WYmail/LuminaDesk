import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { FocusConfig, OnFinish } from "../types";
import { formatClock, sceneById } from "../lib/data";
import { Icon } from "./icons";
import { TimerRing } from "./TimerRing";
import { Sparkline } from "./Sparkline";
import { FocusScene } from "./FocusScene";

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function FocusView({
  config,
  production,
  compact,
  autoSnap,
  onFinish,
  onCancel,
  onToast,
}: {
  config: FocusConfig;
  production: boolean;
  compact: boolean;
  autoSnap: boolean;
  onFinish: OnFinish;
  onCancel: () => void;
  onToast: (message: string) => void;
}) {
  const scene = sceneById(config.scene);
  const durationSec = config.durationMin * 60;
  const [elapsed, setElapsed] = useState(0);
  const elapsedRef = useRef(0);
  const [paused, setPaused] = useState(false);
  const [ghost, setGhost] = useState(false);
  const [postureAlert, setPostureAlert] = useState(false);
  const [postureWatch, setPostureWatch] = useState(false);
  const [drift, setDrift] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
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
  const capsuleRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    dx: number;
    dy: number;
    width: number;
    height: number;
    moved: boolean;
  } | null>(null);

  const finish = useCallback(() => {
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
    production,
  ]);

  useEffect(() => {
    if (paused) return;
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
  }, [paused]);

  useEffect(() => {
    if (!config.countUp && elapsed >= durationSec) finish();
  }, [config.countUp, durationSec, elapsed, finish]);

  useEffect(() => {
    if (!production || !window.luminaDesktop) return;
    const api = window.luminaDesktop;
    let alive = true;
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
  ]);

  useEffect(() => {
    if (!production) return;
    if (paused) window.luminaDesktop?.pauseTelemetry();
    else window.luminaDesktop?.resumeTelemetry();
  }, [paused, production]);

  useEffect(() => {
    if (production) return;
    if (paused) return;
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
  }, [paused, scene.baseCpm, scene.baseKpm]);

  useEffect(() => {
    if (production || !config.posture || paused) return;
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
  }, [config.posture, paused]);

  useEffect(() => {
    if (production) return;
    if (config.scene !== "writing" || snoozed || paused) return;
    const timer = window.setTimeout(() => setDrift(true), 36_000);
    return () => window.clearTimeout(timer);
  }, [config.scene, paused, production, snoozed]);

  useEffect(() => {
    if (!production || config.scene !== "writing" || snoozed || paused || drift) {
      return;
    }
    const timer = window.setInterval(() => {
      if (snoozed || paused || drift) return;
      const elapsed = elapsedRef.current;
      if (elapsed < 300) return;
      const samples = kpmSamplesRef.current;
      const baselineSamples = samples.filter((sample) => sample.t <= 300);
      const recent = samples.filter((sample) => sample.t >= elapsed - 180);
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
  }, [config.scene, drift, paused, production, snoozed]);

  const toggleGhost = useCallback(() => {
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
  }, [ghost, onToast]);

  useEffect(() => {
    if (!compact) return;
    const api = window.luminaDesktop;
    if (!api) return;
    if (ghost) {
      api.setClickThrough(true);
      return () => api.setClickThrough(false);
    }

    // Tauri's ignore-cursor-events does not forward pointer moves, so the
    // hit-test loop below cannot re-enable input. Keep the compact window
    // interactive and expose full click-through through Alt+Shift+G.
    if (api.supportsAutoClickThrough === false) return;

    // The compact window is larger than the visible capsule so alerts can
    // expand into it. Forward mouse moves, and only capture clicks when the
    // pointer is actually over a visible control.
    let inside = false;
    const onMove = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const over = Boolean(
        target?.closest(
          ".capsule, .capsule-label, .capsule-toast, .drift-bubble",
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
  }, [compact, ghost]);

  useEffect(() => {
    if (!compact) return;
    window.luminaDesktop?.onGhostToggle(toggleGhost);
    return () => window.luminaDesktop?.offGhostToggle();
  }, [compact, toggleGhost]);

  useEffect(() => {
    if (!compact) return;
    window.luminaDesktop?.setCompactExpanded(
      postureAlert || (drift && !ghost),
    );
    return () => window.luminaDesktop?.setCompactExpanded(false);
  }, [compact, drift, ghost, postureAlert]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && event.shiftKey && event.code === "KeyG") {
        event.preventDefault();
        toggleGhost();
      }
      if (event.code === "Space" && !event.altKey && !event.metaKey) {
        const target = event.target as HTMLElement | null;
        if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
        event.preventDefault();
        setPaused((previous) => !previous);
      }
      if (event.code === "Escape" && ghost) {
        setGhost(false);
        onToast("鼠标穿透已关闭");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ghost, onToast, toggleGhost]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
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
    const rect = element.getBoundingClientRect();
    dragRef.current = {
      dx: event.clientX - rect.left,
      dy: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
    };
    setCapsulePos({ x: rect.left, y: rect.top });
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
    const nextX = clamp(
      event.clientX - drag.dx,
      8,
      window.innerWidth - drag.width - 8,
    );
    const nextY = clamp(
      event.clientY - drag.dy,
      8,
      window.innerHeight - drag.height - 8,
    );
    if (
      Math.abs(nextX - (capsulePos?.x ?? nextX)) > 2 ||
      Math.abs(nextY - (capsulePos?.y ?? nextY)) > 2
    ) {
      drag.moved = true;
    }
    setCapsulePos({ x: nextX, y: nextY });
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (compact) {
      window.luminaDesktop?.dragEnd();
      setDragging(false);
      capsuleRef.current?.releasePointerCapture(event.pointerId);
      return;
    }
    const drag = dragRef.current;
    setDragging(false);
    dragRef.current = null;
    if (!drag?.moved || !capsulePos) return;
    if (!autoSnap) return;
    const edge = 36;
    let { x, y } = capsulePos;
    if (x < edge) x = 8;
    if (x + drag.width > window.innerWidth - edge) x = window.innerWidth - drag.width - 8;
    if (y < edge) y = 8;
    if (y + drag.height > window.innerHeight - edge)
      y = window.innerHeight - drag.height - 8;
    setCapsulePos({ x, y });
    if (x === 8 || y === 8 || x === window.innerWidth - drag.width - 8) {
      onToast("已贴边吸附 · 鼠标滑过可展开");
    }
    capsuleRef.current?.releasePointerCapture(event.pointerId);
  };

  const remaining = config.countUp
    ? elapsed
    : Math.max(0, durationSec - elapsed);
  const display = formatClock(remaining);
  const progress = config.countUp
    ? (elapsed % 900) / 900
    : clamp(elapsed / Math.max(1, durationSec), 0, 1);
  const now = new Date();
  const clock = `${String(now.getHours()).padStart(2, "0")}:${String(
    now.getMinutes(),
  ).padStart(2, "0")}`;

  return (
    <div className={`focus-view ${ghost ? "is-ghost" : ""}`}>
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
          {!production && config.timelapse && (
            <span className="lapse-chip">
              <i />
              LAPSE · 30s
            </span>
          )}
          {!production && config.posture && (
            <span className={`posture-chip ${postureWatch ? "is-watch" : ""}`}>
              <Icon name="posture" size={12} />
              {postureWatch ? "坐姿提醒" : "坐姿良好"}
            </span>
          )}
        </div>
        <div className="focus-chrome__right">
          <span className="chrome-clock">{clock}</span>
          <button
            type="button"
            className={`chrome-btn ${ghost ? "is-active" : ""}`}
            onClick={toggleGhost}
          >
            <Icon name="eye" size={14} />
            {ghost ? "穿透中" : "鼠标穿透"}
            <kbd>⌥⇧G</kbd>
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
        className={`capsule-wrap ${ghost ? "is-ghost" : ""} ${
          dragging ? "is-dragging" : ""
        }`}
        style={
          capsulePos
            ? { left: capsulePos.x, top: capsulePos.y, right: "auto", bottom: "auto" }
            : undefined
        }
      >
        <div className="capsule-label">
          <span>
            <i className="rec-dot" />
            {scene.name} · 本地记录中
          </span>
          <span>
            {ghost ? "穿透中 · ⌥⇧G 关闭" : paused ? "已暂停" : "拖动可贴边"}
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
              size={44}
              stroke={2.3}
              progress={progress}
              className="timer-ring--mini"
            >
              <span className={`cap-pip ${paused ? "is-paused" : ""}`} />
            </TimerRing>
            <div className="cap-time">
              <strong>{display}</strong>
              <span>{paused ? "已暂停" : config.countUp ? "正计时" : "剩余"}</span>
            </div>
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
          {!production && (
            <span
              className={`posture-dot ${postureWatch ? "is-watch" : ""}`}
              title={postureWatch ? "坐姿提醒：肩颈前倾" : "坐姿良好"}
            />
          )}
          <div className="cap-actions">
            <button
              type="button"
              onClick={() => setPaused((previous) => !previous)}
              title={paused ? "继续专注" : "暂停"}
              aria-label={paused ? "继续专注" : "暂停"}
            >
              <Icon name={paused ? "play" : "pause"} size={14} />
            </button>
            <button
              type="button"
              onClick={finish}
              title="结束并生成复盘"
              aria-label="结束并生成复盘"
            >
              <Icon name="stop" size={13} />
            </button>
          </div>
        </div>

        {postureAlert && (
          <div className="capsule-toast capsule-toast--posture" role="status">
            <span className="capsule-toast__icon">
              <Icon name="posture" size={16} />
            </span>
            <div>
              <b>坐姿微提醒</b>
              <p>肩颈有点前倾，坐直一点点。</p>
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
                  setDrift(false);
                  setSnoozed(true);
                  onToast("已开启 15 分钟免扰 · 继续沉浸");
                }}
              >
                我在思考 · 15 分钟免扰
              </button>
              <button
                type="button"
                className="drift-btn"
                onClick={() => {
                  setDrift(false);
                  setSnoozed(true);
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
