import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

let tickUnlisten: (() => void) | null = null;
let ghostUnlisten: (() => void) | null = null;
let tickGeneration = 0;
let ghostGeneration = 0;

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
    togglePin: () => invoke("window_toggle_pin") as Promise<boolean>,
    toggleMaximize: () => invoke("window_toggle_maximize") as Promise<boolean>,
    dragStart: (x, y) => fire("window_drag_start", { x, y }),
    dragMove: (x, y) => fire("window_drag_move", { x, y }),
    dragEnd: () => fire("window_drag_end"),
    enterCompact: () => fire("enter_compact"),
    exitCompact: () => fire("exit_compact"),
    setCompactExpanded: (expanded) => fire("set_compact_expanded", { expanded }),
    setClickThrough: (active) => fire("set_click_through", { active }),
    onGhostToggle: (callback) => {
      ghostGeneration += 1;
      const generation = ghostGeneration;
      void listen("ghost:toggle", () => callback()).then((unlisten) => {
        if (generation !== ghostGeneration) {
          unlisten();
          return;
        }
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
        mode: "production" | "review";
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
    getWidgetState: () => invoke("get_widget_state") as Promise<WidgetState>,
    openMain: () => fire("open_main"),
    hideMain: () => fire("hide_main"),
    getRecovery: () => invoke("get_recovery") as Promise<RecoveryRecord | null>,
    clearRecovery: () => invoke("clear_recovery") as Promise<boolean>,
    listSessions: () => invoke("list_sessions") as Promise<Array<Record<string, unknown>>>,
    saveSession: (session) => invoke("save_session", { session }) as Promise<boolean>,
  };
}
