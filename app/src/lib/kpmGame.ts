import type { KpmGameSkin, SceneId, Session } from "../types";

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

export interface CompanionStage {
  level: number;
  distance: number;
  name: string;
  en: string;
  craftName: string;
  lore: string;
  perk: string;
}

export interface CompanionStationState extends CompanionStage {
  reached: boolean;
  remainingDistance: number;
}

export const KPM_GAME_SKINS: KpmGameSkin[] = ["orbit", "terrarium", "abyss"];

export const ORBIT_WAYPOINTS: OrbitWaypoint[] = [
  { distance: 0, name: "近地星港", en: "ORBIT GATE" },
  { distance: 5, name: "月海微光", en: "LUNAR SEA" },
  { distance: 15, name: "晨昏金星", en: "MORNING STAR" },
  { distance: 35, name: "猎户星环", en: "ORION ARC" },
  { distance: 70, name: "织女灯塔", en: "VEGA BEACON" },
  { distance: 120, name: "深空共振", en: "DEEP RESONANCE" },
];

const COMPANION_STAGES: Record<KpmGameSkin, CompanionStage[]> = {
  orbit: [
    {
      level: 1,
      distance: 0,
      name: "近地星港",
      en: "ORBIT GATE",
      craftName: "微光探测梭",
      lore: "锚泊在地球静风层的第一站，只要落键就能点燃离子尾焰。",
      perk: "解锁基础矢量穿梭艇",
    },
    {
      level: 2,
      distance: 5,
      name: "月海微光",
      en: "LUNAR SEA",
      craftName: "银辉光帆艇",
      lore: "掠过环形山边缘的宁静海，展开一对捕捉心流微风的金色光帆。",
      perk: "飞船展开双侧微光太阳帆",
    },
    {
      level: 3,
      distance: 15,
      name: "晨昏金星",
      en: "MORNING STAR",
      craftName: "暮光离子巡洋",
      lore: "穿行在琥珀云海与晨昏线交界处，发动机尾迹切换为双束聚焦。",
      perk: "升级双子推力尾迹与护航星尘",
    },
    {
      level: 4,
      distance: 35,
      name: "猎户星环",
      en: "ORION ARC",
      craftName: "弦月跃迁舰",
      lore: "穿过冰晶碎片环带，平稳的心流节律足以让船体进入曲率滑行。",
      perk: "激活前缘偏导护盾与星环航迹",
    },
    {
      level: 5,
      distance: 70,
      name: "织女灯塔",
      en: "VEGA BEACON",
      craftName: "北极星脉冲舰",
      lore: "远方恒星灯塔为你校准航向，每一分钟稳定输出都将化作金色航标。",
      perk: "加装共鸣光环与恒星灯塔投影",
    },
    {
      level: 6,
      distance: 120,
      name: "深空共振",
      en: "DEEP RESONANCE",
      craftName: "澄镜深空方舟",
      lore: "抵达深空灯塔终点，所有敲击节律在此汇聚成静谧常亮的星系。",
      perk: "解锁终极环形星舰与满星穹光带",
    },
  ],
  terrarium: [
    {
      level: 1,
      distance: 0,
      name: "微光苔芽",
      en: "MOSS SPROUT",
      craftName: "破土苔芽",
      lore: "透明玻璃盅里的第一抹绿意，在潮湿的黑土砂砾层悄悄舒展。",
      perk: "萌发翠绿主芽与砂砾腐殖层",
    },
    {
      level: 2,
      distance: 5,
      name: "蕨叶初展",
      en: "FERN FROND",
      craftName: "羽状翠蕨",
      lore: "两侧卷曲的蕨叶顺着呼吸慢慢打开，苔藓开始铺满圆润的鹅卵石。",
      perk: "长出双羽蕨叶与弧面苔藓丘",
    },
    {
      level: 3,
      distance: 15,
      name: "荧光菌落",
      en: "SPORE GROVE",
      craftName: "夜光孢菌",
      lore: "菌丝在微湿空气中点亮两盏暖琥珀与青蓝小灯笼，夜晚也清晰可见。",
      perk: "林下诞生发光小蘑菇群落",
    },
    {
      level: 4,
      distance: 35,
      name: "朝露花蕾",
      en: "DEW BLOSSOM",
      craftName: "晨露铃兰",
      lore: "稳健的输入频率像一场绵细春雨，悬起清澈露珠并顶出淡金花苞。",
      perk: "顶芽结出晶莹露珠花苞与花粉",
    },
    {
      level: 5,
      distance: 70,
      name: "琉璃盛放",
      en: "GLASS BLOOM",
      craftName: "琉璃星兰",
      lore: "主花彻底绽放，玻璃穹顶里开始飘浮起成群慢舞的森林萤火微光。",
      perk: "双瓣花冠绽放与萤火孢子群",
    },
    {
      level: 6,
      distance: 120,
      name: "秘境生态",
      en: "LIVING SANCTUARY",
      craftName: "微光琉璃秘境",
      lore: "苔丘、蕨林、夜光菌与繁花共生成完整微缩生态，伴随长久专注。",
      perk: "点亮悬垂藤蔓与穹顶虹晕",
    },
  ],
  abyss: [
    {
      level: 1,
      distance: 0,
      name: "浅海珊瑚",
      en: "CORAL SHELF",
      craftName: "浅海探测球",
      lore: "从阳光透入的浅海陆架起航，黄青探照灯穿过清澈海面。",
      perk: "开启迷你球形潜器与海面透光波",
    },
    {
      level: 2,
      distance: 5,
      name: "蓝洞海脊",
      en: "BLUE RIDGE",
      craftName: "巡洋潜艇",
      lore: "越过珊瑚断崖潜入暮光海脊，尾桨随敲击频率吐出一串银色气泡。",
      perk: "加装水平稳定尾翼与气泡尾迹",
    },
    {
      level: 3,
      distance: 15,
      name: "热泉微光",
      en: "VENT GLOW",
      craftName: "声呐科考艇",
      lore: "温暖的海底热泉升起矿物微光，声呐扇形波束开始探索前路。",
      perk: "激活前向探照声呐与热泉珊瑚",
    },
    {
      level: 4,
      distance: 35,
      name: "水母星云",
      en: "JELLY NEBULA",
      craftName: "光翼深潜器",
      lore: "半透明发光水母在暗蓝深海缓缓浮游，心流越稳光晕越清亮。",
      perk: "偶遇发光水母群与双侧侧翼",
    },
    {
      level: 5,
      distance: 70,
      name: "沉船秘库",
      en: "SUNKEN ARCHIVE",
      craftName: "蛟龙星舟",
      lore: "驶过长满海藻的深海遗迹，小型灯笼鱼群在舷窗外列队护航。",
      perk: "迎来护航灯笼鱼群与共振船灯",
    },
    {
      level: 6,
      distance: 120,
      name: "深渊灯塔",
      en: "ABYSS BEACON",
      craftName: "深渊母舰",
      lore: "万米海沟底部的静谧灯塔已点亮，键盘之外再无喧嚣与风浪。",
      perk: "点亮深海晶柱灯塔与全频声呐",
    },
  ],
};

