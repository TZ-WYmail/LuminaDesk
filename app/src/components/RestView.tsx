import { useEffect, useRef, useState } from "react";
import { formatClock } from "../lib/data";
import { Icon } from "./icons";

export function RestView({
  minutes,
  externalRemainingSec,
  externalTotalSec,
  onDone,
}: {
  minutes: number;
  externalRemainingSec?: number;
  externalTotalSec?: number;
  onDone: () => void;
}) {
  const synced = externalRemainingSec != null;
  const total = synced ? Math.max(1, externalTotalSec ?? minutes * 60) : minutes * 60;
  const [elapsed, setElapsed] = useState(0);
  const doneRef = useRef(false);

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
  const progress = synced
    ? total > 0
      ? (total - remaining) / total
      : 0
    : total > 0
      ? elapsed / total
      : 0;

  return (
    <div className="rest-stage">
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
        <span className="rest-eyebrow">
          <Icon name="leaf" size={13} />
          REST · {minutes} MIN
        </span>
        <h1>把视线放到 6 米外</h1>
        <p>让眼睛和肩颈都松下来。计时结束前，不用想下一段任务。</p>

        <div className="rest-orb-wrap">
          <div className="rest-orb">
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
                stroke="rgba(159, 227, 192, 0.72)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 102}
                strokeDashoffset={2 * Math.PI * 102 * (1 - progress)}
                transform="rotate(-90 110 110)"
              />
            </svg>
            <div className="rest-time">
              <strong>{formatClock(remaining)}</strong>
              <span>剩余休息</span>
            </div>
          </div>
        </div>

        <div className="rest-tips">
          <div>
            <span>01</span>
            <b>远眺</b>
            <p>看向窗外最远的轮廓，保持 20 秒。</p>
          </div>
          <div>
            <span>02</span>
            <b>起身</b>
            <p>走到房间另一头，让髋部展开。</p>
          </div>
          <div>
            <span>03</span>
            <b>补水</b>
            <p>喝半杯水，别让咖啡续命。</p>
          </div>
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
          休息期间已暂停截屏、坐姿检测与输入统计
        </p>
      </div>
    </div>
  );
}
