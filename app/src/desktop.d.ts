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
      getWidgetState: () => Promise<WidgetState>;
      openMain: () => void;
      hideMain: () => void;
      getRecovery: () => Promise<RecoveryRecord | null>;
      clearRecovery: () => Promise<boolean>;
      listSessions: () => Promise<Array<Record<string, unknown>>>;
      saveSession: (session: unknown) => Promise<boolean>;
    };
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

  interface WidgetState {
    active: boolean;
    paused: boolean;
    elapsedSec: number;
    kpm: number;
    cpm: number;
    netInput: number;
    scene: string;
    plannedSec: number;
    curve: number[];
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
