import type { KpmGameSkin, SceneId } from "../types";
import { ORBIT_WAYPOINTS, resolveOrbitStatus } from "../lib/kpmGame";
import { Icon } from "./icons";

export function OrbitCompanion({
  distance,
  kpm,
  deleteRate,
  scene,
  paused = false,
  lowPower = false,
  skin = "orbit",
  compact = false,
  onToggleSkin,
}: {
  distance: number;
  kpm: number;
  deleteRate?: number;
  scene: SceneId;
  paused?: boolean;
  lowPower?: boolean;
  skin?: KpmGameSkin;
  compact?: boolean;
  onToggleSkin?: () => void;
}) {
  const status = resolveOrbitStatus({
    distance,
    kpm,
    deleteRate,
    scene,
    paused,
  });

  // Ship X along SVG viewBox 0..280 curve
  const t = status.progressToNext;
  const shipX = 22 + t * 236;
  const shipY = 44 - Math.sin(t * Math.PI) * 20;

  return (
    <section
      className={`orbit-card orbit-card--${status.band} ${
        compact ? "is-compact" : ""
      } ${lowPower ? "is-low-power" : ""}`}
      aria-label="心流输入小游戏"
      data-stop-open
    >
      <header className="orbit-head">
        <div className="orbit-title">
          <Icon name="sparkles" size={12} />
          <span>{skin === "terrarium" ? "桌隅苔藓" : "微光航线"}</span>
          <em className={`orbit-band orbit-band--${status.band}`}>
            {status.bandLabel}
          </em>
        </div>
        <div className="orbit-meta">
          <strong>{status.distance.toFixed(1)} ly</strong>
          {onToggleSkin && (
            <button
              type="button"
              className="orbit-skin-btn"
              onClick={(event) => {
                event.stopPropagation();
                onToggleSkin();
              }}
              title="切换陪伴画布皮肤（星穹航线 / 桌隅苔藓）"
            >
              {skin === "terrarium" ? "航线" : "盆栽"}
            </button>
          )}
        </div>
      </header>

      {skin === "terrarium" ? (
        <div className="orbit-canvas">
          <svg viewBox="0 0 280 68" aria-hidden="true">
            <rect
              x="14"
              y="52"
              width="252"
              height="6"
              rx="3"
              fill="rgba(255,255,255,0.08)"
            />
            <rect
              x="14"
              y="52"
              width={Math.max(10, Math.round(t * 252))}
              height="6"
              rx="3"
              fill="rgba(159, 227, 192, 0.72)"
            />
            <g transform="translate(140 48)">
              <path
                d="M0 0 C-2 -14 -4 -22 0 -30"
                fill="none"
                stroke="#9fe3c0"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              {status.unlockedCount >= 1 && (
                <path
                  d="M0 -10 C-10 -12 -15 -20 -6 -24 C-2 -20 0 -14 0 -10Z"
                  fill="rgba(159, 227, 192, 0.68)"
                />
              )}
              {status.unlockedCount >= 2 && (
                <path
                  d="M0 -16 C11 -18 16 -26 7 -30 C2 -25 0 -20 0 -16Z"
                  fill="rgba(159, 232, 242, 0.72)"
                />
              )}
              {status.unlockedCount >= 3 && (
                <circle
                  cx="0"
                  cy="-33"
                  r={status.band === "resonance" ? 5 : 3.5}
                  fill="#f3ce93"
                />
              )}
            </g>
            {status.band !== "paused" && kpm >= 20 && (
              <>
                <circle className="orbit-dew" cx="96" cy="18" r="2.2" fill="#9fe8f2" />
                <circle className="orbit-dew orbit-dew--b" cx="182" cy="14" r="1.8" fill="#9fe3c0" />
              </>
            )}
          </svg>
        </div>
      ) : (
        <div className="orbit-canvas">
          <svg viewBox="0 0 280 68" aria-hidden="true">
            <path
              d="M 22 44 Q 140 4 258 44"
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1.6"
              strokeDasharray="3 4"
            />
            <path
              d="M 22 44 Q 140 4 258 44"
              fill="none"
              stroke="var(--accent)"
              strokeOpacity={status.band === "resonance" ? 0.9 : 0.52}
              strokeWidth={status.band === "resonance" ? 2.4 : 1.8}
              strokeDasharray="260"
              strokeDashoffset={Math.round(260 * (1 - t))}
              strokeLinecap="round"
            />
            {ORBIT_WAYPOINTS.slice(0, 5).map((wp, idx) => {
              const frac = idx / 4;
              const wx = 22 + frac * 236;
              const wy = 44 - Math.sin(frac * Math.PI) * 20;
              const reached = status.distance >= wp.distance;
              return (
                <circle
                  key={wp.name}
                  cx={wx}
                  cy={wy}
                  r={reached ? 3.2 : 2.2}
                  fill={reached ? "#f3ce93" : "rgba(255,255,255,0.22)"}
                />
              );
            })}
            <circle
              cx={shipX}
              cy={shipY}
              r={status.band === "resonance" ? 7 : 5}
              fill="rgba(var(--accent-rgb), 0.25)"
            />
            <circle cx={shipX} cy={shipY} r="3.4" fill="var(--accent)" />
          </svg>
        </div>
      )}

      <footer className="orbit-foot">
        <span>{status.waypoint.name}</span>
        <small>
          {status.nextWaypoint
            ? `下一站 ${status.nextWaypoint.name} (${status.nextWaypoint.distance} ly)`
            : "已抵达深空灯塔"}
        </small>
      </footer>
    </section>
  );
}
