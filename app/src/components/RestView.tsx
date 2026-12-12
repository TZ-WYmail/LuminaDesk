import { useEffect, useMemo, useRef, useState } from "react";
import type { SceneId } from "../types";
import { formatClock } from "../lib/data";
import {
  getActiveBreakProgress,
  getRoutineById,
  pickRandomLocalRoutineId,
  playSoftStepChime,
} from "../lib/restRoutines";
import { BreakVisual } from "./BreakVisual";
import { Icon } from "./icons";

export function RestView({
  minutes,
  scene,
  externalRemainingSec,
  externalTotalSec,
  externalRoutineId,
  paused = false,
  lowPower = false,
  audioCue = true,
  onToggleAudioCue,
  onDone,
}: {
  minutes: number;
  scene?: SceneId;
  externalRemainingSec?: number;
  externalTotalSec?: number;
  externalRoutineId?: string;
  paused?: boolean;
  lowPower?: boolean;
  audioCue?: boolean;
  onToggleAudioCue?: () => void;
  onDone: () => void;
}) {
  const synced = externalRemainingSec != null;
  const total = synced
    ? Math.max(1, externalTotalSec ?? minutes * 60)
    : Math.max(1, minutes * 60);
  const [elapsed, setElapsed] = useState(0);
  const [localRoutineId, setLocalRoutineId] = useState(() =>
    pickRandomLocalRoutineId(scene),
  );
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});
  const doneRef = useRef(false);
  const prevStepKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (synced) return;
    const timer = window.setInterval(() => {
      setElapsed((previous) => Math.min(total, previous + 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [synced, total]);

  useEffect(() => {
    if (!synced && elapsed >= total && !doneRef.current) {
      doneRef.current = true;
      onDone();
    }
  }, [elapsed, onDone, synced, total]);

  const remaining = synced
    ? Math.max(0, externalRemainingSec)
    : Math.max(0, total - elapsed);
  const activeElapsed = synced ? Math.max(0, total - remaining) : elapsed;
  const progress = total > 0 ? activeElapsed / total : 0;

  const routineId = externalRoutineId || localRoutineId;
  const routine = useMemo(() => getRoutineById(routineId), [routineId]);
  const breakProgress = useMemo(
    () => getActiveBreakProgress(routine, total, activeElapsed),
    [activeElapsed, routine, total],
  );

  const stepKey = `${routine.id}:${breakProgress.step.id}`;
  useEffect(() => {
    if (prevStepKeyRef.current && prevStepKeyRef.current !== stepKey) {
      playSoftStepChime(audioCue);
    }
    prevStepKeyRef.current = stepKey;
  }, [audioCue, stepKey]);

  const handleShuffle = () => {
    if (synced && window.luminaDesktop?.shuffleRestRoutine) {
      void window.luminaDesktop.shuffleRestRoutine();
    } else {
      setLocalRoutineId((prev) => pickRandomLocalRoutineId(scene, prev));
    }
  };

  const handleToggleQuiet = () => {
    const nextQuiet = routine.id !== "quiet";
    if (synced && window.luminaDesktop?.setRestRoutine) {
      if (nextQuiet) {
        void window.luminaDesktop.setRestRoutine("quiet");
      } else {
        void window.luminaDesktop.shuffleRestRoutine?.();
      }
    } else {
      setLocalRoutineId(nextQuiet ? "quiet" : pickRandomLocalRoutineId(scene, "quiet"));
    }
  };

  const toggleChecklist = (id: string) => {
    setCheckedSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const orbPhaseClass = breakProgress.breathCue
    ? `is-breath-${breakProgress.breathCue.phase}`
    : "";

  return (
    <div className={`rest-stage ${lowPower ? "is-low-power" : ""}`}>
      <div className="rest-aurora rest-aurora--one" />
      <div className="rest-aurora rest-aurora--two" />
      <div className="rest-stars" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, index) => (
          <i
            key={index}
            style={{
              left: `${((index * 53) % 96) + 2}%`,
              top: `${((index * 29) % 88) + 4}%`,
              animationDelay: `${index * 0.42}s`,
            }}
          />
        ))}
      </div>

      <div className="rest-content">
        <div className="rest-top-bar">
          <span className="rest-eyebrow">
            <Icon name="leaf" size={13} />
            {routine.enTag} · {minutes} MIN
          </span>
          <div className="rest-mode-actions">
            <button
              type="button"
              className="rest-pill-btn"
              onClick={handleShuffle}
              title="随机切换一组休息带做方案"
            >
              <Icon name="refresh" size={12} />
              换一套引导
            </button>
            <button
              type="button"
              className={`rest-pill-btn ${routine.id === "quiet" ? "is-active" : ""}`}
              onClick={handleToggleQuiet}
              title="在伴学带做与纯静默远眺之间切换"
            >
              <Icon name="eye" size={12} />
              {routine.id === "quiet" ? "开启带做" : "静默远眺"}
            </button>
            {onToggleAudioCue && (
              <button
                type="button"
                className={`rest-pill-btn ${audioCue ? "is-active" : ""}`}
                onClick={onToggleAudioCue}
                title={audioCue ? "关闭换步轻提示音" : "开启换步轻提示音"}
              >
                <Icon name={audioCue ? "volume" : "volume-x"} size={12} />
                {audioCue ? "轻提示音" : "已静音"}
              </button>
            )}
          </div>
        </div>

        <h1>{routine.title}</h1>
        <p>{routine.subtitle}</p>

        <div className="rest-companion-grid">
          <div className="rest-orb-wrap">
            <div className={`rest-orb ${orbPhaseClass}`}>
              <span className="rest-orb__halo" />
              <span className="rest-orb__core" />
              <svg viewBox="0 0 220 220" aria-hidden="true">
                <circle
                  cx="110"
                  cy="110"
                  r="102"
                  fill="none"
                  stroke="rgba(255,255,255,0.07)"
                  strokeWidth="1.5"
                />
                <circle
                  className="rest-ring-progress"
                  cx="110"
                  cy="110"
                  r="102"
                  fill="none"
                  stroke={routine.accentHex}
                  strokeOpacity="0.78"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 102}
                  strokeDashoffset={2 * Math.PI * 102 * (1 - progress)}
                  transform="rotate(-90 110 110)"
                />
              </svg>
              <div className="rest-time">
                <strong>{formatClock(remaining)}</strong>
                <span>
                  {paused
                    ? "休息已暂停"
                    : breakProgress.breathCue
                      ? `${breakProgress.breathCue.label} · ${breakProgress.breathCue.phaseSec}s`
                      : `本步还剩 ${formatClock(breakProgress.stepRemainingSec)}`}
                </span>
              </div>
            </div>
          </div>

          <section className="rest-guide-card" aria-live="polite">
            <div className="rest-guide-card__head">
              <span className="rest-guide-step">
                第 {breakProgress.stepIndex + 1} / {breakProgress.steps.length} 节
              </span>
              <b>{breakProgress.step.title}</b>
            </div>

            <div className="rest-guide-card__body">
              <BreakVisual
                kind={breakProgress.step.visual}
                lowPower={lowPower}
                breathPhase={breakProgress.breathCue?.phase}
              />
              <div className="rest-guide-copy">
                <strong>{breakProgress.step.cue}</strong>
                <p>{breakProgress.step.detail}</p>
                {routine.kind === "checklist" && (
                  <button
                    type="button"
                    className={`rest-check-btn ${
                      checkedSteps[breakProgress.step.id] ? "is-checked" : ""
                    }`}
                    onClick={() => toggleChecklist(breakProgress.step.id)}
                  >
                    <Icon name="check" size={13} />
                    {checkedSteps[breakProgress.step.id] ? "已完成本项打卡" : "打卡完成本项"}
                  </button>
                )}
              </div>
            </div>

            <div className="rest-guide-bar">
              <i
                style={{
                  width: `${Math.round(breakProgress.stepProgress * 100)}%`,
                  background: routine.accentHex,
                }}
              />
            </div>
          </section>
        </div>

        <div className="rest-steps" role="list" aria-label="休息步骤进度">
          {breakProgress.steps.map((item, idx) => {
            const done =
              idx < breakProgress.stepIndex || Boolean(checkedSteps[item.id]);
            const active = idx === breakProgress.stepIndex;
            return (
              <div
                key={item.id}
                role="listitem"
                className={`rest-step-pill ${active ? "is-active" : ""} ${
                  done ? "is-done" : ""
                }`}
              >
                <span>{String(idx + 1).padStart(2, "0")}</span>
                <b>{item.title}</b>
                <small>{formatClock(item.durationSec)}</small>
              </div>
            );
          })}
        </div>

        <div className="rest-actions">
          <button type="button" className="primary-btn" onClick={onDone}>
            <Icon name="check" size={15} />
            结束休息，继续下一轮
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={onDone}
            title="跳过本次休息"
          >
            跳过休息
          </button>
        </div>

        <p className="rest-privacy">
          <Icon name="shield" size={12} />
          休息期间已暂停截屏、坐姿摄像头推理与键鼠统计
        </p>
      </div>
    </div>
  );
}
