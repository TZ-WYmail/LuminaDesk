import type { SceneId } from "../types";

export type BreakVisualKind =
  | "eye-brow"
  | "eye-bridge"
  | "eye-cheek"
  | "eye-track"
  | "far-gaze"
  | "neck-left"
  | "neck-right"
  | "cat-cow"
  | "chest-open"
  | "wrist-stretch"
  | "breath"
  | "hydrate"
  | "heel-raise"
  | "breeze";

export interface BreakStep {
  id: string;
  title: string;
  cue: string;
  detail: string;
  baseWeight: number;
  visual: BreakVisualKind;
}

export interface BreakRoutine {
  id: string;
  title: string;
  shortTitle: string;
  enTag: string;
  subtitle: string;
  kind: "guided" | "breathing" | "checklist" | "quiet";
  accentHex: string;
  steps: BreakStep[];
}

export interface ScaledBreakStep extends BreakStep {
  durationSec: number;
  startSec: number;
  endSec: number;
}

export interface BreathCue {
  phase: "inhale" | "hold" | "exhale";
  label: string;
  cycleSec: number;
  phaseSec: number;
  phaseTotalSec: number;
}

export const BREAK_ROUTINES: BreakRoutine[] = [
  {
    id: "eye_care",
    title: "新眼保健操 + 远眺护眼",
    shortTitle: "眼保健操",
    enTag: "EYE RECOVERY",
    subtitle: "跟着柔和节拍放松眼周睫状肌，缓解长期盯屏酸胀。",
    kind: "guided",
    accentHex: "#9fe3c0",
    steps: [
      {
        id: "zanzhu",
        title: "按揉攒竹穴",
        cue: "双手拇指轻抵眉头凹陷处，小幅打圈 4 拍",
        detail: "闭目放松额头，力度以轻微酸胀为宜，不要按压眼球。",
        baseWeight: 20,
        visual: "eye-brow",
      },
      {
        id: "jingming",
        title: "挤按睛明穴",
        cue: "拇指与食指轻捏鼻梁内眼角上方，一松一紧",
        detail: "配合深呼吸，感受内眼角周围温和舒展。",
        baseWeight: 20,
        visual: "eye-bridge",
      },
      {
        id: "sibai",
        title: "按揉四白与太阳穴",
        cue: "食指轻揉眼眶下方凹陷，再向太阳穴轻轻刮抹",
        detail: "释放眼眶与颞侧紧绷，保持下颌自然微松。",
        baseWeight: 20,
        visual: "eye-cheek",
      },
      {
        id: "track",
        title: "眼球慢速追踪",
        cue: "头部保持不动，视线追随光点做左右与 ∞ 字移动",
        detail: "缓慢平滑地转动视线，给长期聚焦固定焦距的眼肌减压。",
        baseWeight: 20,
        visual: "eye-track",
      },
      {
        id: "fargaze",
        title: "20-20-20 远眺收尾",
        cue: "离开屏幕看向 6 米外窗景轮廓，自然眨眼 10 次",
        detail: "让晶状体完全松弛，不思考下一段文字或代码。",
        baseWeight: 20,
        visual: "far-gaze",
      },
    ],
  },
  {
    id: "neck_yoga",
    title: "肩颈胸椎桌面微瑜伽",
    shortTitle: "肩颈瑜伽",
    enTag: "DESK YOGA",
    subtitle: "针对伏案含胸与手腕敲击疲劳，不离工位即可舒展上半身。",
    kind: "guided",
    accentHex: "#9fe8f2",
    steps: [
      {
        id: "neck-l",
        title: "左侧斜方肌拉伸",
        cue: "右肩下沉，左手轻扶头右侧，温和向左侧倾耳",
        detail: "保持呼吸平缓，不要硬拉，感受右颈侧缓慢拉长。",
        baseWeight: 20,
        visual: "neck-left",
      },
      {
        id: "neck-r",
        title: "右侧斜方肌拉伸",
        cue: "换另一侧，左肩下沉，向右温和偏头停顿",
        detail: "平衡双侧斜方肌张力，卸下长期前伸低头负担。",
        baseWeight: 20,
        visual: "neck-right",
      },
      {
        id: "cat-cow",
        title: "坐姿猫牛式开背",
        cue: "吸气时胸口向前推、肩胛后收；呼气时含胸拱背低头",
        detail: "随着 5 秒一吸一呼，温柔活动僵硬的胸椎与腰背段。",
        baseWeight: 25,
        visual: "cat-cow",
      },
      {
        id: "chest-open",
        title: "背后扣手扩胸",
        cue: "双手在椅背或身后轻扣，双肩向后向下沉开胸廓",
        detail: "对抗整天看屏幕形成的圆肩驼背，打开深呼吸空间。",
        baseWeight: 18,
        visual: "chest-open",
      },
      {
        id: "wrist",
        title: "前臂与手腕减压",
        cue: "单臂向前伸直掌心向外，另一手轻扳指尖向内拉伸",
        detail: "左右手各保持 15 秒，舒缓高频打字后的腕管压力。",
        baseWeight: 17,
        visual: "wrist-stretch",
      },
    ],
  },
  {
    id: "breath_478",
    title: "4-7-8 / 节律呼吸降噪",
    shortTitle: "节律呼吸",
    enTag: "BREATH RESET",
    subtitle: "用缓慢可控的呼气激活副交感神经，清空高强度心流的余热。",
    kind: "breathing",
    accentHex: "#a6b8ff",
    steps: [
      {
        id: "settle",
        title: "松开双肩与下颌",
        cue: "舌尖轻抵上颚，双肩垂落，把目光从字句上移开",
        detail: "先花几秒觉察眉心、牙关和肩胛骨是否正在暗自用力。",
        baseWeight: 20,
        visual: "breath",
      },
      {
        id: "cycle-core",
        title: "跟随光环慢呼吸",
        cue: "吸气 4 秒 · 轻屏 4 秒 · 缓慢吐气 6 秒",
        detail: "跟着画面中央光环胀缩节律呼吸，把杂念顺着呼气放走。",
        baseWeight: 60,
        visual: "breath",
      },
      {
        id: "far-anchor",
        title: "睁眼远眺回神",
        cue: "自然眨眼，看向远处静态物体稳定呼吸节奏",
        detail: "准备平稳回到当前专注状态，不急于立刻猛冲。",
        baseWeight: 20,
        visual: "far-gaze",
      },
    ],
  },
  {
    id: "micro_move",
    title: "起身补水与微活动站",
    shortTitle: "起身微动",
    enTag: "MICRO MOVE",
    subtitle: "离开座椅两三步，恢复下肢循环与水分补给。",
    kind: "checklist",
    accentHex: "#f3ce93",
    steps: [
      {
        id: "stand",
        title: "站起来离开座椅",
        cue: "走到窗边或房门另一端，彻底离开桌面焦距范围",
        detail: "站立 1 分钟即可明显改善久坐导致的腰椎盘压力。",
        baseWeight: 25,
        visual: "far-gaze",
      },
      {
        id: "water",
        title: "喝半杯温水",
        cue: "小口慢饮 150ml 温水，给声带和眼睛补充水分",
        detail: "别只靠咖啡续命，补水能直接降低午后头痛与疲倦感。",
        baseWeight: 25,
        visual: "hydrate",
      },
      {
        id: "heel",
        title: "站立提踵 15 次",
        cue: "扶着桌边踮起脚尖停 1 秒再缓慢落下，重复 15 次",
        detail: "激活小腿「第二心脏」静脉泵，缓解久坐腿脚发沉。",
        baseWeight: 25,
        visual: "heel-raise",
      },
      {
        id: "breeze",
        title: "开窗换气深呼吸",
        cue: "感受自然风吹过面颊，做 3 次深长腹式呼吸",
        detail: "新鲜空气有助于恢复前额叶专注耐力。",
        baseWeight: 25,
        visual: "breeze",
      },
    ],
  },
];

