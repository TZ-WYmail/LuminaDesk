import type {
  AccentId,
  DayRecord,
  FocusConfig,
  RecapData,
  Scene,
  SceneId,
  Session,
  Settings,
} from "../types";

export const SCENES: Scene[] = [
  {
    id: "writing",
    name: "写作编程",
    en: "WRITE / CODE",
    hint: "开启掉频提醒",
    baseKpm: 176,
    baseCpm: 28,
  },
  {
    id: "reading",
    name: "阅读网课",
    en: "READ / WATCH",
    hint: "仅监测离座",
    baseKpm: 24,
    baseCpm: 18,
  },
  {
    id: "paper",
    name: "纸笔伴学",
    en: "PAPER / PEN",
    hint: "只看坐姿",
    baseKpm: 6,
    baseCpm: 5,
  },
];

export const ACCENTS: Record<
  AccentId,
  {
    name: string;
    hex: string;
    rgb: string;
    glow: string;
    lightHex: string;
    lightRgb: string;
    lightGlow: string;
  }
> = {
  auto: {
    name: "跟随桌面",
    hex: "#9fe8f2",
    rgb: "159, 232, 242",
    glow: "rgba(118, 218, 235, 0.45)",
    lightHex: "#0b7a8c",
    lightRgb: "11, 122, 140",
    lightGlow: "rgba(11, 122, 140, 0.28)",
  },
  glacier: {
    name: "冰川白",
    hex: "#9fe8f2",
    rgb: "159, 232, 242",
    glow: "rgba(118, 218, 235, 0.45)",
    lightHex: "#0b7a8c",
    lightRgb: "11, 122, 140",
    lightGlow: "rgba(11, 122, 140, 0.28)",
  },
  midnight: {
    name: "午夜蓝",
    hex: "#a6b8ff",
    rgb: "166, 184, 255",
    glow: "rgba(126, 150, 255, 0.42)",
    lightHex: "#3b4cc0",
    lightRgb: "59, 76, 192",
    lightGlow: "rgba(59, 76, 192, 0.28)",
  },
  gold: {
    name: "暖金微光",
    hex: "#f3ce93",
    rgb: "243, 206, 147",
    glow: "rgba(243, 190, 115, 0.4)",
    lightHex: "#a85d05",
    lightRgb: "168, 93, 5",
    lightGlow: "rgba(168, 93, 5, 0.28)",
  },
};

export const DEFAULT_SETTINGS: Settings = {
  glassAlpha: 0.16,
  radius: 28,
  blur: 26,
  accent: "auto",
  autoAdapt: true,
  autoSnap: true,
  lowPower: true,
  compactFocus: true,
  timelapse: true,
  posture: true,
  timerDisplayMode: "classic",
  restAudioCue: true,
  kpmGameEnabled: true,
  kpmGameSkin: "orbit",
  autoCheckUpdates: true,
};

export const SETTINGS_STORAGE_KEY = "luminadesk.settings";

export function readStoredSettings(): Settings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const clampAlpha = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function applyThemeVars(
  settings: Settings,
  adaptive?: AdaptiveTheme | null,
) {
  const root = document.documentElement;
  const useAdaptive = Boolean(settings.autoAdapt && adaptive);
  const tone: "dark" | "light" = useAdaptive && adaptive ? adaptive.tone : "dark";
  root.dataset.surfaceTone = tone;

  const userBias = (settings.glassAlpha - 0.16) * 0.7;
  const baseWidgetAlpha = useAdaptive && adaptive ? adaptive.widgetAlpha : 0.68;
  const baseTimerAlpha = useAdaptive && adaptive ? adaptive.timerAlpha : 0.78;
  const baseMainAlpha = useAdaptive && adaptive ? adaptive.mainAlpha : 0.84;

  const widgetAlpha = clampAlpha(baseWidgetAlpha + userBias, 0.48, 0.92);
  const timerAlpha = clampAlpha(baseTimerAlpha + userBias, 0.56, 0.94);
  const mainAlpha = clampAlpha(baseMainAlpha + userBias * 0.6, 0.68, 0.96);

  const baseRgb =
    useAdaptive && adaptive
      ? adaptive.baseRgb.join(", ")
      : "18, 34, 44";
  const surfaceRgb =
    useAdaptive && adaptive
      ? adaptive.surfaceRgb.join(", ")
      : "8, 19, 27";

  const preset = ACCENTS[settings.accent] ?? ACCENTS.auto;
  let accentHex = tone === "light" ? preset.lightHex : preset.hex;
  let accentRgb = tone === "light" ? preset.lightRgb : preset.rgb;
  let accentGlow = tone === "light" ? preset.lightGlow : preset.glow;

  if (settings.accent === "auto" && useAdaptive && adaptive) {
    accentHex = adaptive.accentHex;
    accentRgb = adaptive.accentRgb;
    accentGlow = adaptive.accentGlow;
  }

  root.style.setProperty("--glass-alpha", String(settings.glassAlpha));
  root.style.setProperty("--widget-alpha", widgetAlpha.toFixed(3));
  root.style.setProperty("--timer-alpha", timerAlpha.toFixed(3));
  root.style.setProperty("--main-alpha", mainAlpha.toFixed(3));
  root.style.setProperty("--glass-base-rgb", baseRgb);
  root.style.setProperty("--glass-surface-rgb", surfaceRgb);
  root.style.setProperty("--radius", `${settings.radius}px`);
  root.style.setProperty("--blur", `${settings.blur}px`);
  root.style.setProperty("--accent", accentHex);
  root.style.setProperty("--accent-strong", accentHex);
  root.style.setProperty("--accent-rgb", accentRgb);
  root.style.setProperty("--accent-glow", accentGlow);
}

