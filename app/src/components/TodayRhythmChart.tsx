import { useId, useMemo, useState } from "react";
import type { Session } from "../types";
import {
  buildDayRhythmTimeline,
  formatMinuteOfDay,
  sceneById,
  type RhythmBin,
} from "../lib/data";

function buildSmoothCurvePath(
  points: Array<{ x: number; y: number }>,
  baselineY: number,
): { line: string; area: string } {
  if (points.length === 0) return { line: "", area: "" };
  if (points.length === 1) {
    const p = points[0];
    return {
      line: `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      area: `M ${p.x.toFixed(1)} ${baselineY} L ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${p.x.toFixed(1)} ${baselineY} Z`,
    };
  }
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const tension = 0.22;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = Math.min(baselineY, Math.max(2, p1.y + (p2.y - p0.y) * tension));
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = Math.min(baselineY, Math.max(2, p2.y - (p3.y - p1.y) * tension));
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  const first = points[0];
  const last = points[points.length - 1];
  const area = `${d} L ${last.x.toFixed(2)} ${baselineY} L ${first.x.toFixed(2)} ${baselineY} Z`;
  return { line: d, area };
}

export function TodayRhythmChart({
  sessions,
  liveState,
  isToday = true,
  variant = "dashboard",
  title,
  onSelectSession,
  onSelectOverview,
}: {
  sessions: Session[];
  liveState?: DesktopState | null;
  isToday?: boolean;
  variant?: "dashboard" | "widget" | "detail";
  title?: string;
  onSelectSession?: (sessionId: string) => void;
  onSelectOverview?: () => void;
}) {
  const gradId = useId().replace(/:/g, "");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const timeline = useMemo(
    () =>
      buildDayRhythmTimeline(sessions, {
        liveState,
        isToday,
      }),
    [isToday, liveState, sessions],
  );

  const svgWidth = 560;
  const svgHeight = variant === "widget" ? 48 : variant === "detail" ? 68 : 60;
  const padTop = 6;
  const baselineY = svgHeight - 3;
  const usableH = baselineY - padTop;

  const coords = useMemo(() => {
    const count = timeline.bins.length;
    return timeline.bins.map((bin, idx) => {
      const x = ((idx + 0.5) / count) * svgWidth;
      const ratio = timeline.maxKpm > 0 ? Math.min(1, bin.kpm / timeline.maxKpm) : 0;
      const y = baselineY - ratio * usableH;
      return { x, y, bin };
    });
  }, [baselineY, svgWidth, timeline.bins, timeline.maxKpm, usableH]);

  const { line, area } = useMemo(
    () => buildSmoothCurvePath(coords, baselineY),
    [baselineY, coords],
  );

  const hoveredBin: RhythmBin | null =
    hoverIdx !== null && timeline.bins[hoverIdx] ? timeline.bins[hoverIdx] : null;
  const peakCoord =
    timeline.peakBin && coords[timeline.peakBin.index]
      ? coords[timeline.peakBin.index]
      : null;

  const heading =
    title ?? (isToday ? "今日轨迹 · 输入频率" : "当日轨迹 · 输入频率");

  const hasAnyActivity = timeline.segments.length > 0;

  return (
    <div
      className={`rhythm-card rhythm-card--${variant}`}
      onMouseLeave={() => setHoverIdx(null)}
    >
      <div className="rhythm-card__head">
        <div className="rhythm-card__title">
          <span>{heading}</span>
          <em className="rhythm-legend">
            <i className="rhythm-legend__line" />
            KPM
            <i className="rhythm-legend__bar" />
            专注段
          </em>
        </div>

        <div className="rhythm-card__meta">
          {hoveredBin && hoveredBin.active ? (
            <span className="rhythm-card__hover-readout">
              <b>{hoveredBin.label}</b> · {hoveredBin.kpm} KPM
              {hoveredBin.scene ? ` · ${sceneById(hoveredBin.scene).name}` : ""}
            </span>
          ) : hasAnyActivity ? (
            <span>
              {timeline.segments.length} 段
              {timeline.peakBin
                ? ` · 峰值 ${timeline.peakBin.kpm} KPM (${formatMinuteOfDay(
                    timeline.peakBin.startMin,
                  )})`
                : ` · 均频 ${timeline.avgKpm} KPM`}
            </span>
          ) : (
            <span>等待第一段专注记录</span>
          )}
        </div>
      </div>

      <div
        className="rhythm-stage"
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (rect.width <= 0) return;
          const ratio = Math.max(0, Math.min(0.999, (event.clientX - rect.left) / rect.width));
          setHoverIdx(Math.floor(ratio * timeline.bins.length));
        }}
        onClick={() => {
          if (hoveredBin?.sessionId && hoveredBin.sessionId !== "__live__" && onSelectSession) {
            onSelectSession(hoveredBin.sessionId);
          } else {
            onSelectOverview?.();
          }
        }}
      >
        <svg
          className="rhythm-svg"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          preserveAspectRatio="none"
          aria-label={`${heading}曲线图`}
        >
          <defs>
            <linearGradient id={`rhythm-fill-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(var(--accent-rgb), 0.36)" />
              <stop offset="72%" stopColor="rgba(var(--accent-rgb), 0.08)" />
              <stop offset="100%" stopColor="rgba(var(--accent-rgb), 0.0)" />
            </linearGradient>
          </defs>

          <line
            x1="0"
            y1={padTop + usableH * 0.5}
            x2={svgWidth}
            y2={padTop + usableH * 0.5}
            className="rhythm-grid-line"
          />
          <line
            x1="0"
            y1={baselineY}
            x2={svgWidth}
            y2={baselineY}
            className="rhythm-grid-base"
          />

          {hasAnyActivity && (
            <>
              <path d={area} fill={`url(#rhythm-fill-${gradId})`} />
              <path
                d={line}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={variant === "widget" ? "1.7" : "2"}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {peakCoord && (
            <circle
              cx={peakCoord.x}
              cy={peakCoord.y}
              r={variant === "widget" ? 2.5 : 3.1}
              className="rhythm-peak-dot"
            />
          )}

          {hoverIdx !== null && coords[hoverIdx] && (
            <>
              <line
                x1={coords[hoverIdx].x}
                y1={2}
                x2={coords[hoverIdx].x}
                y2={baselineY}
                className="rhythm-hover-line"
              />
              {coords[hoverIdx].bin.active && (
                <circle
                  cx={coords[hoverIdx].x}
                  cy={coords[hoverIdx].y}
                  r={3.2}
                  className="rhythm-hover-dot"
                />
              )}
            </>
          )}
        </svg>

        {timeline.peakBin && variant !== "widget" && (
          <span className="rhythm-y-max">{timeline.maxKpm} KPM</span>
        )}

        <div className="rhythm-rail">
          {timeline.segments.map((seg) => {
            const scene = sceneById(seg.scene);
            return (
              <button
                key={seg.id}
                type="button"
                data-stop-open={onSelectSession ? "" : undefined}
                className={`rhythm-seg rhythm-seg--${seg.scene} ${
                  seg.isLive ? "is-live" : ""
                }`}
                style={{
                  left: `${seg.leftPct}%`,
                  width: `${seg.widthPct}%`,
                }}
                title={`${seg.startClock}–${seg.endClock} · ${seg.minutes} 分钟 · ${scene.name} · ${seg.kpm} KPM`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!seg.isLive && onSelectSession) {
                    onSelectSession(seg.id);
                  } else {
                    onSelectOverview?.();
                  }
                }}
              />
            );
          })}

          {timeline.nowPct !== null && (
            <span
              className="rhythm-now"
              style={{ left: `${timeline.nowPct}%` }}
              title="当前时刻"
            >
              <i />
            </span>
          )}
        </div>
      </div>

      <div className="rhythm-axis" aria-hidden="true">
        {timeline.axisLabels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </div>
  );
}
