import type { KpmGameSkin, SceneId } from "../types";

export type OrbitBand =
  | "paused"
  | "glide"
  | "cruise"
  | "resonance"
  | "steady_cap"
  | "passive";

export interface OrbitWaypoint {
  distance: number;
  name: string;
  en: string;
}

export const ORBIT_WAYPOINTS: OrbitWaypoint[] = [
  { distance: 0, name: "近地星港", en: "ORBIT GATE" },
  { distance: 5, name: "月海微光", en: "LUNAR SEA" },
  { distance: 15, name: "晨昏金星", en: "MORNING STAR" },
  { distance: 35, name: "猎户星环", en: "ORION ARC" },
  { distance: 70, name: "织女灯塔", en: "VEGA BEACON" },
  { distance: 120, name: "深空共振", en: "DEEP RESONANCE" },
];

export interface OrbitStatus {
  distance: number;
  band: OrbitBand;
  bandLabel: string;
  hint: string;
  speedRatio: number; // 0..1 visual meter
  waypoint: OrbitWaypoint;
  nextWaypoint: OrbitWaypoint | null;
  progressToNext: number;
  unlockedCount: number;
}

export function resolveOrbitStatus(params: {
  distance: number;
  kpm: number;
  deleteRate?: number;
  scene: SceneId;
  paused?: boolean;
}): OrbitStatus {
  const safeDist = Math.max(0, Number(params.distance.toFixed(1)));
  let waypoint = ORBIT_WAYPOINTS[0];
  let nextWaypoint: OrbitWaypoint | null = ORBIT_WAYPOINTS[1];
  let unlockedCount = 1;

  for (let i = 0; i < ORBIT_WAYPOINTS.length; i += 1) {
    if (safeDist >= ORBIT_WAYPOINTS[i].distance) {
      waypoint = ORBIT_WAYPOINTS[i];
      nextWaypoint = ORBIT_WAYPOINTS[i + 1] ?? null;
      unlockedCount = i + 1;
    }
  }

  const progressToNext = nextWaypoint
    ? Math.min(
        1,
        Math.max(
          0,
          (safeDist - waypoint.distance) /
            Math.max(1, nextWaypoint.distance - waypoint.distance),
        ),
      )
    : 1;

  if (params.paused) {
    return {
      distance: safeDist,
      band: "paused",
      bandLabel: "停泊待命",
      hint: "暂停期间航程冻结，不会回退",
      speedRatio: 0.08,
      waypoint,
      nextWaypoint,
      progressToNext,
      unlockedCount,
    };
  }

  if (params.scene !== "writing") {
    return {
      distance: safeDist,
      band: "passive",
      bandLabel: "静水巡航",
      hint:
        params.scene === "reading"
          ? "阅读网课场景按专注时长匀速护航"
          : "纸笔伴学场景安静伴飞，无需敲键盘",
      speedRatio: 0.45,
      waypoint,
      nextWaypoint,
      progressToNext,
      unlockedCount,
    };
  }

  const kpm = Math.max(0, params.kpm);
  if (kpm < 20) {
    return {
      distance: safeDist,
      band: "glide",
      bandLabel: "思考滑行",
      hint: "低 KPM 构思段保留全部惯性里程，不扣分",
      speedRatio: 0.22,
      waypoint,
      nextWaypoint,
      progressToNext,
      unlockedCount,
    };
  }
  if (kpm > 250) {
    return {
      distance: safeDist,
      band: "steady_cap",
      bandLabel: "稳压上限",
      hint: "已触发节律稳压，保持自然输入效率更佳",
      speedRatio: 0.86,
      waypoint,
      nextWaypoint,
      progressToNext,
      unlockedCount,
    };
  }
  if (kpm >= 95) {
    return {
      distance: safeDist,
      band: "resonance",
      bandLabel: "心流共振",
      hint: (params.deleteRate ?? 0) > 0.3
        ? "大幅回改中 · 保持思维节奏"
        : "稳定输入频率点亮极光共振尾迹",
      speedRatio: Math.min(1, 0.65 + (kpm - 95) / 240),
      waypoint,
      nextWaypoint,
      progressToNext,
      unlockedCount,
    };
  }

  return {
    distance: safeDist,
    band: "cruise",
    bandLabel: "匀速推进",
    hint: "每一次有效敲击都在累积真实航程",
    speedRatio: 0.35 + ((kpm - 20) / 75) * 0.3,
    waypoint,
    nextWaypoint,
    progressToNext,
    unlockedCount,
  };
}

export function skinLabel(skin: KpmGameSkin): string {
  return skin === "terrarium" ? "微光盆栽" : "星穹航线";
}
