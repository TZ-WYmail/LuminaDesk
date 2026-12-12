import { useId, useMemo, useState } from "react";
import type { KpmGameSkin, SceneId } from "../types";
import {
  KPM_GAME_SKINS,
  resolveOrbitStatus,
  skinDisplayTitle,
  skinLabel,
} from "../lib/kpmGame";

interface OrbitCompanionProps {
  distance: number;
  careerDistance?: number;
  kpm: number;
  deleteRate?: number;
  scene: SceneId;
  paused?: boolean;
  lowPower?: boolean;
  skin?: KpmGameSkin;
  velocity?: number;
  resonanceSec?: number;
  compact?: boolean;
  onToggleSkin?: () => void;
  onSelectSkin?: (skin: KpmGameSkin) => void;
}

const STAR_COORDS = [
  { x: 24, y: 18, r: 0.9, delay: "0s" },
  { x: 52, y: 34, r: 1.2, delay: "0.4s" },
  { x: 86, y: 14, r: 1.0, delay: "1.1s" },
  { x: 118, y: 27, r: 0.85, delay: "0.7s" },
  { x: 148, y: 16, r: 1.3, delay: "1.5s" },
  { x: 176, y: 36, r: 0.9, delay: "0.3s" },
  { x: 204, y: 20, r: 1.15, delay: "1.3s" },
  { x: 238, y: 39, r: 0.95, delay: "0.8s" },
  { x: 274, y: 19, r: 1.1, delay: "0.5s" },
  { x: 292, y: 52, r: 0.85, delay: "1.6s" },
  { x: 40, y: 74, r: 0.85, delay: "1.2s" },
  { x: 190, y: 76, r: 1.0, delay: "0.9s" },
];

const POLLEN_MOTES = [
  { x: 96, y: 36, r: 2.1, delay: "0s" },
  { x: 132, y: 24, r: 1.6, delay: "0.7s" },
  { x: 172, y: 28, r: 2.3, delay: "1.2s" },
  { x: 206, y: 40, r: 1.7, delay: "0.4s" },
  { x: 152, y: 44, r: 1.5, delay: "1.6s" },
];

function quadPoint(
  t: number,
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
): { x: number; y: number; angleDeg: number } {
  const mt = 1 - t;
  const x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0];
  const y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1];
  const dx = 2 * mt * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
  const dy = 2 * mt * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return { x, y, angleDeg };
}