export interface OrbitStatus {
  skin: KpmGameSkin;
  distance: number;
  level: number;
  craftName: string;
  stageLore: string;
  stagePerk: string;
  unitLabel: string;
  band: OrbitBand;
  bandLabel: string;
  hint: string;
  speedRatio: number; // 0..1 visual meter
  velocity: number; // distance units per minute
  resonanceSec: number;
  resonanceCharge: number; // 0..1
  resonanceActive: boolean;
  etaMinutes: number | null;
  waypoint: OrbitWaypoint;
  nextWaypoint: OrbitWaypoint | null;
  progressToNext: number;
  unlockedCount: number;
  stations: CompanionStationState[];
}

export function cycleKpmGameSkin(current: KpmGameSkin = "orbit"): KpmGameSkin {
  const idx = KPM_GAME_SKINS.indexOf(current);
  return KPM_GAME_SKINS[(idx + 1) % KPM_GAME_SKINS.length];
}

export function skinLabel(skin: KpmGameSkin): string {
  if (skin === "terrarium") return "桌隅苔藓";
  if (skin === "abyss") return "深海微潜";
  return "星穹航线";
}

export function skinUnitLabel(skin: KpmGameSkin): string {
  if (skin === "terrarium") return "生长值";
  if (skin === "abyss") return "m 深";
  return "ly";
}

export function skinDisplayTitle(skin: KpmGameSkin): string {
  if (skin === "terrarium") return "桌隅微生态";
  if (skin === "abyss") return "深海静潜";
  return "星穹航线";
}

export function estimateOrbitVelocity(params: {
  kpm: number;
  deleteRate?: number;
  scene: SceneId;
  paused?: boolean;
  resonanceActive?: boolean;
}): number {
  if (params.paused) return 0;
  if (params.scene !== "writing") {
    return Number((0.024 * 120).toFixed(2)); // 2.88 units/min
  }
  const effectiveKpm = Math.min(240, Math.max(0, params.kpm));
  const delDamp = (params.deleteRate ?? 0) > 0.35 ? 0.65 : 1.0;
  const resMul = params.resonanceActive ? 1.15 : 1.0;
  const step = (0.008 + (effectiveKpm / 120) * 0.025 * delDamp) * resMul;
  return Number((step * 120).toFixed(2));
}

export function computeCareerOrbitStats(
  sessions: Pick<Session, "orbitDistance">[],
  liveDistance = 0,
): {
  totalDistance: number;
  bestSessionDistance: number;
  sessionCount: number;
} {
  let sum = 0;
  let best = 0;
  let count = 0;
  for (const s of sessions) {
    const d = Number(s.orbitDistance ?? 0);
    if (Number.isFinite(d) && d > 0) {
      sum += d;
      if (d > best) best = d;
      count += 1;
    }
  }
  const live = Math.max(0, liveDistance);
  if (live > best) best = live;
  return {
    totalDistance: Number((sum + live).toFixed(1)),
    bestSessionDistance: Number(best.toFixed(1)),
    sessionCount: count,
  };
}