export const DEFAULT_CONFIG: FocusConfig = {
  durationMin: 25,
  breakMin: 5,
  scene: "writing",
  timelapse: true,
  posture: true,
  countUp: false,
};

const pad = (n: number) => String(n).padStart(2, "0");

export const dateKey = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const addDays = (date: Date, amount: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);

export const formatClock = (totalSeconds: number) => {
  const safe = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

export const formatMinutes = (minutes: number) => {
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) return `${safe} 分钟`;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分`;
};

export const formatDateCN = (date: Date) =>
  `${date.getMonth() + 1} 月 ${date.getDate()} 日`;

export const WEEKDAYS = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

export const weekdayCN = (date: Date) => WEEKDAYS[date.getDay()];

export const greeting = (date: Date) => {
  const h = date.getHours();
  if (h < 5) return "夜深了";
  if (h < 11) return "早上好";
  if (h < 14) return "中午好";
  if (h < 18) return "下午好";
  return "晚上好";
};

export function hashString(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sceneById = (id: SceneId) =>
  SCENES.find((scene) => scene.id === id) ?? SCENES[0];

const round5 = (value: number) => Math.max(10, Math.round(value / 5) * 5);

function makeSession(
  key: string,
  index: number,
  start: string,
  minutes: number,
  scene: SceneId,
  rng: () => number,
  overrides: Partial<Session> = {},
): Session {
  const info = sceneById(scene);
  const factor = 0.82 + rng() * 0.36;
  const netInput =
    Math.round(minutes * info.baseKpm * 0.29 * factor) + Math.round(rng() * 120);
  return {
    id: `${key}-${index}-${Math.round(rng() * 1000)}`,
    dateKey: key,
    start,
    minutes,
    planned: minutes <= 30 ? 25 : minutes <= 60 ? 50 : 90,
    scene,
    netInput,
    deleteRate: Number((0.055 + rng() * 0.13).toFixed(3)),
    kpm: Math.round(info.baseKpm * (0.78 + rng() * 0.4)),
    cpm: Math.round(info.baseCpm * (0.75 + rng() * 0.55)),
    posture: Math.round(80 + rng() * 18),
    tag:
      rng() > 0.55
        ? "渐入佳境型"
        : rng() > 0.4
          ? "稳定输出型"
          : "轻度分心波动型",
    ...overrides,
  };
}

function generatedDay(date: Date, key: string): Session[] {
  const rng = mulberry32(hashString(key) ^ 0x9e3779b9);
  if (rng() < 0.15) return [];
  const count = 1 + Math.floor(rng() * 3);
  const slots = ["08:40", "10:30", "14:10", "16:00", "19:20", "21:10"];
  const sessions: Session[] = [];
  for (let i = 0; i < count; i += 1) {
    const minutes = round5(22 + rng() * 74);
    const scene = SCENES[Math.floor(rng() * SCENES.length)].id;
    sessions.push(
      makeSession(key, i, slots[Math.floor(rng() * slots.length)], minutes, scene, rng),
    );
  }
  return sessions.sort((a, b) => a.start.localeCompare(b.start));
}

function todaySessions(now: Date): Session[] {
  const key = dateKey(now);
  const rng = mulberry32(hashString(key) ^ 0x51ed270b);
  const hour = now.getHours();
  const blueprint =
    hour < 12
      ? [{ start: "07:40", minutes: 45, scene: "writing" as SceneId }]
      : hour < 18
        ? [
            { start: "08:40", minutes: 55, scene: "writing" as SceneId },
            { start: "13:20", minutes: 40, scene: "reading" as SceneId },
          ]
        : [
            { start: "08:40", minutes: 55, scene: "writing" as SceneId },
            { start: "19:20", minutes: 110, scene: "writing" as SceneId },
          ];

  return blueprint.map((item, index) => {
    const isSecond = index === 1;
    return makeSession(key, index, item.start, item.minutes, item.scene, rng, {
      netInput: isSecond ? 7620 : item.minutes === 40 ? 3110 : 4860,
      deleteRate: isSecond ? 0.094 : 0.072,
      kpm: isSecond ? 162 : 176,
      cpm: isSecond ? 24 : 32,
      posture: isSecond ? 91 : 96,
      tag: isSecond ? "渐入佳境型" : "稳定输出型",
    });
  });
}

export function buildYear(now = new Date(), demo = true): DayRecord[] {
  const today = startOfDay(now);
  const records: DayRecord[] = [];
  for (let offset = 364; offset >= 0; offset -= 1) {
    const date = addDays(today, -offset);
    const key = dateKey(date);
    const sessions = !demo
      ? []
      : offset === 0
        ? todaySessions(now)
        : date > today
          ? []
          : generatedDay(date, key);
    records.push({
      key,
      date,
      minutes: sessions.reduce((sum, session) => sum + session.minutes, 0),
      sessions,
    });
  }
  return records;
}

export interface HeatCell {
  key: string;
  date: Date;
  minutes: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
}

export interface HeatWeek {
  cells: HeatCell[];
  label: string;
}

export function levelFor(minutes: number): HeatCell["level"] {
  if (minutes <= 0) return 0;
  if (minutes <= 30) return 1;
  if (minutes <= 90) return 2;
  if (minutes <= 180) return 3;
  return 4;
}

export function buildHeatmap(days: DayRecord[], now = new Date(), weeks = 32) {
  const byKey = new Map(days.map((day) => [day.key, day]));
  const today = startOfDay(now);
  const currentSunday = addDays(today, -today.getDay());
  const firstSunday = addDays(currentSunday, -(weeks - 1) * 7);
  const columns: HeatWeek[] = [];
  const monthLabels: { label: string; column: number }[] = [];
  let previousMonth = -1;
  let previousLabelColumn = -10;

  for (let w = 0; w < weeks; w += 1) {
    const weekStart = addDays(firstSunday, w * 7);
    const cells: HeatCell[] = [];
    for (let d = 0; d < 7; d += 1) {
      const date = addDays(weekStart, d);
      const key = dateKey(date);
      const minutes = byKey.get(key)?.minutes ?? 0;
      cells.push({
        key,
        date,
        minutes,
        level: levelFor(minutes),
        future: date > today,
      });
    }
    columns.push({ cells, label: dateKey(weekStart) });

    // Label a month only at the week that actually contains its 1st, and
    // keep at least two columns of breathing room between labels.
    const monthStart = cells.find((cell) => cell.date.getDate() === 1);
    if (
      monthStart &&
      monthStart.date.getMonth() !== previousMonth &&
      w - previousLabelColumn >= 2
    ) {
      monthLabels.push({
        label: `${monthStart.date.getMonth() + 1}月`,
        column: w,
      });
      previousMonth = monthStart.date.getMonth();
      previousLabelColumn = w;
    }
  }
  return { columns, monthLabels };
}

export interface KeyCap {
  label: string;
  width: number;
  freq: number;
}

const LETTER_FREQ: Record<string, number> = {
  E: 0.93,
  A: 0.86,
  T: 0.82,
  O: 0.78,
  I: 0.74,
  N: 0.7,
  S: 0.68,
  R: 0.65,
  H: 0.62,
  L: 0.58,
  D: 0.56,
  C: 0.52,
  U: 0.5,
  M: 0.46,
  W: 0.44,
  F: 0.42,
  G: 0.4,
  Y: 0.38,
  P: 0.36,
  B: 0.34,
  V: 0.28,
  K: 0.24,
  J: 0.16,
  X: 0.14,
  Q: 0.1,
  Z: 0.08,
};

const tone = (label: string, base: number, width = 1): KeyCap => ({
  label,
  width,
  freq: base,
});

export const KEYBOARD_ROWS: KeyCap[][] = [
  [
    ..."1234567890-=".split("").map((label) => tone(label, 0.18 + Number(label) * 0.012)),
    tone("⌫", 0.86, 1.9),
  ],
  [
    ..."QWERTYUIOP[]".split("").map((label) => tone(label, LETTER_FREQ[label] ?? 0.3)),
    tone("\\", 0.2, 1.35),
  ],
  [
    tone("⇪", 0.08, 1.7),
    ..."ASDFGHJKL;'".split("").map((label) => tone(label, LETTER_FREQ[label] ?? 0.34)),
    tone("⏎", 0.58, 2.25),
  ],
  [
    tone("⇧", 0.1, 2.25),
    ..."ZXCVBNM,./".split("").map((label) => tone(label, LETTER_FREQ[label] ?? 0.22)),
    tone("⇧", 0.1, 2.7),
  ],
  [
    tone("ctrl", 0.08, 1.35),
    tone("alt", 0.09, 1.1),
    tone("⌘", 0.12, 1.25),
    tone("space", 1, 6.4),
    tone("⌘", 0.12, 1.25),
    tone("alt", 0.09, 1.1),
    tone("ctrl", 0.08, 1.35),
  ],
];

export function buildHourDensity(days: DayRecord[]) {
  const today = days[days.length - 1];
  const week = days.slice(-7);
  const total = week.reduce((sum, day) => sum + day.minutes, 0);
  const shape = [
    0.02, 0.01, 0, 0, 0, 0.02, 0.08, 0.22, 0.48, 0.84, 0.92, 0.58, 0.34, 0.42,
    0.66, 0.6, 0.46, 0.52, 0.68, 0.94, 0.88, 0.62, 0.3, 0.12,
  ];
  return shape.map((value, hour) => {
    const seed = mulberry32(hashString(`${today?.key ?? ""}-${hour}`))();
    const todayBoost =
      today?.sessions.some((session) => Number(session.start.slice(0, 2)) === hour) ? 0.16 : 0;
    return Math.min(1, value * (0.72 + seed * 0.3) + todayBoost * (total > 0 ? 1 : 0));
  });
}

export function getDay(days: DayRecord[], key: string) {
  return days.find((day) => day.key === key);
}

export function mergeSessions(days: DayRecord[], added: Session[]) {
  if (added.length === 0) return days;
  const byKey = new Map(added.map((session) => [session.dateKey, [] as Session[]]));
  added.forEach((session) => byKey.get(session.dateKey)?.push(session));
  return days.map((day) => {
    const extra = byKey.get(day.key);
    if (!extra?.length) return day;
    const sessions = [...day.sessions, ...extra].sort((a, b) =>
      a.start.localeCompare(b.start),
    );
    return {
      ...day,
      sessions,
      minutes: sessions.reduce((sum, session) => sum + session.minutes, 0),
    };
  });
}

export function totalsForDay(day: DayRecord | undefined) {
  if (!day) {
    return { minutes: 0, netInput: 0, deleteRate: 0, posture: 0, kpm: 0, cpm: 0 };
  }
  const netInput = day.sessions.reduce((sum, session) => sum + session.netInput, 0);
  const weightedDelete = day.sessions.reduce(
    (sum, session) => sum + session.netInput * session.deleteRate,
    0,
  );
  const postureSessions = day.sessions.filter((session) => session.posture > 0);
  const posture = postureSessions.length
    ? postureSessions.reduce((sum, session) => sum + session.posture, 0) /
      postureSessions.length
    : 0;
  return {
    minutes: day.minutes,
    netInput,
    deleteRate: netInput > 0 ? weightedDelete / netInput : 0,
    posture: Math.round(posture),
    kpm: day.sessions.length
      ? Math.round(day.sessions.reduce((sum, s) => sum + s.kpm, 0) / day.sessions.length)
      : 0,
    cpm: day.sessions.length
      ? Math.round(day.sessions.reduce((sum, s) => sum + s.cpm, 0) / day.sessions.length)
      : 0,
  };
}

export function weekTotals(days: DayRecord[]) {
  const current = days.slice(-7).reduce((sum, day) => sum + day.minutes, 0);
  const previous = days.slice(-14, -7).reduce((sum, day) => sum + day.minutes, 0);
  return { current, previous };
}

export function streakDays(days: DayRecord[]) {
  let streak = 0;
  for (let i = days.length - 1; i >= 0; i -= 1) {
    if (days[i].minutes > 0) streak += 1;
    else if (i !== days.length - 1) break;
  }
  return streak;
}

export function createSessionFromRecap(recap: RecapData, scene: SceneId): Session {
  const now = new Date();
  const startedAt = new Date(now.getTime() - recap.minutes * 60_000);
  return {
    id: recap.sessionId || `live-${Date.now()}`,
    dateKey: dateKey(startedAt),
    start: `${pad(startedAt.getHours())}:${pad(startedAt.getMinutes())}`,
    startedAt: startedAt.getTime(),
    minutes: recap.minutes,
    planned: recap.planned,
    scene,
    netInput: recap.netInput,
    deleteRate: recap.deleteRate,
    kpm: recap.kpm,
    cpm: recap.cpm,
    posture: recap.postureScore,
    tag: recap.tag,
    curve: recap.curve,
    timelapseFrames: recap.timelapseFrames,
    timelapseInterval: recap.timelapseInterval ?? 30,
    orbitDistance: recap.orbitDistance ?? 0,
    updatedAt: now.getTime(),
  };
}

export function createLiveRecap(
  elapsedSeconds: number,
  plannedSeconds: number,
  sceneId: SceneId,
  now = new Date(),
  stats?: {
    netInput: number;
    deleteRate: number;
    kpm: number;
    cpm: number;
    curve: number[];
  },
  meta?: {
    sessionId?: string;
    dateLabel?: string;
    timelapseFrames?: number;
    timelapseInterval?: number;
    hasTimelapse?: boolean;
    orbitDistance?: number;
    postureScore?: number;
    postureAlerts?: number;
  },
): RecapData {
  const scene = sceneById(sceneId);
  const minutes = Math.max(1, Math.round(elapsedSeconds / 60));
  const planned = Math.max(1, Math.round(plannedSeconds / 60));
  const seed = hashString(`${Date.now()}-${minutes}-${sceneId}`);
  const rng = mulberry32(seed);
  const points = Math.min(24, Math.max(8, minutes));
  const curve: number[] = [];
  let value = 0.26 + rng() * 0.18;
  for (let i = 0; i < points; i += 1) {
    const ramp = i < 2 ? 0.78 + i * 0.14 : 1;
    value += (rng() - 0.46) * 0.14;
    value = Math.max(0.14, Math.min(0.98, value));
    curve.push(Number((value * ramp).toFixed(3)));
  }
  const avg = curve.reduce((sum, n) => sum + n, 0) / curve.length;
  const variance =
    curve.reduce((sum, n) => sum + (n - avg) ** 2, 0) / curve.length;
  const firstThird =
    curve.slice(0, Math.max(1, Math.floor(points / 3))).reduce((a, b) => a + b, 0) /
    Math.max(1, Math.floor(points / 3));
  const lastThird =
    curve.slice(-Math.max(1, Math.floor(points / 3))).reduce((a, b) => a + b, 0) /
    Math.max(1, Math.floor(points / 3));
  const deleteRate = stats
    ? stats.deleteRate
    : Number((0.055 + rng() * 0.12 + variance * 0.18).toFixed(3));
  const postureScore =
    meta?.postureScore !== undefined
      ? meta.postureScore
      : stats
        ? 0
        : Math.round(82 + rng() * 16);
  const kpm = stats
    ? Math.round(stats.kpm)
    : Math.round(scene.baseKpm * (0.86 + rng() * 0.24));
  const cpm = stats
    ? Math.round(stats.cpm)
    : Math.round(scene.baseCpm * (0.8 + rng() * 0.4));
  const netInput = stats
    ? stats.netInput
    : Math.round(
        minutes * (sceneId === "writing" ? 49 : sceneId === "reading" ? 7 : 3) *
          (0.82 + rng() * 0.32),
      );
  const realCurve = stats
    ? stats.curve?.length
      ? stats.curve
      : [0]
    : curve;

  const analysisCurve = stats ? realCurve : curve;
  const analysisPoints = analysisCurve.length;
  const analysisAvg =
    analysisCurve.reduce((sum, n) => sum + n, 0) / Math.max(1, analysisPoints);
  const analysisVariance =
    analysisCurve.reduce((sum, n) => sum + (n - analysisAvg) ** 2, 0) /
    Math.max(1, analysisPoints);
  const analysisThirdCount = Math.max(1, Math.floor(analysisPoints / 3));
  const analysisFirstThird =
    analysisCurve
      .slice(0, analysisThirdCount)
      .reduce((a, b) => a + b, 0) / analysisThirdCount;
  const analysisLastThird =
    analysisCurve
      .slice(-analysisThirdCount)
      .reduce((a, b) => a + b, 0) / analysisThirdCount;

  let markerIndex = 0;
  let largestDrop = 0;
  for (let i = 2; i < analysisPoints; i += 1) {
    const drop = analysisCurve[i - 1] - analysisCurve[i];
    if (drop > largestDrop) {
      largestDrop = drop;
      markerIndex = i;
    }
  }

  const tag =
    stats && minutes < 10
      ? "样本不足"
      : deleteRate > 0.16
        ? "高频改稿攻坚型"
        : analysisLastThird > analysisFirstThird * 1.16
          ? "渐入佳境型"
          : analysisVariance > 0.035
            ? "轻度分心波动型"
            : "稳定输出型";

  const tagNote =
    tag === "样本不足"
      ? "时长太短，先把第一段完整跑完"
      : tag === "高频改稿攻坚型"
        ? "删改密集，正处于结构重组阶段"
        : tag === "渐入佳境型"
          ? "后半程输出抬升，注意力逐渐收束"
          : tag === "轻度分心波动型"
            ? "节奏有起伏，但很快回到轨道"
            : "输出平稳，注意力耐力良好";

  const markerMinute = Math.min(minutes, markerIndex + 1);
  const firstHalf = Math.round(analysisFirstThird * 100);
  const lastHalf = Math.round(analysisLastThird * 100);
  const diagnosis =
    minutes < 10
      ? `本轮只有 ${minutes} 分钟，样本还不足以判断节奏。先完成一个完整的 25 分钟番茄钟，再来看趋势。`
      : tag === "高频改稿攻坚型"
        ? `删除修正率达到 ${(deleteRate * 100).toFixed(1)}%，第 ${markerMinute} 分钟附近有一次明显回改。你在边写边重构，产出感会被低估；下一轮先把结构冻结，再允许自己润色。`
        : tag === "渐入佳境型"
          ? `前段启动略慢，第 ${markerMinute} 分钟后输出稳步抬升，后三分之一比开局高 ${Math.max(0, lastHalf - firstHalf)}%。注意力是逐渐收束的，下次把最难的段落放到 15 分钟之后。`
          : tag === "轻度分心波动型"
            ? `曲线有 ${Math.max(2, Math.round(analysisVariance * 260))} 次明显起伏，第 ${markerMinute} 分钟出现一次回落，随后回到轨道。整体不算失控，但可以试着把手机移出视线。`
            : `输出曲线整体平稳，波动很小。第 ${markerMinute} 分钟有一次短暂停顿，更像是在思考而不是分心。保持这个节奏，下一轮可以适当加长 10 分钟。`;

  const postureNote = stats
    ? postureScore > 0
      ? postureScore >= 92
        ? `本轮坐姿达标率 ${postureScore}%，视距与双肩平衡维持得很好。`
        : `本轮坐姿达标率 ${postureScore}%（提醒 ${
            meta?.postureAlerts ?? Math.max(1, Math.round((100 - postureScore) / 6))
          } 次），休息时段可做一组肩颈微瑜伽。`
      : "本轮未开启或未完成坐姿定标；可在专注面板或设置中校准后启用。"
    : postureScore >= 93
      ? `坐姿达标率 ${postureScore}%，本轮没有触发提醒。屏幕高度和视线保持得不错。`
      : `本轮触发 ${Math.max(1, Math.round((100 - postureScore) / 5))} 次低头提醒，多集中在中后段。休息时做一组颈椎后仰拉伸，再把屏幕抬高约 3 厘米。`;

  const suggestion =
    sceneId === "writing"
      ? "下一轮建议 45 分钟深度心流：先写下 3 个小标题，再关闭消息通知。"
      : sceneId === "reading"
        ? "下一轮建议 30 分钟阅读 + 5 分钟摘录，用主动复述替代被动划线。"
        : "下一轮建议 40 分钟纸笔推演，每 20 分钟起身活动 2 分钟。";

  const resolvedFrames =
    meta?.timelapseFrames !== undefined
      ? meta.timelapseFrames
      : stats
        ? 0
        : Math.max(1, Math.round((minutes * 60) / 30));

  return {
    id: meta?.sessionId ? `recap-${meta.sessionId}` : `recap-${Date.now()}`,
    sessionId: meta?.sessionId,
    dateLabel: meta?.dateLabel ?? `今天 ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    minutes,
    planned,
    scene: sceneId,
    tag,
    tagNote,
    netInput,
    deleteRate,
    postureScore,
    kpm,
    cpm,
    curve: realCurve,
    markerIndex: stats
      ? Math.min(realCurve.length - 1, Math.max(0, markerIndex))
      : markerIndex,
    markerLabel: `第 ${markerMinute} 分钟 · 节奏短暂回落`,
    diagnosis,
    postureNote,
    suggestion,
    timelapseFrames: resolvedFrames,
    timelapseSeconds:
      resolvedFrames > 0 ? Math.max(1, Number((resolvedFrames / 24).toFixed(1))) : 0,
    timelapseInterval: meta?.timelapseInterval ?? 30,
    hasTimelapse: meta?.hasTimelapse ?? resolvedFrames > 0,
    orbitDistance:
      meta?.orbitDistance ?? Number((Math.max(1, minutes) * 1.4).toFixed(1)),
  };
}

