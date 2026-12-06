export {};

declare global {
  interface Window {
    luminaDesktop?: {
      isDesktop: boolean;
      platform: string;
      supportsAutoClickThrough?: boolean;
      supportsDesktopWidget?: boolean;
      minimize: () => void;
      close: () => void;
      quitApp?: () => void;
      togglePin: () => Promise<boolean>;
      toggleMaximize: () => Promise<boolean>;
      dragStart: (x: number, y: number) => void;
      dragMove: (x: number, y: number) => void;
      dragEnd: () => void;
      enterCompact: () => void;
      exitCompact: () => void;
      setCompactExpanded: (expanded: boolean) => void;
      setClickThrough: (active: boolean) => void;
      onGhostToggle: (callback: () => void) => void;
      offGhostToggle: () => void;
      copyText: (text: string) => Promise<boolean>;
      getAppInfo: () => Promise<{ mode: "production" | "review"; version: string; platform: string }>;
      startTelemetry: (meta: {
        scene: string;
        plannedSec: number;
        timelapse: boolean;
        posture: boolean;
      }) => Promise<{ ok: boolean; snapshot: TelemetrySnapshot }>;
      pauseTelemetry: () => Promise<TelemetrySnapshot>;
      resumeTelemetry: () => Promise<TelemetrySnapshot>;
      snapshotTelemetry: () => Promise<TelemetrySnapshot>;
      stopTelemetry: () => Promise<TelemetrySummary>;
      onTelemetryTick: (callback: (payload: TelemetrySnapshot) => void) => void;
      offTelemetryTick: () => void;
      openMain?: (view?: string) => void;
      hideMain?: () => void;
      resetWidgetLayout?: () => void;
      getDesktopState?: () => Promise<DesktopState>;
      setFocusConfig?: (config: DesktopFocusConfig) => Promise<DesktopState>;
      startFocus?: (
        config?: DesktopFocusConfig,
        hideMainWindow?: boolean,
      ) => Promise<DesktopState>;
      togglePause?: () => Promise<DesktopState>;
      finishFocus?: () => Promise<FinishedSessionPayload | null>;
      cancelFocus?: () => Promise<DesktopState>;
      startRest?: (minutes?: number) => Promise<DesktopState>;
      finishRest?: () => Promise<DesktopState>;
      snoozeDrift?: (minutes: number) => Promise<DesktopState>;
      setTimerExpanded?: (expanded: boolean) => void;
      setGhost?: (active?: boolean) => Promise<boolean>;
      clearLatestFinished?: () => void;
      notifySettingsChanged?: (settings: unknown) => void;
      getDesktopTheme?: () => Promise<AdaptiveTheme>;
      refreshDesktopTheme?: () => Promise<AdaptiveTheme>;
      onAdaptiveTheme?: (callback: (theme: AdaptiveTheme) => void) => () => void;
      onFocusState?: (callback: (state: DesktopState) => void) => () => void;
      onFocusFinished?: (callback: (payload: FinishedSessionPayload) => void) => () => void;
      onRestFinished?: (callback: () => void) => () => void;
      onSessionsUpdated?: (callback: () => void) => () => void;
      onRecoveryUpdated?: (callback: () => void) => () => void;
      onSettingsUpdated?: (callback: (settings: Record<string, unknown>) => void) => () => void;
      onMainNavigate?: (callback: (view: string) => void) => () => void;
      getRecovery: () => Promise<RecoveryRecord | null>;
      clearRecovery: () => Promise<boolean>;
      listSessions: () => Promise<Array<Record<string, unknown>>>;
      saveSession: (session: unknown) => Promise<boolean>;
    };
  }

  interface DesktopFocusConfig {
    durationMin: number;
    breakMin: number;
    scene: "writing" | "reading" | "paper";
    countUp: boolean;
  }

  interface AdaptiveTheme {
    tone: "dark" | "light";
    sourceLabel: string;
    fingerprint: string;
    meanLuma: number;
    p85Luma: number;
    busyness: number;
    dominantRgb: [number, number, number];
    baseRgb: [number, number, number];
    surfaceRgb: [number, number, number];
    accentHex: string;
    accentRgb: string;
    accentGlow: string;
    widgetAlpha: number;
    timerAlpha: number;
    mainAlpha: number;
  }

  interface FinishedSessionPayload {
    session: {
      id: string;
      dateKey: string;
      start: string;
      startedAt?: number;
      minutes: number;
      planned: number;
      scene: "writing" | "reading" | "paper";
      netInput: number;
      deleteRate: number;
      kpm: number;
      cpm: number;
      posture: number;
      tag: string;
    };
    elapsedSec: number;
    plannedSec: number;
    scene: "writing" | "reading" | "paper";
    netInput: number;
    deleteRate: number;
    kpm: number;
    cpm: number;
    curve: number[];
  }

  interface DesktopState {
    mode: "idle" | "focusing" | "resting";
    paused: boolean;
    scene: "writing" | "reading" | "paper";
    durationMin: number;
    breakMin: number;
    countUp: boolean;
    plannedSec: number;
    elapsedSec: number;
    restTotalSec: number;
    restElapsedSec: number;
    kpm: number;
    cpm: number;
    keyCount: number;
    typingKeys: number;
    deleteCount: number;
    clickCount: number;
    wheelCount: number;
    netInput: number;
    deleteRate: number;
    curve: number[];
    driftAlert: boolean;
    ghost: boolean;
    latestFinished: FinishedSessionPayload | null;
  }

  interface TelemetrySnapshot {
    active: boolean;
    paused: boolean;
    elapsedSec: number;
    kpm: number;
    cpm: number;
    keyCount: number;
    typingKeys: number;
    deleteCount: number;
    clickCount: number;
    wheelCount: number;
  }

  interface RecoveryRecord {
    version: number;
    startedAt: number;
    updatedAt: number;
    meta: {
      scene: string;
      plannedSec: number;
      timelapse: boolean;
      posture: boolean;
    };
    summary: TelemetrySummary;
  }

  interface TelemetrySummary extends TelemetrySnapshot {
    minutes: number;
    charEstimate: number;
    netInput: number;
    deleteRate: number;
    curve: number[];
  }
}