export function resolveOrbitStatus(params: {
  distance: number;
  kpm: number;
  deleteRate?: number;
  scene: SceneId;
  paused?: boolean;
  skin?: KpmGameSkin;
  velocity?: number;
  resonanceSec?: number;
}): OrbitStatus {
  const skin: KpmGameSkin = params.skin ?? "orbit";
  const stages = COMPANION_STAGES[skin] ?? COMPANION_STAGES.orbit;
  const safeDist = Math.max(0, Number(params.distance.toFixed(1)));
  let stageIdx = 0;

  for (let i = 0; i < stages.length; i += 1) {
    if (safeDist >= stages[i].distance) {
      stageIdx = i;
    }
  }

  const currentStage = stages[stageIdx];
  const nextStage = stages[stageIdx + 1] ?? null;
  const waypoint: OrbitWaypoint = {
    distance: currentStage.distance,
    name: currentStage.name,
    en: currentStage.en,
  };
  const nextWaypoint: OrbitWaypoint | null = nextStage
    ? {
        distance: nextStage.distance,
        name: nextStage.name,
        en: nextStage.en,
      }
    : null;

  const progressToNext = nextStage
    ? Math.min(
        1,
        Math.max(
          0,
          (safeDist - currentStage.distance) /
            Math.max(1, nextStage.distance - currentStage.distance),
        ),
      )
    : 1;

  const stations: CompanionStationState[] = stages.map((stage) => ({
    ...stage,
    reached: safeDist >= stage.distance,
    remainingDistance: Math.max(0, Number((stage.distance - safeDist).toFixed(1))),
  }));

  const kpm = Math.max(0, params.kpm);
  const resSec = Math.max(
    0,
    params.resonanceSec ?? (params.scene === "writing" && !params.paused && kpm >= 95 && kpm <= 230 ? 4 : 0),
  );
  const resonanceActive = !params.paused && params.scene === "writing" && resSec >= 10;
  const resonanceCharge = params.paused || params.scene !== "writing" ? 0 : Math.min(1, resSec / 10);

  const velocity =
    params.velocity !== undefined && Number.isFinite(params.velocity)
      ? Math.max(0, Number(params.velocity.toFixed(2)))
      : estimateOrbitVelocity({
          kpm,
          deleteRate: params.deleteRate,
          scene: params.scene,
          paused: params.paused,
          resonanceActive,
        });

  const etaMinutes =
    nextStage && velocity > 0.1
      ? Math.max(1, Math.ceil((nextStage.distance - safeDist) / velocity))
      : null;

  const base = {
    skin,
    distance: safeDist,
    level: currentStage.level,
    craftName: currentStage.craftName,
    stageLore: currentStage.lore,
    stagePerk: currentStage.perk,
    unitLabel: skinUnitLabel(skin),
    velocity,
    resonanceSec: resSec,
    resonanceCharge,
    resonanceActive,
    etaMinutes,
    waypoint,
    nextWaypoint,
    progressToNext,
    unlockedCount: stageIdx + 1,
    stations,
  };

  if (params.paused) {
    return {
      ...base,
      band: "paused",
      bandLabel: "停泊待命",
      hint: "暂停期间航程冻结，不会回退",
      speedRatio: 0.08,
    };
  }

  if (params.scene !== "writing") {
    return {
      ...base,
      band: "passive",
      bandLabel: "静水巡航",
      hint:
        params.scene === "reading"
          ? "阅读网课场景按专注时长匀速护航"
          : "纸笔伴学场景安静伴飞，无需敲键盘",
      speedRatio: 0.45,
    };
  }

  if (kpm < 20) {
    return {
      ...base,
      band: "glide",
      bandLabel: "思考滑行",
      hint: "构思停顿期保留全部里程，保持低耗惯性前行",
      speedRatio: 0.22,
    };
  }
  if (kpm > 250) {
    return {
      ...base,
      band: "steady_cap",
      bandLabel: "稳压上限",
      hint: "已触发节律稳压保护，平稳输入更能点亮共振",
      speedRatio: 0.86,
    };
  }
  if (kpm >= 95) {
    return {
      ...base,
      band: "resonance",
      bandLabel: resonanceActive ? "共振 ×1.15" : "心流聚能",
      hint:
        (params.deleteRate ?? 0) > 0.3
          ? "大幅回改降速缓冲中 · 保持当前思考节奏"
          : resonanceActive
            ? "稳定心流已激活 1.15 倍加速推进"
            : `再稳住 ${Math.max(1, 10 - resSec)}s 95–230 KPM 即可点亮共振 ×1.15`,
      speedRatio: Math.min(1, 0.65 + (kpm - 95) / 240),
    };
  }

  return {
    ...base,
    band: "cruise",
    bandLabel: "匀速推进",
    hint: "输入超过 95 KPM 可开始积攒心流共振能量",
    speedRatio: 0.35 + ((kpm - 20) / 75) * 0.3,
  };
}