export function formatMinuteOfDay(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
  if (clamped === 1440) return "24:00";
  const hh = Math.floor(clamped / 60) % 24;
  const mm = clamped % 60;
  return `${pad(hh)}:${pad(mm)}`;
}

export function synthesizeSessionCurve(session: Pick<Session, "id" | "minutes" | "kpm" | "curve">): number[] {
  if (session.curve && session.curve.length >= 2) {
    return session.curve;
  }
  const points = Math.min(24, Math.max(8, session.minutes || 12));
  if ((session.kpm ?? 0) <= 0) {
    return Array.from({ length: points }, () => 0);
  }
  const rng = mulberry32(hashString(`${session.id}-${session.minutes}-${session.kpm}`));
  const curve: number[] = [];
  let val = 0.56 + rng() * 0.18;
  for (let i = 0; i < points; i += 1) {
    const edge = i === 0 ? 0.76 : i === points - 1 ? 0.9 : 1;
    val = Math.max(0.24, Math.min(0.98, val + (rng() - 0.48) * 0.16));
    curve.push(Number((val * edge).toFixed(3)));
  }
  return curve;
}

export function buildRecapFromSession(session: Session): RecapData {
  const curve = synthesizeSessionCurve(session);
  const frames = session.timelapseFrames ?? 0;
  const hasTimelapse = Boolean(session.timelapsePath || frames > 0);
  const built = createLiveRecap(
    Math.max(60, session.minutes * 60),
    Math.max(60, (session.planned || session.minutes) * 60),
    session.scene,
    new Date(),
    {
      netInput: session.netInput,
      deleteRate: session.deleteRate,
      kpm: session.kpm,
      cpm: session.cpm,
      curve,
    },
    {
      sessionId: session.id,
      dateLabel: `${session.dateKey} ${session.start}`,
      timelapseFrames: frames,
      timelapseInterval: session.timelapseInterval ?? 30,
      hasTimelapse,
      orbitDistance: session.orbitDistance ?? 0,
      postureScore: session.posture ?? 0,
    },
  );
  return {
    ...built,
    tag: session.tag || built.tag,
    postureScore: session.posture || built.postureScore,
  };
}