export const QUIET_ROUTINE: BreakRoutine = {
  id: "quiet",
  title: "把视线放到 6 米外",
  shortTitle: "静默远眺",
  enTag: "QUIET GAZE",
  subtitle: "纯静默放松模式。离开屏幕远眺或闭目休息，无需任何互动。",
  kind: "quiet",
  accentHex: "#9fe3c0",
  steps: [
    {
      id: "quiet-gaze",
      title: "远眺 · 起身 · 补水",
      cue: "看向窗外最远轮廓，松开肩颈，休息结束前不必想下一段任务",
      detail: "若随时想恢复交互伴学，可点顶部「随机引导」按钮。",
      baseWeight: 100,
      visual: "far-gaze",
    },
  ],
};

export function getRoutineById(id?: string | null): BreakRoutine {
  if (id === "quiet") return QUIET_ROUTINE;
  return BREAK_ROUTINES.find((item) => item.id === id) ?? BREAK_ROUTINES[0];
}

export function scaleRoutineSteps(
  routine: BreakRoutine,
  totalSec: number,
): ScaledBreakStep[] {
  const safeTotal = Math.max(10, Math.round(totalSec));
  // For very short breaks (< 90s) on multi-step routines, condense cleanly to max 2-3 steps
  const rawSteps =
    routine.steps.length > 3 && safeTotal < 90
      ? [routine.steps[0], routine.steps[routine.steps.length - 1]]
      : routine.steps;

  const weightSum = rawSteps.reduce((acc, s) => acc + s.baseWeight, 0) || 1;
  let cursor = 0;
  return rawSteps.map((step, index) => {
    const isLast = index === rawSteps.length - 1;
    const dur = isLast
      ? Math.max(1, safeTotal - cursor)
      : Math.max(8, Math.round((step.baseWeight / weightSum) * safeTotal));
    const clampedDur = Math.min(dur, Math.max(1, safeTotal - cursor));
    const startSec = cursor;
    const endSec = isLast ? safeTotal : cursor + clampedDur;
    cursor = endSec;
    return {
      ...step,
      durationSec: Math.max(1, endSec - startSec),
      startSec,
      endSec,
    };
  });
}

