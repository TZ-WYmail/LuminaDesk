import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

let tickUnlisten: (() => void) | null = null;
let ghostUnlisten: (() => void) | null = null;
let tickGeneration = 0;
let ghostGeneration = 0;

function listenEvent<T>(name: string, callback: (payload: T) => void): () => void {
  let active = true;
  let unlisten: (() => void) | null = null;
  void listen<T>(name, (event) => {
    if (active) callback(event.payload);
  }).then((fn) => {
    if (!active) {
      fn();
      return;
    }
    unlisten = fn;
  });
  return () => {
    active = false;
    unlisten?.();
    unlisten = null;
  };
}

export function installTauriBridge() {
  if (!isTauri() || window.luminaDesktop) return;

  const fire = (command: string, args?: Record<string, unknown>) => {
    void invoke(command, args).catch(() => undefined);
  };

  window.luminaDesktop = {
    isDesktop: true,
    platform: "linux",
    supportsAutoClickThrough: false,
    supportsDesktopWidget: true,
    minimize: () => fire("window_minimize"),
    close: () => fire("window_close"),
    quitApp: () => fire("quit_app"),
    togglePin: () => invoke("window_toggle_pin") as Promise<boolean>,
    toggleMaximize: () => invoke("window_toggle_maximize") as Promise<boolean>,
    dragStart: (x, y) => fire("window_drag_start", { x, y }),
    dragMove: (x, y) => fire("window_drag_move", { x, y }),
    dragEnd: () => fire("window_drag_end"),
    enterCompact: () => undefined,
    exitCompact: () => undefined,
    setCompactExpanded: (expanded) => fire("set_timer_expanded", { expanded }),
    setClickThrough: (active) => fire("set_click_through", { active }),
    onGhostToggle: (callback) => {
      ghostGeneration += 1;
      const generation = ghostGeneration;
      ghostUnlisten?.();
      ghostUnlisten = null;
      void listen("ghost:toggle", () => callback()).then((unlisten) => {
        if (generation !== ghostGeneration) {
          unlisten();
          return;
        }
        ghostUnlisten?.();
        ghostUnlisten = unlisten;
      });
    },
    offGhostToggle: () => {
      ghostGeneration += 1;
      ghostUnlisten?.();
      ghostUnlisten = null;
    },
    copyText: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    getAppInfo: () =>
      invoke("get_app_info") as Promise<{
        mode: NativeAppEnvironment | "review";
        version: string;
        platform: string;
      }>,
    startTelemetry: (meta) =>
      invoke("start_telemetry", { meta }) as Promise<{
        ok: boolean;
        snapshot: TelemetrySnapshot;
      }>,
    pauseTelemetry: () => invoke("pause_telemetry") as Promise<TelemetrySnapshot>,
    resumeTelemetry: () => invoke("resume_telemetry") as Promise<TelemetrySnapshot>,
    snapshotTelemetry: () => invoke("snapshot_telemetry") as Promise<TelemetrySnapshot>,
    stopTelemetry: () => invoke("stop_telemetry") as Promise<TelemetrySummary>,
    onTelemetryTick: (callback) => {
      tickGeneration += 1;
      const generation = tickGeneration;
      tickUnlisten?.();
      tickUnlisten = null;
      void listen("telemetry:tick", (event) =>
        callback(event.payload as TelemetrySnapshot),
      ).then((unlisten) => {
        if (generation !== tickGeneration) {
          unlisten();
          return;
        }
        tickUnlisten?.();
        tickUnlisten = unlisten;
      });
    },
    offTelemetryTick: () => {
      tickGeneration += 1;
      tickUnlisten?.();
      tickUnlisten = null;
    },
    openMain: (view) => fire("open_main", view ? { view } : {}),
    hideMain: () => fire("hide_main"),
    resetWidgetLayout: () => fire("reset_widget_layout"),
    getDesktopState: () => invoke("get_desktop_state") as Promise<DesktopState>,
    setFocusConfig: (config) => invoke("set_focus_config", { config }) as Promise<DesktopState>,
    startFocus: (config, hideMainWindow) =>
      invoke("start_focus", {
        config: config ?? null,
        hideMainWindow: Boolean(hideMainWindow),
      }) as Promise<DesktopState>,
    togglePause: () => invoke("toggle_pause") as Promise<DesktopState>,
    finishFocus: () => invoke("finish_focus") as Promise<FinishedSessionPayload | null>,
    cancelFocus: () => invoke("cancel_focus") as Promise<DesktopState>,
    startRest: (minutes) =>
      invoke("start_rest", minutes != null ? { minutes } : {}) as Promise<DesktopState>,
    finishRest: () => invoke("finish_rest") as Promise<DesktopState>,
    shuffleRestRoutine: () => invoke("shuffle_rest_routine") as Promise<DesktopState>,
    setRestRoutine: (routineId) =>
      invoke("set_rest_routine", { routineId }) as Promise<DesktopState>,
    snoozeDrift: (minutes) => invoke("snooze_drift", { minutes }) as Promise<DesktopState>,
    snoozePosture: (minutes) => invoke("snooze_posture", { minutes }) as Promise<DesktopState>,
    getPostureStatus: () => invoke("get_posture_status") as Promise<PostureRuntimeStatus>,
    downloadPostureModel: () => invoke("download_posture_model") as Promise<PostureRuntimeStatus>,
    probePosturePose: () => invoke("probe_posture_pose") as Promise<PosturePoseSample>,
    startPosturePreview: (durationSecs) =>
      invoke("start_posture_preview", { durationSecs }) as Promise<PosturePreviewSnapshot>,
    stopPosturePreview: () =>
      invoke("stop_posture_preview") as Promise<PosturePreviewSnapshot>,
    getPosturePreview: () =>
      invoke("get_posture_preview") as Promise<PosturePreviewSnapshot>,
    calibratePostureBaseline: () =>
      invoke("calibrate_posture_baseline") as Promise<PostureRuntimeStatus>,
    clearPostureBaseline: () =>
      invoke("clear_posture_baseline") as Promise<PostureRuntimeStatus>,
    checkAppUpdate: () => invoke("check_app_update") as Promise<AppUpdateInfo>,
    installAppUpdate: (params) =>
      invoke("install_app_update", params) as Promise<AppUpdateInstallResult>,
    setTimerExpanded: (expanded) => fire("set_timer_expanded", { expanded }),
    setGhost: (active) =>
      invoke("set_ghost", active != null ? { active } : {}) as Promise<boolean>,
    clearLatestFinished: () => fire("clear_latest_finished"),
    notifySettingsChanged: (settings) => fire("notify_settings_changed", { settings }),
    getDesktopTheme: () => invoke("get_desktop_theme") as Promise<AdaptiveTheme>,
    refreshDesktopTheme: () => invoke("refresh_desktop_theme") as Promise<AdaptiveTheme>,
    onAdaptiveTheme: (callback) => listenEvent<AdaptiveTheme>("theme:adaptive", callback),
    onFocusState: (callback) => listenEvent<DesktopState>("focus:state", callback),
    onFocusFinished: (callback) =>
      listenEvent<FinishedSessionPayload>("focus:finished", callback),
    onFocusVideoReady: (callback) =>
      listenEvent<FinishedSessionPayload>("focus:video-ready", callback),
    onRestFinished: (callback) => listenEvent<void>("rest:finished", () => callback()),
    onSessionsUpdated: (callback) =>
      listenEvent<void>("sessions:updated", () => callback()),
    onRecoveryUpdated: (callback) =>
      listenEvent<void>("recovery:updated", () => callback()),
    onSettingsUpdated: (callback) =>
      listenEvent<Record<string, unknown>>("settings:updated", callback),
    onMainNavigate: (callback) => listenEvent<string>("main:navigate", callback),
    getRecovery: () => invoke("get_recovery") as Promise<RecoveryRecord | null>,
    saveRecovery: (startedAt) =>
      invoke("save_recovery", { startedAt }) as Promise<FinishedSessionPayload | null>,
    clearRecovery: (startedAt) => invoke("clear_recovery", { startedAt }) as Promise<boolean>,
    listSessions: () => invoke("list_sessions") as Promise<Array<Record<string, unknown>>>,
    saveSession: (session) => invoke("save_session", { session }) as Promise<boolean>,
    listTodos: () => invoke("list_todos") as Promise<Array<Record<string, unknown>>>,
    upsertTodo: (todo) => invoke("upsert_todo", { todo }) as Promise<Record<string, unknown>>,
    deleteTodo: (id) => invoke("delete_todo", { id }) as Promise<boolean>,
    onTodosUpdated: (callback) => listenEvent<void>("todos:updated", () => callback()),
    getTimelapseStatus: () => invoke("get_timelapse_status") as Promise<TimelapseStatus>,
    getTimelapseConfig: () => invoke("get_timelapse_config") as Promise<TimelapseConfig>,
    setTimelapseConfig: (config) =>
      invoke("set_timelapse_config", { config }) as Promise<TimelapseConfig>,
    getTimelapseVideo: (sessionId) =>
      invoke("get_timelapse_video", { sessionId }) as Promise<TimelapseVideoPayload>,
    deleteTimelapseVideo: (sessionId) =>
      invoke("delete_timelapse_video", { sessionId }) as Promise<boolean>,
    openTimelapseFolder: () => invoke("open_timelapse_folder") as Promise<boolean>,
    getSyncConfig: () => invoke("get_sync_config") as Promise<SyncConfigPublic>,
    updateSyncConfig: (patch) =>
      invoke("update_sync_config", { patch }) as Promise<SyncConfigPublic>,
    startDropboxAuth: (appKey, openBrowser = true) =>
      invoke("start_dropbox_auth", { appKey, openBrowser }) as Promise<PkceStartResult>,
    finishDropboxAuth: (code, verifier) =>
      invoke("finish_dropbox_auth", {
        code,
        ...(verifier ? { verifier } : {}),
      }) as Promise<SyncConfigPublic>,
    syncNow: () => invoke("sync_now") as Promise<SyncResult>,
    migrateDropboxFolder: (expectedFolder) =>
      invoke("migrate_dropbox_folder", { expectedFolder }) as Promise<SyncResult>,
    onSyncUpdated: (callback) => listenEvent<SyncConfigPublic>("sync:updated", callback),
    openExternalUrl: (url) => invoke("open_external_url", { url }) as Promise<boolean>,
  };
}