export interface RhythmBin {
  index: number;
  startMin: number;
  endMin: number;
  label: string;
  kpm: number;
  active: boolean;
  sessionId?: string;
  scene?: SceneId;
}

export interface RhythmSegment {
  id: string;
  startClock: string;
  endClock: string;
  startMin: number;
  endMin: number;
  leftPct: number;
  widthPct: number;
  minutes: number;
  kpm: number;
  cpm: number;
  netInput: number;
  scene: SceneId;
  hasTimelapse: boolean;
  isLive?: boolean;
}

export interface DayRhythmTimeline {
  axisStartMin: number;
  axisEndMin: number;
  axisLabels: string[];
  bins: RhythmBin[];
  segments: RhythmSegment[];
  maxKpm: number;
  avgKpm: number;
  peakBin: RhythmBin | null;
  nowPct: number | null;
}

function parseClockMinutes(clock: string): number {
  const [hRaw, mRaw] = (clock || "09:00").split(":");
  const h = Number(hRaw);
  const m = Number(mRaw);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 540;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

export function buildDayRhythmTimeline(
  sessions: Session[],
  options?: {
    liveState?: DesktopState | null;
    isToday?: boolean;
    now?: Date;
  },
): DayRhythmTimeline {
  const now = options?.now ?? new Date();
  const isToday = Boolean(options?.isToday);
  const live = isToday && options?.liveState?.mode === "focusing" ? options.liveState : null;

  const workingSessions: Array<Session & { isLive?: boolean }> = [...sessions];
  if (live) {
    const liveMinutes = Math.max(1, Math.ceil(live.elapsedSec / 60));
    const startedMs = live.startedAtMs ?? now.getTime() - live.elapsedSec * 1000;
    const startedDate = new Date(startedMs);
    workingSessions.push({
      id: "__live__",
      dateKey: dateKey(now),
      start: `${pad(startedDate.getHours())}:${pad(startedDate.getMinutes())}`,
      minutes: liveMinutes,
      planned: live.durationMin || liveMinutes,
      scene: live.scene,
      netInput: live.netInput,
      deleteRate: live.deleteRate,
      kpm: live.kpm,
      cpm: live.cpm,
      posture: 0,
      tag: "专注进行中",
      curve: live.curve && live.curve.length ? live.curve : [live.kpm > 0 ? 0.65 : 0],
      isLive: true,
    });
  }

  const earliestStart = workingSessions.reduce((minVal, item) => {
    return Math.min(minVal, parseClockMinutes(item.start));
  }, 360);
  const axisStartMin = earliestStart < 360 ? 0 : 360;
  const axisEndMin = 1440;
  const spanMin = axisEndMin - axisStartMin;
  const binCount = 72;
  const binWidth = spanMin / binCount;

  const bins: RhythmBin[] = Array.from({ length: binCount }, (_, index) => {
    const startMin = axisStartMin + index * binWidth;
    const endMin = startMin + binWidth;
    return {
      index,
      startMin,
      endMin,
      label: `${formatMinuteOfDay(startMin)}–${formatMinuteOfDay(endMin)}`,
      kpm: 0,
      active: false,
    };
  });

  const binWeight = new Array<number>(binCount).fill(0);
  const binSum = new Array<number>(binCount).fill(0);

  const segments: RhythmSegment[] = workingSessions.map((session) => {
    const sStart = parseClockMinutes(session.start);
    const dur = Math.max(1, session.minutes);
    const sEnd = Math.min(1440, sStart + dur);
    const curve = synthesizeSessionCurve(session);
    const curveMean =
      curve.reduce((acc, v) => acc + v, 0) / Math.max(1, curve.length);

    const sampleSteps = Math.max(4, Math.min(96, dur * 2));
    for (let step = 0; step < sampleSteps; step += 1) {
      const frac = (step + 0.5) / sampleSteps;
      const minutePos = sStart + frac * (sEnd - sStart);
      if (minutePos < axisStartMin || minutePos >= axisEndMin) continue;
      const binIdx = Math.min(
        binCount - 1,
        Math.max(0, Math.floor((minutePos - axisStartMin) / binWidth)),
      );
      const cPos = frac * (curve.length - 1);
      const lo = Math.floor(cPos);
      const hi = Math.min(curve.length - 1, lo + 1);
      const t = cPos - lo;
      const normVal = curve[lo] * (1 - t) + curve[hi] * t;
      const estKpm =
        curveMean > 0.001
          ? Math.max(0, (normVal / curveMean) * session.kpm)
          : session.kpm;
      binSum[binIdx] += estKpm;
      binWeight[binIdx] += 1;
      bins[binIdx].active = true;
      bins[binIdx].sessionId = session.id;
      bins[binIdx].scene = session.scene;
    }

    const clampedStart = Math.max(axisStartMin, sStart);
    const clampedEnd = Math.max(clampedStart + 2, sEnd);
    const leftPct = Math.max(0, Math.min(100, ((clampedStart - axisStartMin) / spanMin) * 100));
    const widthPct = Math.max(
      1.3,
      Math.min(100 - leftPct, ((clampedEnd - clampedStart) / spanMin) * 100),
    );

    return {
      id: session.id,
      startClock: session.start,
      endClock: formatMinuteOfDay(sEnd),
      startMin: sStart,
      endMin: sEnd,
      leftPct,
      widthPct,
      minutes: session.minutes,
      kpm: session.kpm,
      cpm: session.cpm,
      netInput: session.netInput,
      scene: session.scene,
      hasTimelapse: Boolean(session.timelapsePath || (session.timelapseFrames ?? 0) > 0),
      isLive: session.isLive,
    };
  });

  let peakBin: RhythmBin | null = null;
  let activeKpmSum = 0;
  let activeBinCount = 0;

  for (let i = 0; i < binCount; i += 1) {
    if (binWeight[i] > 0) {
      const kpm = Math.round(binSum[i] / binWeight[i]);
      bins[i].kpm = kpm;
      activeKpmSum += kpm;
      activeBinCount += 1;
      if (!peakBin || kpm > peakBin.kpm) {
        peakBin = bins[i];
      }
    }
  }

  const maxKpm = Math.max(40, peakBin?.kpm ?? 0);
  const avgKpm = activeBinCount > 0 ? Math.round(activeKpmSum / activeBinCount) : 0;

  let nowPct: number | null = null;
  if (isToday) {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    nowPct = Math.max(0, Math.min(100, ((nowMin - axisStartMin) / spanMin) * 100));
  }

  const axisLabels =
    axisStartMin === 0
      ? ["00:00", "06:00", "12:00", "18:00", "24:00"]
      : ["06:00", "10:30", "15:00", "19:30", "24:00"];

  return {
    axisStartMin,
    axisEndMin,
    axisLabels,
    bins,
    segments,
    maxKpm,
    avgKpm,
    peakBin: peakBin && peakBin.kpm > 0 ? peakBin : null,
    nowPct,
  };
}

export function createSampleRecap(now = new Date()): RecapData {
  const curve = [
    0.22, 0.34, 0.46, 0.54, 0.6, 0.65, 0.69, 0.67, 0.72, 0.76, 0.71, 0.63, 0.4,
    0.56, 0.68, 0.73, 0.77, 0.38, 0.64, 0.72, 0.79, 0.84, 0.88, 0.9, 0.92,
  ];
  return {
    id: "sample-recap",
    dateLabel: `今天 ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    minutes: 25,
    planned: 25,
    scene: "writing",
    tag: "渐入佳境型",
    tagNote: "后半程输出抬升，注意力逐渐收束",
    netInput: 1284,
    deleteRate: 0.082,
    postureScore: 94,
    kpm: 168,
    cpm: 22,
    curve,
    markerIndex: 17,
    markerLabel: "第 18 分钟 · 短暂停顿后回到轨道",
    diagnosis:
      "前 20 分钟输出稳定，第 18 分钟出现一次约 40 秒的停顿，删除率短暂升到 19%。这不是分心，更像是在重新组织段落结构。下一轮可以先写提纲，减少中途返工。",
    postureNote:
      "本轮触发 2 次低头提醒，集中在后半段。休息时做一组颈椎后仰拉伸，再把屏幕抬高约 3 厘米。",
    suggestion:
      "下一轮建议 45 分钟深度心流，关闭消息通知；若继续写第三章，先定一个 300 字的小目标。",
    timelapseFrames: 50,
    timelapseSeconds: 2.1,
    isSample: true,
  };
}
