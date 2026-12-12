import type { TimerDisplayMode } from "../types";

export const TIMER_MODE_ORDER: TimerDisplayMode[] = [
  "classic",
  "fuzzy",
  "liquid",
];

export const TIMER_MODE_LABELS: Record<TimerDisplayMode, string> = {
  classic: "精确读秒",
  fuzzy: "柔和模糊",
  liquid: "微光液面",
};

export function cycleTimerDisplayMode(
  current?: TimerDisplayMode,
): TimerDisplayMode {
  const index = TIMER_MODE_ORDER.indexOf(current ?? "classic");
  return TIMER_MODE_ORDER[(index + 1) % TIMER_MODE_ORDER.length];
}

export function normalizeTimerDisplayMode(value: unknown): TimerDisplayMode {
  if (value === "fuzzy" || value === "liquid" || value === "classic") {
    return value;
  }
  return "classic";
}

export function formatEstimatedEndTime(
  remainingSec: number,
  options?: { paused?: boolean; countUp?: boolean; prefix?: string },
): string | null {
  if (options?.countUp || options?.paused || remainingSec <= 0) {
    return null;
  }
  const end = new Date(Date.now() + remainingSec * 1000);
  const hh = String(end.getHours()).padStart(2, "0");
  const mm = String(end.getMinutes()).padStart(2, "0");
  return `${options?.prefix ?? "预计"} ${hh}:${mm}`;
}

export function formatFuzzyClock(
  remainingSec: number,
  elapsedSec: number,
  plannedSec: number,
  countUp: boolean,
): string {
  if (countUp) {
    const mins = Math.floor(elapsedSec / 60);
    if (mins < 1) return "刚起步";
    if (mins < 5) return `约 ${mins}m`;
    return `已沉浸 ${Math.round(mins / 5) * 5 || mins}m`;
  }
  const safeRem = Math.max(0, remainingSec);
  if (safeRem <= 60) return "即将收尾";
  const minsLeft = Math.ceil(safeRem / 60);
  if (minsLeft <= 3) return "收尾阶段";
  const ratio = plannedSec > 0 ? elapsedSec / plannedSec : 0;
  if (ratio >= 0.45 && ratio <= 0.55 && minsLeft >= 6) {
    return `过半 · ~${minsLeft}m`;
  }
  return `约 ${minsLeft} 分`;
}

export function countUpMilestones(elapsedSec: number): number {
  let hits = 0;
  if (elapsedSec >= 25 * 60) hits += 1;
  if (elapsedSec >= 50 * 60) hits += 1;
  if (elapsedSec >= 90 * 60) hits += 1;
  return hits;
}

export type TimerFlowState = "idle" | "paused" | "steady" | "flow" | "ending";

export function resolveTimerFlowState(params: {
  active: boolean;
  paused?: boolean;
  countUp?: boolean;
  remainingSec?: number;
  kpm?: number;
}): TimerFlowState {
  if (!params.active) return "idle";
  if (params.paused) return "paused";
  if (!params.countUp && (params.remainingSec ?? 999) <= 60) {
    return "ending";
  }
  if ((params.kpm ?? 0) >= 85) {
    return "flow";
  }
  return "steady";
}
