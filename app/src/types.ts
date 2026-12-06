export type SceneId = "writing" | "reading" | "paper";
export type AccentId = "auto" | "glacier" | "midnight" | "gold";
export type ViewState = "dashboard" | "focus" | "recap" | "rest";

export interface Scene {
  id: SceneId;
  name: string;
  en: string;
  hint: string;
  baseKpm: number;
  baseCpm: number;
}

export interface Session {
  id: string;
  dateKey: string;
  start: string;
  minutes: number;
  planned: number;
  scene: SceneId;
  netInput: number;
  deleteRate: number;
  kpm: number;
  cpm: number;
  posture: number;
  tag: string;
}

export interface DayRecord {
  key: string;
  date: Date;
  minutes: number;
  sessions: Session[];
}

export interface Settings {
  glassAlpha: number;
  radius: number;
  blur: number;
  accent: AccentId;
  autoAdapt: boolean;
  autoSnap: boolean;
  lowPower: boolean;
  compactFocus: boolean;
  timelapse: boolean;
  posture: boolean;
}

export interface FocusConfig {
  durationMin: number;
  breakMin: number;
  scene: SceneId;
  timelapse: boolean;
  posture: boolean;
  countUp: boolean;
}

export interface RecapData {
  id: string;
  dateLabel: string;
  minutes: number;
  planned: number;
  scene: SceneId;
  tag: string;
  tagNote: string;
  netInput: number;
  deleteRate: number;
  postureScore: number;
  kpm: number;
  cpm: number;
  curve: number[];
  markerIndex: number;
  markerLabel: string;
  diagnosis: string;
  postureNote: string;
  suggestion: string;
  timelapseFrames: number;
  timelapseSeconds: number;
  isSample?: boolean;
}

export interface FocusStats {
  netInput: number;
  deleteRate: number;
  kpm: number;
  cpm: number;
  curve: number[];
  keyCount: number;
  clickCount: number;
  deleteCount: number;
}

export type OnFinish = (payload: {
  elapsedSeconds: number;
  plannedSeconds: number;
  scene: SceneId;
  timelapse: boolean;
  posture: boolean;
  stats?: FocusStats;
}) => void;
