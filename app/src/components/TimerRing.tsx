import { useId, type ReactNode } from "react";

interface TimerRingProps {
  progress: number;
  size?: number;
  stroke?: number;
  children?: ReactNode;
  className?: string;
  tone?: "accent" | "rest" | "muted";
}

export function TimerRing({
  progress,
  size = 124,
  stroke = 3,
  children,
  className = "",
  tone = "accent",
}: TimerRingProps) {
  const id = useId().replace(/:/g, "");
  const radius = (size - stroke * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, progress));
  return (
    <div
      className={`timer-ring timer-ring--${tone} ${className}`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={`ring-${id}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="var(--accent-strong)" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--ring-track, rgba(255,255,255,0.14))"
          strokeWidth={stroke}
        />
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
          r={radius - stroke - 3}
          fill="none"
          stroke="var(--ring-inner, rgba(255,255,255,0.06))"
          strokeWidth={1}
          strokeDasharray="1 5"
        />
      </svg>
      <div className="timer-ring__content">{children}</div>
    </div>
  );
}