export function OrbitCompanion({
  distance,
  careerDistance,
  kpm,
  deleteRate,
  scene,
  paused = false,
  lowPower = false,
  skin = "orbit",
  velocity,
  resonanceSec,
  compact = false,
  onToggleSkin,
  onSelectSkin,
}: OrbitCompanionProps) {
  const uid = useId().replace(/:/g, "");
  const [atlasOpen, setAtlasOpen] = useState(false);
  const [inspectedLevel, setInspectedLevel] = useState<number | null>(null);

  const status = useMemo(
    () =>
      resolveOrbitStatus({
        distance,
        kpm,
        deleteRate,
        scene,
        paused,
        skin,
        velocity,
        resonanceSec,
      }),
    [distance, kpm, deleteRate, scene, paused, skin, velocity, resonanceSec],
  );

  const isAnimated = !lowPower && !paused;
  const isActiveThrust = isAnimated && (scene !== "writing" || kpm >= 20);
  const t = status.progressToNext;

  // Orbit quadratic bezier curve geometry (viewBox 0 0 306 94)
  const orbitPose = quadPoint(t, [22, 68], [153, 14], [284, 68]);
  // Abyss dive curve geometry (descending gently rightwards)
  const abyssPose = quadPoint(t, [24, 30], [153, 74], [282, 46]);

  const throttleBars = 6;
  const activeBars = Math.max(
    paused ? 0 : 1,
    Math.min(throttleBars, Math.round(status.speedRatio * throttleBars)),
  );

  const inspectedStation =
    inspectedLevel != null
      ? status.stations.find((s) => s.level === inspectedLevel) ??
        status.stations[status.level - 1]
      : status.stations[status.level - 1];

  const handleInspectStation = (level: number) => {
    if (atlasOpen && inspectedLevel === level) {
      setAtlasOpen(false);
      setInspectedLevel(null);
    } else {
      setInspectedLevel(level);
      setAtlasOpen(true);
    }
  };

  return (
    <section
      className={`orbit-card orbit-card--${status.band} orbit-card--skin-${skin} ${
        compact ? "is-compact" : ""
      } ${lowPower ? "is-low-power" : ""} ${
        status.resonanceActive ? "is-resonance-on" : ""
      }`}
      aria-label="心流输入伴学小游戏"
      data-stop-open
    >
      <header className="orbit-head">
        <div className="orbit-title">
          <span className="orbit-lv-badge">Lv.{status.level}</span>
          <span className="orbit-world-name">{skinDisplayTitle(skin)}</span>
          <em className={`orbit-band orbit-band--${status.band}`}>
            {status.bandLabel}
          </em>
        </div>

        <div className="orbit-meta">
          <strong>
            {status.distance.toFixed(1)} {status.unitLabel}
          </strong>
          {careerDistance !== undefined && careerDistance > status.distance && (
            <span className="orbit-career-pill" title="历史总累计里程">
              累计 {careerDistance.toFixed(0)}
            </span>
          )}
          <button
            type="button"
            className={`orbit-skin-btn ${atlasOpen ? "is-active" : ""}`}
            onClick={(event) => {
              event.stopPropagation();
              setAtlasOpen((prev) => !prev);
            }}
            title="查看 6 阶进化图鉴与驿站情报"
          >
            图鉴
          </button>
          {onSelectSkin ? (
            <div className="orbit-skin-tabs" role="group" aria-label="切换世界皮肤">
              {KPM_GAME_SKINS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={skin === item ? "is-active" : ""}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectSkin(item);
                  }}
                >
                  {skinLabel(item).slice(0, 2)}
                </button>
              ))}
            </div>
          ) : (
            onToggleSkin && (
              <button
                type="button"
                className="orbit-skin-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleSkin();
                }}
                title="切换陪伴世界（星穹航线 / 桌隅苔藓 / 深海微潜）"
              >
                换景
              </button>
            )
          )}
        </div>
      </header>

      <div className="orbit-canvas">
        {skin === "orbit" && (
          <svg viewBox="0 0 306 94" aria-hidden="true">
            <defs>
              <linearGradient id={`sky-${uid}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#071923" />
                <stop offset="55%" stopColor="#0c2635" />
                <stop offset="100%" stopColor="#081721" />
              </linearGradient>
              <radialGradient id={`planet-${uid}`} cx="35%" cy="32%" r="70%">
                <stop offset="0%" stopColor="#f3ce93" stopOpacity="0.9" />
                <stop offset="58%" stopColor="#b87d52" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#203242" stopOpacity="0.1" />
              </radialGradient>
              <linearGradient id={`wake-${uid}`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.2" />
                <stop
                  offset="100%"
                  stopColor={status.resonanceActive ? "#f3ce93" : "var(--accent)"}
                  stopOpacity="0.95"
                />
              </linearGradient>
            </defs>

            <rect x="0" y="0" width="306" height="94" rx="10" fill={`url(#sky-${uid})`} />

            {/* Distant nebula arc + ringed planet */}
            <path
              d="M 10 88 Q 145 48 296 84"
              fill="none"
              stroke="rgba(159, 232, 242, 0.08)"
              strokeWidth="12"
            />
            <g transform="translate(260 22)">
              <circle cx="0" cy="0" r="11" fill={`url(#planet-${uid})`} />
              <ellipse
                cx="0"
                cy="0"
                rx="19"
                ry="4.5"
                transform="rotate(-18)"
                fill="none"
                stroke="rgba(243, 206, 147, 0.42)"
                strokeWidth="1.2"
              />
            </g>

            {/* Starfield */}
            {STAR_COORDS.map((star, idx) => (
              <circle
                key={idx}
                className={isAnimated ? "orbit-twinkle" : ""}
                style={isAnimated ? { animationDelay: star.delay } : undefined}
                cx={star.x}
                cy={star.y}
                r={star.r}
                fill={idx % 3 === 0 ? "#f3ce93" : "#dff7fc"}
                opacity={0.58}
              />
            ))}

            {/* Resonance speed streaks */}
            {isAnimated && (status.band === "resonance" || status.band === "steady_cap") && (
              <g className="orbit-warp-lines" stroke="#9fe8f2" strokeWidth="1" strokeLinecap="round">
                <line x1="28" y1="26" x2="54" y2="26" opacity="0.35" />
                <line x1="88" y1="60" x2="122" y2="60" opacity="0.28" />
                <line x1="172" y1="22" x2="206" y2="22" opacity="0.32" />
              </g>
            )}

            {/* Trajectory */}
            <path
              d="M 22 68 Q 153 14 284 68"
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="1.6"
              strokeDasharray="3 4"
            />
            <path
              d="M 22 68 Q 153 14 284 68"
              fill="none"
              stroke={`url(#wake-${uid})`}
              strokeWidth={status.resonanceActive ? 2.8 : 2}
              strokeDasharray="286"
              strokeDashoffset={Math.round(286 * (1 - t))}
              strokeLinecap="round"
            />

            {/* Waypoint beacons */}
            {status.stations.map((wp, idx) => {
              const frac = idx / 5;
              const p = quadPoint(frac, [22, 68], [153, 14], [284, 68]);
              const selected = inspectedLevel === wp.level && atlasOpen;
              return (
                <g
                  key={wp.level}
                  className="orbit-node-hit"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleInspectStation(wp.level);
                  }}
                >
                  <circle cx={p.x} cy={p.y} r="7" fill="transparent" />
                  {selected && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r="5.5"
                      fill="none"
                      stroke="#9fe8f2"
                      strokeWidth="1"
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={wp.reached ? 3.2 : 2.1}
                    fill={wp.reached ? "#f3ce93" : "rgba(255,255,255,0.28)"}
                  />
                </g>
              );
            })}

            {/* Evolving Vector Spacecraft */}
            <g transform={`translate(${orbitPose.x.toFixed(1)} ${orbitPose.y.toFixed(1)}) rotate(${orbitPose.angleDeg.toFixed(1)})`}>
              {/* Ship energy halo (Lv.5+) */}
              {status.level >= 5 && (
                <circle
                  cx="0"
                  cy="0"
                  r="13"
                  fill="none"
                  stroke={status.resonanceActive ? "rgba(243, 206, 147, 0.48)" : "rgba(159, 232, 242, 0.32)"}
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />
              )}

              {/* Thruster exhaust plume */}
              {isActiveThrust && (
                <g className={status.resonanceActive ? "orbit-flame is-boost" : "orbit-flame"}>
                  <polygon
                    points={`-6,-2.2 -${11 + Math.round(status.speedRatio * 10)},0 -6,2.2`}
                    fill={status.resonanceActive ? "#f3ce93" : "#9fe8f2"}
                    opacity="0.82"
                  />
                  {status.level >= 3 && (
                    <>
                      <polygon
                        points="-5,-4.6 -12,-3.8 -5,-3"
                        fill="#9fe8f2"
                        opacity="0.65"
                      />
                      <polygon
                        points="-5,3 -12,3.8 -5,4.6"
                        fill="#9fe8f2"
                        opacity="0.65"
                      />
                    </>
                  )}
                </g>
              )}

              {/* Solar sail wings (Lv.2+) */}
              {status.level >= 2 && (
                <g>
                  <polygon
                    points="-3,-3 -8,-10 1,-4"
                    fill="rgba(243, 206, 147, 0.72)"
                  />
                  <polygon
                    points="-3,3 -8,10 1,4"
                    fill="rgba(243, 206, 147, 0.72)"
                  />
                </g>
              )}

              {/* Forward deflector bow (Lv.4+) */}
              {status.level >= 4 && (
                <path
                  d="M 4 -6 Q 11 0 4 6"
                  fill="none"
                  stroke="rgba(159, 232, 242, 0.68)"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              )}

              {/* Spacecraft hull */}
              <polygon
                points="9,0 -4,-4.5 -2,0 -4,4.5"
                fill={status.resonanceActive ? "#fde6be" : "#e7fbff"}
                stroke="#7ad9eb"
                strokeWidth="0.9"
              />
              <circle cx="1.8" cy="0" r="1.4" fill="#09212c" />
            </g>
          </svg>
        )}

        {skin === "terrarium" && (
          <svg viewBox="0 0 306 94" aria-hidden="true">
            <defs>
              <linearGradient id={`dome-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0a201f" />
                <stop offset="65%" stopColor="#0c2824" />
                <stop offset="100%" stopColor="#13221c" />
              </linearGradient>
              <linearGradient id={`moss-${uid}`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#2e725c" />
                <stop offset="50%" stopColor="#4da583" />
                <stop offset="100%" stopColor="#357d64" />
              </linearGradient>
            </defs>

            <rect x="0" y="0" width="306" height="94" rx="10" fill={`url(#dome-${uid})`} />

            {/* Glass Cloche Outline + Highlight */}
            <path
              d="M 44 82 L 44 46 A 109 44 0 0 1 262 46 L 262 82"
              fill="none"
              stroke="rgba(205, 248, 232, 0.22)"
              strokeWidth="1.4"
            />
            <path
              d="M 54 44 A 96 36 0 0 1 118 14"
              fill="none"
              stroke="rgba(255, 255, 255, 0.14)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />

            {/* Hanging canopy vine (Lv.6) */}
            {status.level >= 6 && (
              <path
                d="M 96 14 Q 112 24 126 15 M 184 15 Q 202 26 218 16"
                fill="none"
                stroke="#9fe3c0"
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.72"
              />
            )}

            {/* Soil, Pebble Layer & Moss Mound */}
            <path
              d="M 44 76 Q 108 62 153 68 Q 202 59 262 76 L 262 84 L 44 84 Z"
              fill={`url(#moss-${uid})`}
              opacity="0.72"
            />
            <rect x="44" y="79" width="218" height="7" rx="3" fill="#231f1b" />
            <rect
              x="44"
              y="79"
              width={Math.max(12, Math.round(t * 218))}
              height="7"
              rx="3"
              fill={status.resonanceActive ? "#f3ce93" : "#7fd9b0"}
              opacity="0.75"
            />
            {/* Pebbles */}
            <ellipse cx="86" cy="75" rx="6" ry="3" fill="rgba(210, 224, 222, 0.25)" />
            <ellipse cx="218" cy="74" rx="8" ry="3.2" fill="rgba(210, 224, 222, 0.22)" />

            {/* Terrarium Flora Evolution (Lv.1..6) */}
            <g transform="translate(153 69)">
              {/* Fern fronds (Lv.2+) */}
              {status.level >= 2 && (
                <g fill="none" stroke="#6ec79e" strokeWidth="1.6" strokeLinecap="round">
                  <path d="M -8 2 C -22 -6 -30 -18 -36 -22" />
                  <path d="M 8 2 C 22 -6 30 -18 36 -22" />
                  <path d="M -20 -8 L -28 -5 M -28 -14 L -35 -12" strokeWidth="1.2" />
                  <path d="M 20 -8 L 28 -5 M 28 -14 L 35 -12" strokeWidth="1.2" />
                </g>
              )}

              {/* Bioluminescent Mushrooms (Lv.3+) */}
              {status.level >= 3 && (
                <g>
                  <line x1="-50" y1="3" x2="-50" y2="-8" stroke="#dfefe8" strokeWidth="1.8" />
                  <path d="M -58 -8 Q -50 -18 -42 -8 Z" fill="#f3ce93" />
                  <circle cx="-52" cy="-11" r="1" fill="#fff7e2" />
                  <line x1="48" y1="4" x2="48" y2="-5" stroke="#dfefe8" strokeWidth="1.5" />
                  <path d="M 41 -5 Q 48 -13 55 -5 Z" fill="#9fe8f2" />
                </g>
              )}

              {/* Central Living Stem + Leaves (Lv.1+) */}
              <path
                d="M 0 0 C -3 -16 -3 -28 0 -39"
                fill="none"
                stroke="#9fe3c0"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M 0 -13 C -12 -16 -18 -24 -8 -28 C -2 -24 0 -17 0 -13 Z"
                fill="rgba(159, 227, 192, 0.8)"
              />
              <path
                d="M 0 -22 C 13 -24 19 -32 9 -36 C 3 -31 0 -26 0 -22 Z"
                fill="rgba(159, 232, 242, 0.82)"
              />

              {/* Dew Bud (Lv.4+) & Crystal Flower (Lv.5+) */}
              {status.level === 4 && (
                <circle cx="0" cy="-42" r="4.5" fill="#f3ce93" opacity="0.92" />
              )}
              {status.level >= 5 && (
                <g transform="translate(0 -42)">
                  <circle cx="-4" cy="-1" r="3.4" fill="rgba(159, 232, 242, 0.85)" />
                  <circle cx="4" cy="-1" r="3.4" fill="rgba(159, 232, 242, 0.85)" />
                  <circle cx="0" cy="-5" r="3.4" fill="rgba(222, 250, 239, 0.92)" />
                  <circle
                    cx="0"
                    cy="-1"
                    r={status.resonanceActive ? 3.2 : 2.3}
                    fill="#f3ce93"
                  />
                </g>
              )}
            </g>

            {/* Firefly / Pollen Motes reacting to typing rhythm */}
            {isActiveThrust &&
              POLLEN_MOTES.slice(0, status.resonanceActive ? 5 : 3).map((m, idx) => (
                <circle
                  key={idx}
                  className={isAnimated ? "orbit-dew" : ""}
                  style={isAnimated ? { animationDelay: m.delay } : undefined}
                  cx={m.x}
                  cy={m.y}
                  r={m.r}
                  fill={idx % 2 === 0 ? "#9fe8f2" : "#f3ce93"}
                  opacity="0.82"
                />
              ))}

            {/* Station beacons on moss baseline */}
            {status.stations.map((wp, idx) => {
              const bx = 54 + idx * 39;
              return (
                <g
                  key={wp.level}
                  className="orbit-node-hit"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleInspectStation(wp.level);
                  }}
                >
                  <circle cx={bx} cy="82.5" r="6" fill="transparent" />
                  <circle
                    cx={bx}
                    cy="82.5"
                    r={wp.reached ? 2.8 : 1.9}
                    fill={wp.reached ? "#f3ce93" : "rgba(255,255,255,0.28)"}
                  />
                </g>
              );
            })}
          </svg>
        )}

        {skin === "abyss" && (
          <svg viewBox="0 0 306 94" aria-hidden="true">
            <defs>
              <linearGradient id={`sea-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0a2d3e" />
                <stop offset="55%" stopColor="#061b29" />
                <stop offset="100%" stopColor="#040f17" />
              </linearGradient>
              <linearGradient id={`beam-${uid}`} x1="0" y1="0" x2="1" y2="0">
                <stop
                  offset="0%"
                  stopColor={status.resonanceActive ? "#f3ce93" : "#9fe8f2"}
                  stopOpacity={status.resonanceActive ? 0.36 : 0.22}
                />
                <stop offset="100%" stopColor="#9fe8f2" stopOpacity="0" />
              </linearGradient>
            </defs>

            <rect x="0" y="0" width="306" height="94" rx="10" fill={`url(#sea-${uid})`} />

            {/* Surface light shimmer + seabed ridge */}
            <path
              d="M 0 11 Q 75 6 153 11 T 306 11"
              fill="none"
              stroke="rgba(159, 232, 242, 0.16)"
              strokeWidth="1.4"
            />
            <path
              d="M 0 82 Q 60 72 115 79 T 236 74 L 306 79 L 306 94 L 0 94 Z"
              fill="#091f2a"
            />

            {/* Hydrothermal glow & coral */}
            <path
              d="M 52 80 L 52 67 M 52 73 L 45 68 M 52 71 L 58 67"
              fill="none"
              stroke="#4d9d9a"
              strokeWidth="1.6"
              strokeLinecap="round"
              opacity="0.7"
            />
            {status.level >= 6 && (
              <polygon
                points="278,78 283,46 288,78"
                fill="rgba(159, 232, 242, 0.34)"
                stroke="#9fe8f2"
                strokeWidth="0.8"
              />
            )}

            {/* Jellyfish (Lv.4+) & Lanternfish (Lv.5+) */}
            {status.level >= 4 && (
              <g transform="translate(238 28)" opacity="0.78">
                <path d="M -8 0 A 8 7 0 0 1 8 0 Z" fill="rgba(159, 232, 242, 0.45)" />
                <path
                  d="M -5 0 C -6 6 -4 10 -6 14 M 0 0 C 1 6 -1 11 0 15 M 5 0 C 6 6 4 10 6 13"
                  fill="none"
                  stroke="#9fe8f2"
                  strokeWidth="1"
                  strokeLinecap="round"
                />
              </g>
            )}
            {status.level >= 5 && (
              <g fill="#f3ce93" opacity="0.78">
                <ellipse cx="188" cy="24" rx="3" ry="1.4" />
                <ellipse cx="198" cy="29" rx="2.6" ry="1.2" />
                <ellipse cx="194" cy="19" rx="2.4" ry="1.1" />
              </g>
            )}

            {/* Dive Path */}
            <path
              d="M 24 30 Q 153 74 282 46"
              fill="none"
              stroke="rgba(159, 232, 242, 0.14)"
              strokeWidth="1.4"
              strokeDasharray="3 4"
            />
            <path
              d="M 24 30 Q 153 74 282 46"
              fill="none"
              stroke={status.resonanceActive ? "#f3ce93" : "#75d5e6"}
              strokeWidth="2"
              strokeDasharray="286"
              strokeDashoffset={Math.round(286 * (1 - t))}
              strokeLinecap="round"
            />

            {/* Dive beacons */}
            {status.stations.map((wp, idx) => {
              const p = quadPoint(idx / 5, [24, 30], [153, 74], [282, 46]);
              return (
                <g
                  key={wp.level}
                  className="orbit-node-hit"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleInspectStation(wp.level);
                  }}
                >
                  <circle cx={p.x} cy={p.y} r="7" fill="transparent" />
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={wp.reached ? 3.1 : 2}
                    fill={wp.reached ? "#f3ce93" : "rgba(255,255,255,0.24)"}
                  />
                </g>
              );
            })}

            {/* Bathyscaphe Vessel */}
            <g transform={`translate(${abyssPose.x.toFixed(1)} ${abyssPose.y.toFixed(1)}) rotate(${(abyssPose.angleDeg * 0.45).toFixed(1)})`}>
              {/* Sonar beam cone */}
              <polygon points="8,0 44,-11 44,11" fill={`url(#beam-${uid})`} />
              {status.level >= 3 && isAnimated && (
                <path
                  className="orbit-sonar-arc"
                  d="M 14 -6 A 9 9 0 0 1 14 6"
                  fill="none"
                  stroke="#9fe8f2"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
              )}

              {/* Bubble trail */}
              {isActiveThrust && (
                <g fill="#dff7fc" opacity="0.65">
                  <circle className="orbit-dew" cx="-11" cy="-2" r="1.5" />
                  <circle className="orbit-dew orbit-dew--b" cx="-16" cy="-5" r="1.1" />
                </g>
              )}

              {/* Stabilizer wings (Lv.2+) */}
              {status.level >= 2 && (
                <path d="M -3 -5 L -6 -8 L 1 -5 Z" fill="#7ad9eb" opacity="0.7" />
              )}

              {/* Submarine Capsule Hull */}
              <ellipse
                cx="0"
                cy="0"
                rx="9.5"
                ry="5.5"
                fill={status.resonanceActive ? "#f6d79b" : "#8be2ee"}
                stroke="#184355"
                strokeWidth="1"
              />
              <circle cx="3.5" cy="-0.3" r="2.2" fill="#082431" />
              <circle cx="3.5" cy="-0.3" r="1.2" fill="#fde6be" opacity="0.88" />
            </g>
          </svg>
        )}
      </div>

      {/* Live Telemetry Gauges */}
      <div className="orbit-hud">
        <div className="orbit-meter">
          <div className="orbit-meter__head">
            <span>速率 +{status.velocity.toFixed(1)}/m</span>
            <span className="orbit-bars" aria-hidden="true">
              {Array.from({ length: throttleBars }).map((_, idx) => (
                <i key={idx} className={idx < activeBars ? "is-lit" : ""} />
              ))}
            </span>
          </div>
          <small>{status.craftName}</small>
        </div>

        <div className="orbit-meter">
          <div className="orbit-meter__head">
            <span>
              {status.resonanceActive
                ? "共振 ×1.15"
                : scene === "writing"
                  ? `心流充能 ${Math.min(10, status.resonanceSec)}/10s`
                  : "静水护航"}
            </span>
            <b>{Math.round(status.resonanceCharge * 100)}%</b>
          </div>
          <div className="orbit-charge-bar">
            <i style={{ width: `${Math.round(status.resonanceCharge * 100)}%` }} />
          </div>
        </div>
      </div>

      {/* Clickable 6-Station Milestone Strip */}
      <div className="orbit-milestones" role="group" aria-label="航线与图鉴节点">
        {status.stations.map((wp) => (
          <button
            key={wp.level}
            type="button"
            className={`orbit-ms-pill ${wp.reached ? "is-reached" : ""} ${
              atlasOpen && inspectedStation.level === wp.level ? "is-selected" : ""
            }`}
            onClick={(event) => {
              event.stopPropagation();
              handleInspectStation(wp.level);
            }}
            title={`${wp.name} · ${wp.distance} ${status.unitLabel}`}
          >
            <i>{wp.level}</i>
            <span>{wp.name.slice(0, 2)}</span>
          </button>
        ))}
      </div>

      {atlasOpen && inspectedStation && (
        <div className="orbit-atlas" role="region" aria-label="图鉴详情">
          <div className="orbit-atlas__head">
            <div>
              <strong>
                Lv.{inspectedStation.level} · {inspectedStation.name}
              </strong>
              <span>{inspectedStation.craftName}</span>
            </div>
            <em>
              {inspectedStation.reached
                ? "已解锁 ✓"
                : `还差 ${inspectedStation.remainingDistance} ${status.unitLabel}`}
            </em>
          </div>
          <p>{inspectedStation.lore}</p>
          <small>进阶外观：{inspectedStation.perk}</small>
        </div>
      )}

      <footer className="orbit-foot">
        <span>{status.waypoint.name}</span>
        <small>
          {status.nextWaypoint
            ? `距下站 ${status.nextWaypoint.name} 还差 ${Math.max(
                0,
                Number((status.nextWaypoint.distance - status.distance).toFixed(1)),
              )} ${status.unitLabel}${status.etaMinutes ? ` · 约 ${status.etaMinutes} 分` : ""}`
            : status.hint}
        </small>
      </footer>
    </section>
  );
}
