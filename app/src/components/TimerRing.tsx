import { useId, type ReactNode } from "react";
import type { TimerDisplayMode } from "../types";
import type { TimerFlowState } from "../lib/timerDisplay";

interface TimerRingProps {
  progress: number;
  size?: number;
  stroke?: number;
  children?: ReactNode;
  className?: string;
  tone?: "accent" | "rest" | "muted";
  visualMode?: TimerDisplayMode;
  phases?: boolean;
  milestones?: number;
  flowState?: TimerFlowState;
  lowPower?: boolean;
}

export function TimerRing({
  progress,
  size = 124,
  stroke = 3,
  children,
  className = "",
  tone = "accent",
  visualMode = "classic",
  phases = false,
  milestones = 0,
  flowState = "idle",
  lowPower = false,
}: TimerRingProps) {
  const id = useId().replace(/:/g, "");
  const radius = (size - stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, progress));
  const innerRadius = Math.max(8, radius - stroke - 3);
  const liquidHeight = innerRadius * 2 * (1 - clamped);
  const liquidTop = size / 2 + innerRadius - liquidHeight;

  const milestoneAngles = [-60, 0, 60];

  return (
    <div
      className={`timer-ring timer-ring--${tone} timer-ring--${visualMode} is-${flowState} ${
        lowPower ? "is-low-power" : ""
      } ${className}`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={`ring-${id}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="var(--accent-strong)" />
          </linearGradient>
          <linearGradient id={`liq-${id}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(var(--accent-rgb), 0.34)" />
            <stop offset="100%" stopColor="rgba(var(--accent-rgb), 0.1)" />
          </linearGradient>
          <clipPath id={`clip-${id}`}>
            <circle cx={size / 2} cy={size / 2} r={innerRadius} />
          </clipPath>
        </defs>

        {visualMode === "liquid" && (
          <g clipPath={`url(#clip-${id})`}>
            <rect
              className="timer-ring__liquid"
              x={size / 2 - innerRadius - 2}
              y={liquidTop}
              width={innerRadius * 2 + 4}
              height={innerRadius * 2 + 4}
              fill={`url(#liq-${id})`}
            />
            <line
              x1={size / 2 - innerRadius}
              y1={liquidTop}
              x2={size / 2 + innerRadius}
              y2={liquidTop}
              stroke="rgba(var(--accent-rgb), 0.52)"
              strokeWidth={1.2}
            />
          </g>
        )}

        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--ring-track, rgba(255,255,255,0.14))"
          strokeWidth={stroke}
        />

        {phases && (
          <g opacity="0.45">
            {[0.18, 0.85].map((ratio) => {
              const angle = (-90 + ratio * 360) * (Math.PI / 180);
              const x1 = size / 2 + (radius - 2) * Math.cos(angle);
              const y1 = size / 2 + (radius - 2) * Math.sin(angle);
              const x2 = size / 2 + (radius + 2.5) * Math.cos(angle);
              const y2 = size / 2 + (radius + 2.5) * Math.sin(angle);
              return (
                <line
                  key={ratio}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="rgba(var(--accent-rgb), 0.72)"
                  strokeWidth={1.4}
                  strokeLinecap="round"
                />
              );
            })}
          </g>
        )}

        <circle
          className="timer-ring__progress"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#ring-${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={innerRadius}
          fill="none"
          stroke="var(--ring-inner, rgba(255,255,255,0.06))"
          strokeWidth={1}
          strokeDasharray={visualMode === "fuzzy" ? "2 6" : "1 5"}
        />

        {milestones > 0 &&
          milestoneAngles.slice(0, milestones).map((deg, idx) => {
            const rad = (deg - 90) * (Math.PI / 180);
            const mx = size / 2 + radius * Math.cos(rad);
            const my = size / 2 + radius * Math.sin(rad);
            return (
              <circle
                key={idx}
                cx={mx}
                cy={my}
                r={size >= 100 ? 2.8 : 2.1}
                fill="#f3ce93"
                stroke="rgba(9, 17, 24, 0.7)"
                strokeWidth={0.8}
              />
            );
          })}
      </svg>
      <div className="timer-ring__content">{children}</div>
    </div>
  );
}
