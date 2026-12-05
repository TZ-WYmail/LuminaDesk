import { useId } from "react";

interface SparklineProps {
  data: number[];
  width?: number;
  height?: number;
  className?: string;
  fill?: boolean;
}

export function Sparkline({
  data,
  width = 64,
  height = 24,
  className = "",
  fill = true,
}: SparklineProps) {
  const id = useId().replace(/:/g, "");
  if (data.length === 0) return null;
  const max = Math.max(...data, 1);
  const min = Math.min(...data);
  const span = Math.max(1, max - min);
  const points = data.map((value, index) => {
    const x = (index / Math.max(1, data.length - 1)) * width;
    const y = height - 2 - ((value - min) / span) * (height - 5);
    return [x, y] as const;
  });
  const line = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const area = `0,${height} ${line} ${width},${height}`;
  return (
    <svg
      className={`sparkline ${className}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <polygon points={area} fill={`url(#spark-${id})`} />}
      <polyline
        points={line}
        stroke="var(--accent)"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AreaChart({
  data,
  markerIndex,
  height = 104,
}: {
  data: number[];
  markerIndex?: number;
  height?: number;
}) {
  const id = useId().replace(/:/g, "");
  const width = 420;
  const max = Math.max(...data, 1);
  const points = data.map((value, index) => {
    const x = (index / Math.max(1, data.length - 1)) * width;
    const y = height - 8 - (value / max) * (height - 24);
    return [x, y] as const;
  });
  const line = points
    .map(([x, y], index) => {
      if (index === 0) return `M ${x} ${y}`;
      const [px, py] = points[index - 1];
      const cx = (px + x) / 2;
      return `C ${cx} ${py}, ${cx} ${y}, ${x} ${y}`;
    })
    .join(" ");
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  const marker = markerIndex != null ? points[markerIndex] : undefined;
  return (
    <svg
      className="area-chart"
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="本轮输入节奏曲线"
    >
      <defs>
        <linearGradient id={`area-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.38" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id={`stroke-${id}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.5" />
          <stop offset="55%" stopColor="var(--accent)" />
          <stop offset="100%" stopColor="var(--accent-strong)" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((ratio) => (
        <line
          key={ratio}
          x1="0"
          y1={height - 8 - ratio * (height - 24)}
          x2={width}
          y2={height - 8 - ratio * (height - 24)}
          stroke="rgba(255,255,255,0.055)"
          strokeDasharray="2 6"
        />
      ))}
      <path d={area} fill={`url(#area-${id})`} />
      <path
        d={line}
        fill="none"
        stroke={`url(#stroke-${id})`}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {marker && (
        <>
          <line
            x1={marker[0]}
            y1={marker[1]}
            x2={marker[0]}
            y2={height}
            stroke="rgba(255,255,255,0.16)"
            strokeDasharray="2 4"
          />
          <circle cx={marker[0]} cy={marker[1]} r="4.5" fill="var(--bg-deep)" />
          <circle cx={marker[0]} cy={marker[1]} r="3" fill="var(--accent)" />
        </>
      )}
    </svg>
  );
}
