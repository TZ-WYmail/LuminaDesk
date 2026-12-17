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
      getAppInfo: () => Promise<{ mode: NativeAppEnvironment | "review"; version: string; platform: string }>;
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
      shuffleRestRoutine?: () => Promise<DesktopState>;
      setRestRoutine?: (routineId: string) => Promise<DesktopState>;
      snoozeDrift?: (minutes: number) => Promise<DesktopState>;
      snoozePosture?: (minutes: number) => Promise<DesktopState>;
      getPostureStatus?: () => Promise<PostureRuntimeStatus>;
      downloadPostureModel?: () => Promise<PostureRuntimeStatus>;
      probePosturePose?: () => Promise<PosturePoseSample>;
      startPosturePreview?: (durationSecs?: number) => Promise<PosturePreviewSnapshot>;
      stopPosturePreview?: () => Promise<PosturePreviewSnapshot>;
      getPosturePreview?: () => Promise<PosturePreviewSnapshot>;
      calibratePostureBaseline?: () => Promise<PostureRuntimeStatus>;
      clearPostureBaseline?: () => Promise<PostureRuntimeStatus>;
      checkAppUpdate?: () => Promise<AppUpdateInfo>;
      installAppUpdate?: (params: {
        assetName: string;
        assetUrl: string;
        sha256Url: string;
      }) => Promise<AppUpdateInstallResult>;
      setTimerExpanded?: (expanded: boolean) => void;
      setGhost?: (active?: boolean) => Promise<boolean>;
      clearLatestFinished?: () => void;
      notifySettingsChanged?: (settings: unknown) => void;
      getDesktopTheme?: () => Promise<AdaptiveTheme>;
      refreshDesktopTheme?: () => Promise<AdaptiveTheme>;
      onAdaptiveTheme?: (callback: (theme: AdaptiveTheme) => void) => () => void;
      onFocusState?: (callback: (state: DesktopState) => void) => () => void;
      onFocusFinished?: (callback: (payload: FinishedSessionPayload) => void) => () => void;
      onFocusVideoReady?: (callback: (payload: FinishedSessionPayload) => void) => () => void;
      onRestFinished?: (callback: () => void) => () => void;
      onSessionsUpdated?: (callback: () => void) => () => void;
      onRecoveryUpdated?: (callback: () => void) => () => void;
      onSettingsUpdated?: (callback: (settings: Record<string, unknown>) => void) => () => void;
      onMainNavigate?: (callback: (view: string) => void) => () => void;
      getRecovery: () => Promise<RecoveryRecord | null>;
      saveRecovery?: (startedAt: number) => Promise<FinishedSessionPayload | null>;
      clearRecovery: (startedAt: number) => Promise<boolean>;
      listSessions: () => Promise<Array<Record<string, unknown>>>;
      saveSession: (session: unknown) => Promise<boolean>;
      listTodos?: () => Promise<Array<Record<string, unknown>>>;
      upsertTodo?: (todo: unknown) => Promise<Record<string, unknown>>;
      deleteTodo?: (id: string) => Promise<boolean>;
      onTodosUpdated?: (callback: () => void) => () => void;
      getTimelapseStatus?: () => Promise<TimelapseStatus>;
      getTimelapseConfig?: () => Promise<TimelapseConfig>;
      setTimelapseConfig?: (config: TimelapseConfig) => Promise<TimelapseConfig>;
      getTimelapseVideo?: (sessionId: string) => Promise<TimelapseVideoPayload>;
      deleteTimelapseVideo?: (sessionId: string) => Promise<boolean>;
      openTimelapseFolder?: () => Promise<boolean>;
      getSyncConfig?: () => Promise<SyncConfigPublic>;
      updateSyncConfig?: (patch: SyncConfigPatch) => Promise<SyncConfigPublic>;
      startDropboxAuth?: (appKey: string, openBrowser?: boolean) => Promise<PkceStartResult>;
      finishDropboxAuth?: (code: string, verifier?: string) => Promise<SyncConfigPublic>;
      syncNow?: () => Promise<SyncResult>;
      migrateDropboxFolder?: (expectedFolder: string) => Promise<SyncResult>;
      onSyncUpdated?: (callback: (config: SyncConfigPublic) => void) => () => void;
      openExternalUrl?: (url: string) => Promise<boolean>;
    };
  }

  interface DesktopFocusConfig {
    durationMin: number;
    breakMin: number;
    scene: "writing" | "reading" | "paper";
    countUp: boolean;
    timelapse?: boolean;
    posture?: boolean;
  }

  interface PostureBaseline {
    calibratedAt: number;
    noseY: number;
    eyeMidY: number;
    eyeDist: number;
    shoulderMidY: number;
    shoulderWidth: number;
    shoulderTiltDeg: number;
    headTiltDeg: number;
    source: string;
  }

  interface PostureRuntimeStatus {
    modelReady: boolean;
    runtimeReady: boolean;
    downloading: boolean;
    modelPath: string;
    runtimePath?: string | null;
    hasBaseline: boolean;
    baseline?: PostureBaseline | null;
    cameraDevice?: string | null;
    lastError?: string | null;
    liveStatus: string;
    lastSample?: PosturePoseSample | null;
  }

  interface PosturePoseSample {
    ok: boolean;
    detected: boolean;
    keypoints: Array<[number, number, number]>; // [y, x, confidence] normalized 0..1
    faceScore?: number;
    shoulderScore?: number;
    lumaAvg?: number;
    issue?: string | null;
    message?: string | null;
  }

  interface PosturePreviewSnapshot {
    active: boolean;
    remainingSec: number;
    cameraOpen: boolean;
    sample?: PosturePoseSample | null;
    frameDataUrl?: string | null;
    lastError?: string | null;
  }

  interface AppUpdateInfo {
    currentVersion: string;
    latestVersion?: string | null;
    hasUpdate: boolean;
    installKind: "deb" | "appimage" | "dev" | string;
    assetName?: string | null;
    assetUrl?: string | null;
    assetSize?: number | null;
    sha256Url?: string | null;
    releaseNotes?: string | null;
    htmlUrl?: string | null;
    publishedAt?: string | null;
    statusMessage: string;
  }

  interface AppUpdateInstallResult {
    ok: boolean;
    installed: boolean;
    relaunched: boolean;
    savedPath: string;
    message: string;
  }

  interface TimelapseConfig {
    enabled: boolean;
    intervalSec: number;
    blacklist: string[];
    maxStorageMb: number;
  }

  interface TimelapseStatus {
    enabled: boolean;
    recording: boolean;
    paused: boolean;
    capturedFrames: number;
    intervalSec: number;
    backend: string;
    storageBytes: number;
    clipCount: number;
    statusNote?: string | null;
  }

  interface TimelapseVideoPayload {
    sessionId: string;
    frames: number;
    intervalSec: number;
    durationSec: number;
    sizeBytes: number;
    filePath: string;
    videoDataUrl: string;
    posterDataUrl?: string | null;
  }

  type NativeAppEnvironment = "development" | "staging" | "production";

  interface SyncConfigPublic {
    environment: NativeAppEnvironment | "preview";
    defaultRemotePath: string;
    defaultLocalFolder: string;
    targetIssue?: string | null;
    folderV2SeedPresent?: boolean | null;
    enabled: boolean;
    mode: "dropbox_api" | "dropbox_folder" | string;
    appKey: string;
    hasAccessToken: boolean;
    hasRefreshToken: boolean;
    remotePath: string;
    localFolder: string;
    autoSyncOnFinish: boolean;
    deviceId: string;
    lastSyncAt?: number | null;
    lastSyncStatus?: string | null;
  }

  interface SyncConfigPatch {
    enabled?: boolean;
    mode?: string;
    appKey?: string;
    accessToken?: string;
    clearAuth?: boolean;
    remotePath?: string;
    localFolder?: string;
    autoSyncOnFinish?: boolean;
  }

  interface PkceStartResult {
    authUrl: string;
    verifier: string;
  }

  interface SyncResult {
    ok: boolean;
    syncedAt: number;
    pulledSessions: number;
    pulledTodos: number;
    totalSessions: number;
    totalTodos: number;
    payloadBytes: number;
    message: string;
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
      curve?: number[];
      timelapsePath?: string;
      timelapseFrames?: number;
      timelapseInterval?: number;
      orbitDistance?: number;
    };
    elapsedSec: number;
    plannedSec: number;
    scene: "writing" | "reading" | "paper";
    netInput: number;
    deleteRate: number;
    kpm: number;
    cpm: number;
    curve: number[];
    postureScore?: number;
    postureAlerts?: number;
    orbitDistance?: number;
  }

  interface DesktopState {
    mode: "idle" | "focusing" | "resting";
    paused: boolean;
    scene: "writing" | "reading" | "paper";
    durationMin: number;
    breakMin: number;
    countUp: boolean;
    timelapseEnabled?: boolean;
    timelapseFrames?: number;
    timelapseInterval?: number;
    startedAtMs?: number | null;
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
    restRoutineId?: string;
    orbitDistance?: number;
    orbitVelocity?: number;
    orbitResonanceSec?: number;
    postureEnabled?: boolean;
    postureStatus?: string;
    postureScore?: number;
    postureAlert?: boolean;
    postureReason?: string | null;
    postureAlertsCount?: number;
    latestFinished: FinishedSessionPayload | null;
    finishSaveFailed?: boolean;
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
    finishing?: boolean;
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