export function getActiveBreakProgress(
  routine: BreakRoutine,
  totalSec: number,
  elapsedSec: number,
): {
  steps: ScaledBreakStep[];
  stepIndex: number;
  step: ScaledBreakStep;
  stepRemainingSec: number;
  stepProgress: number;
  breathCue: BreathCue | null;
} {
  const steps = scaleRoutineSteps(routine, totalSec);
  const clampedElapsed = Math.max(0, Math.min(totalSec, elapsedSec));
  let stepIndex = steps.findIndex(
    (s) => clampedElapsed >= s.startSec && clampedElapsed < s.endSec,
  );
  if (stepIndex === -1) stepIndex = Math.max(0, steps.length - 1);
  const step = steps[stepIndex];
  const insideElapsed = Math.max(0, clampedElapsed - step.startSec);
  const stepRemainingSec = Math.max(0, step.endSec - clampedElapsed);
  const stepProgress =
    step.durationSec > 0 ? Math.min(1, insideElapsed / step.durationSec) : 1;

  let breathCue: BreathCue | null = null;
  if (step.visual === "breath") {
    const cycleTotal = 14; // 4s inhale + 4s hold + 6s exhale
    const cyclePos = clampedElapsed % cycleTotal;
    if (cyclePos < 4) {
      breathCue = {
        phase: "inhale",
        label: "慢慢吸气",
        cycleSec: cyclePos,
        phaseSec: Math.ceil(4 - cyclePos),
        phaseTotalSec: 4,
      };
    } else if (cyclePos < 8) {
      breathCue = {
        phase: "hold",
        label: "温和屏息",
        cycleSec: cyclePos,
        phaseSec: Math.ceil(8 - cyclePos),
        phaseTotalSec: 4,
      };
    } else {
      breathCue = {
        phase: "exhale",
        label: "缓慢呼气",
        cycleSec: cyclePos,
        phaseSec: Math.ceil(14 - cyclePos),
        phaseTotalSec: 6,
      };
    }
  }

  return {
    steps,
    stepIndex,
    step,
    stepRemainingSec,
    stepProgress,
    breathCue,
  };
}

const RECENT_REST_KEY = "luminadesk.recentRestRoutines";

export function pickRandomLocalRoutineId(
  scene?: SceneId,
  excludeId?: string,
): string {
  let recent: string[] = [];
  try {
    recent = JSON.parse(
      window.localStorage.getItem(RECENT_REST_KEY) || "[]",
    ) as string[];
  } catch {
    recent = [];
  }
  const pool = BREAK_ROUTINES.filter(
    (item) => item.id !== excludeId && !recent.slice(0, 1).includes(item.id),
  );
  const candidates = pool.length
    ? pool
    : BREAK_ROUTINES.filter((item) => item.id !== excludeId);
  const weighted: string[] = [];
  for (const item of candidates) {
    let w = 2;
    if (scene === "writing" && (item.id === "eye_care" || item.id === "neck_yoga")) {
      w = 4;
    } else if (scene === "reading" && (item.id === "neck_yoga" || item.id === "micro_move")) {
      w = 3;
    }
    for (let i = 0; i < w; i += 1) weighted.push(item.id);
  }
  const chosen =
    weighted[Math.floor(Math.random() * weighted.length)] ?? BREAK_ROUTINES[0].id;
  try {
    window.localStorage.setItem(
      RECENT_REST_KEY,
      JSON.stringify([chosen, ...recent].slice(0, 3)),
    );
  } catch {
    // ignore storage quota
  }
  return chosen;
}

let sharedAudioCtx: AudioContext | null = null;

export function playSoftStepChime(enabled: boolean) {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    const now = sharedAudioCtx.currentTime;
    const master = sharedAudioCtx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.055, now + 0.02);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    master.connect(sharedAudioCtx.destination);

    const oscMain = sharedAudioCtx.createOscillator();
    oscMain.type = "sine";
    oscMain.frequency.setValueAtTime(528, now);
    oscMain.connect(master);

    const oscHarm = sharedAudioCtx.createOscillator();
    oscHarm.type = "sine";
    oscHarm.frequency.setValueAtTime(792, now);
    const harmGain = sharedAudioCtx.createGain();
    harmGain.gain.setValueAtTime(0.3, now);
    oscHarm.connect(harmGain);
    harmGain.connect(master);

    oscMain.start(now);
    oscHarm.start(now);
    oscMain.stop(now + 0.6);
    oscHarm.stop(now + 0.6);
  } catch {
    // ignore autoplay restriction errors gracefully
  }
}
