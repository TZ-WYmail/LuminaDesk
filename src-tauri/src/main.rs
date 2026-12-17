#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod dropbox;
mod environment;
mod folder_sync;
mod posture;
mod recovery;
mod store;
mod sync;
mod telemetry;
mod timelapse;
mod updater;
mod wallpaper;

use environment::EnvironmentKind;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use telemetry::{Snapshot, Summary, Telemetry};
use wallpaper::AdaptiveTheme;

const TIMER_LOGICAL_WIDTH: f64 = 420.0;
const TIMER_LOGICAL_HEIGHT: f64 = 200.0;
const TIMER_EXPANDED_LOGICAL_HEIGHT: f64 = 272.0;
const WIDGET_LOGICAL_WIDTH: f64 = 420.0;
const WIDGET_LOGICAL_HEIGHT: f64 = 500.0;
const RIGHT_MARGIN_LOGICAL: f64 = 20.0;
const TOP_MARGIN_LOGICAL: f64 = 20.0;
const WIDGET_GAP_LOGICAL: f64 = 12.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SessionMode {
    Idle,
    Focusing,
    Resting,
}

impl SessionMode {
    fn as_str(self) -> &'static str {
        match self {
            SessionMode::Idle => "idle",
            SessionMode::Focusing => "focusing",
            SessionMode::Resting => "resting",
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FocusConfigPayload {
    duration_min: u64,
    break_min: u64,
    scene: String,
    count_up: bool,
    #[serde(default = "default_true")]
    timelapse: bool,
    #[serde(default = "default_true")]
    posture: bool,
}

impl Default for FocusConfigPayload {
    fn default() -> Self {
        Self {
            duration_min: 25,
            break_min: 5,
            scene: "writing".into(),
            count_up: false,
            timelapse: true,
            posture: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionMeta {
    scene: String,
    planned_sec: u64,
    timelapse: bool,
    posture: bool,
}

impl Default for SessionMeta {
    fn default() -> Self {
        Self {
            scene: "writing".into(),
            planned_sec: 1500,
            timelapse: false,
            posture: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FinishedSessionPayload {
    session: store::Session,
    elapsed_sec: u64,
    planned_sec: u64,
    scene: String,
    net_input: u64,
    delete_rate: f64,
    kpm: u64,
    cpm: u64,
    curve: Vec<f64>,
    posture_score: u64,
    posture_alerts: u64,
    orbit_distance: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopState {
    mode: String,
    paused: bool,
    scene: String,
    duration_min: u64,
    break_min: u64,
    count_up: bool,
    timelapse_enabled: bool,
    timelapse_frames: u64,
    timelapse_interval: u64,
    started_at_ms: Option<i64>,
    planned_sec: u64,
    elapsed_sec: u64,
    rest_total_sec: u64,
    rest_elapsed_sec: u64,
    kpm: u64,
    cpm: u64,
    key_count: u64,
    typing_keys: u64,
    delete_count: u64,
    click_count: u64,
    wheel_count: u64,
    net_input: u64,
    delete_rate: f64,
    curve: Vec<f64>,
    drift_alert: bool,
    ghost: bool,
    rest_routine_id: String,
    orbit_distance: f64,
    orbit_velocity: f64,
    orbit_resonance_sec: u64,
    posture_enabled: bool,
    posture_status: String,
    posture_score: u64,
    posture_alert: bool,
    posture_reason: Option<String>,
    posture_alerts_count: u64,
    latest_finished: Option<FinishedSessionPayload>,
    finish_save_failed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StartResult {
    ok: bool,
    snapshot: Snapshot,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    mode: String,
    version: String,
    platform: String,
}

#[derive(Clone)]
struct DragState {
    label: String,
    start_x: f64,
    start_y: f64,
    window_x: i32,
    window_y: i32,
    scale: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct WindowPos {
    x: i32,
    y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct MainBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct DesktopLayout {
    main: Option<MainBounds>,
    timer: Option<WindowPos>,
    widget: Option<WindowPos>,
}

struct SessionRuntime {
    mode: SessionMode,
    config: FocusConfigPayload,
    rest_started: Option<Instant>,
    rest_total_sec: u64,
    rest_paused: bool,
    rest_paused_at: Option<Instant>,
    rest_paused_total: Duration,
    drift_alert: bool,
    drift_snoozed_until: Option<u64>,
    ghost: bool,
    timer_expanded: bool,
    applied_timer_expanded: bool,
    low_power: bool,
    rest_routine_id: String,
    rest_recent: Vec<String>,
    session_id: Option<String>,
    pending_finish: Option<recovery::Record>,
    orbit_distance: f64,
    orbit_velocity: f64,
    orbit_resonance_ticks: u64,
    latest_finished: Option<FinishedSessionPayload>,
}

impl Default for SessionRuntime {
    fn default() -> Self {
        Self {
            mode: SessionMode::Idle,
            config: FocusConfigPayload::default(),
            rest_started: None,
            rest_total_sec: 300,
            rest_paused: false,
            rest_paused_at: None,
            rest_paused_total: Duration::ZERO,
            drift_alert: false,
            drift_snoozed_until: None,
            ghost: false,
            timer_expanded: false,
            applied_timer_expanded: false,
            low_power: true,
            rest_routine_id: "eye_care".into(),
            rest_recent: Vec::new(),
            session_id: None,
            pending_finish: None,
            orbit_distance: 0.0,
            orbit_velocity: 0.0,
            orbit_resonance_ticks: 0,
            latest_finished: None,
        }
    }
}

impl SessionRuntime {
    fn rest_elapsed_sec(&self) -> u64 {
        let Some(start) = self.rest_started else {
            return 0;
        };
        let end = self.rest_paused_at.unwrap_or_else(Instant::now);
        end.saturating_duration_since(start)
            .saturating_sub(self.rest_paused_total)
            .as_secs()
    }
}

struct AppState {
    telemetry: Mutex<Telemetry>,
    focus_transition: Mutex<()>,
    video_encoder: Mutex<()>,
    environment: EnvironmentKind,
    runtime: Mutex<SessionRuntime>,
    adaptive_theme: Mutex<AdaptiveTheme>,
    timelapse: Mutex<timelapse::TimelapseManager>,
    posture: posture::PostureManager,
    sync: Mutex<sync::SyncManager>,
    sync_job: Mutex<()>,
    database_path: PathBuf,
    store: Mutex<Option<Connection>>,
    layout: Mutex<DesktopLayout>,
    drag: Mutex<Option<DragState>>,
    last_state_save: Mutex<Option<Instant>>,
    hook_started: AtomicBool,
    exiting: AtomicBool,
    data_dir: PathBuf,
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn layout_path(data_dir: &PathBuf) -> PathBuf {
    data_dir.join("desktop-layout-v2.json")
}

fn config_path(data_dir: &PathBuf) -> PathBuf {
    data_dir.join("focus-config.json")
}

fn load_layout(data_dir: &PathBuf) -> DesktopLayout {
    fs::read_to_string(layout_path(data_dir))
        .ok()
        .and_then(|text| serde_json::from_str::<DesktopLayout>(&text).ok())
        .unwrap_or_default()
}

fn save_layout_file(state: &AppState) {
    let layout = state.layout.lock().unwrap().clone();
    if let Ok(payload) = serde_json::to_string(&layout) {
        let _ = fs::write(layout_path(&state.data_dir), payload);
    }
}

fn load_config(data_dir: &PathBuf) -> FocusConfigPayload {
    fs::read_to_string(config_path(data_dir))
        .ok()
        .and_then(|text| serde_json::from_str::<FocusConfigPayload>(&text).ok())
        .map(sanitize_config)
        .unwrap_or_default()
}

fn save_config_file(data_dir: &PathBuf, config: &FocusConfigPayload) {
    if let Ok(payload) = serde_json::to_string(config) {
        let _ = fs::write(config_path(data_dir), payload);
    }
}

fn sanitize_config(mut config: FocusConfigPayload) -> FocusConfigPayload {
    config.duration_min = config.duration_min.clamp(1, 180);
    config.break_min = config.break_min.clamp(1, 45);
    if !matches!(config.scene.as_str(), "writing" | "reading" | "paper") {
        config.scene = "writing".into();
    }
    config
}

fn record_window_layout(app: &tauri::AppHandle, state: &AppState, label: &str, force: bool) {
    if !force {
        let mut last = state.last_state_save.lock().unwrap();
        if let Some(at) = *last {
            if at.elapsed() < Duration::from_millis(300) {
                return;
            }
        }
        *last = Some(Instant::now());
    }
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    let Ok(pos) = window.inner_position().or_else(|_| window.outer_position()) else {
        return;
    };
    let Ok(size) = window.inner_size().or_else(|_| window.outer_size()) else {
        return;
    };
    {
        let mut layout = state.layout.lock().unwrap();
        match label {
            "main" => {
                if size.width >= 600 && size.height >= 420 {
                    layout.main = Some(MainBounds {
                        x: pos.x,
                        y: pos.y,
                        width: size.width,
                        height: size.height,
                        maximized: window.is_maximized().unwrap_or(false),
                    });
                }
            }
            "timer" => {
                layout.timer = Some(WindowPos { x: pos.x, y: pos.y });
            }
            "widget" => {
                layout.widget = Some(WindowPos { x: pos.x, y: pos.y });
            }
            _ => {}
        }
    }
    save_layout_file(state);
}

fn save_all_visible_layouts(app: &tauri::AppHandle, state: &AppState) {
    for label in ["main", "timer", "widget"] {
        record_window_layout(app, state, label, true);
    }
}

fn primary_work_area(app: &tauri::AppHandle) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>, f64)> {
    let monitor = app
        .get_webview_window("timer")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
        .or_else(|| {
            app.available_monitors()
                .ok()
                .and_then(|mut list| list.drain(..).next())
        })?;
    let wa = monitor.work_area();
    Some((wa.position, wa.size, monitor.scale_factor()))
}

fn clamp_pos_to_work_area(
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    wa_pos: PhysicalPosition<i32>,
    wa_size: PhysicalSize<u32>,
) -> (i32, i32) {
    let min_x = wa_pos.x;
    let min_y = wa_pos.y;
    let max_x = (wa_pos.x + wa_size.width as i32 - w).max(min_x);
    let max_y = (wa_pos.y + wa_size.height as i32 - h).max(min_y);
    (x.clamp(min_x, max_x), y.clamp(min_y, max_y))
}

fn pos_fits_work_area(
    pos: &WindowPos,
    w: i32,
    h: i32,
    wa_pos: PhysicalPosition<i32>,
    wa_size: PhysicalSize<u32>,
) -> bool {
    pos.x >= wa_pos.x - 16
        && pos.y >= wa_pos.y - 16
        && pos.x + w <= wa_pos.x + wa_size.width as i32 + 16
        && pos.y + h <= wa_pos.y + wa_size.height as i32 + 16
}

fn place_desktop_widgets(app: &tauri::AppHandle, state: &AppState, reset: bool) {
    let Some((wa_pos, wa_size, scale)) = primary_work_area(app) else {
        return;
    };
    let margin_r = (RIGHT_MARGIN_LOGICAL * scale).round() as i32;
    let margin_t = (TOP_MARGIN_LOGICAL * scale).round() as i32;
    let gap = (WIDGET_GAP_LOGICAL * scale).round() as i32;

    let timer_w = (TIMER_LOGICAL_WIDTH * scale).round() as i32;
    let timer_h = (TIMER_LOGICAL_HEIGHT * scale).round() as i32;
    let widget_w = (WIDGET_LOGICAL_WIDTH * scale).round() as i32;

    // Fit widget cleanly within smaller screens without overflowing vertically.
    let available_for_widget = (wa_size.height as i32 - margin_t * 2 - timer_h - gap).max((360.0 * scale) as i32);
    let widget_h = ((WIDGET_LOGICAL_HEIGHT * scale).round() as i32).min(available_for_widget);

    let default_timer_x = wa_pos.x + wa_size.width as i32 - timer_w - margin_r;
    let default_timer_y = wa_pos.y + margin_t;

    let saved = if reset {
        DesktopLayout::default()
    } else {
        state.layout.lock().unwrap().clone()
    };

    let (timer_x, timer_y) = saved
        .timer
        .filter(|pos| pos_fits_work_area(pos, timer_w, timer_h, wa_pos, wa_size))
        .map(|pos| clamp_pos_to_work_area(pos.x, pos.y, timer_w, timer_h, wa_pos, wa_size))
        .unwrap_or((default_timer_x, default_timer_y));

    let mut actual_timer_h = timer_h;
    if let Some(timer) = app.get_webview_window("timer") {
        let _ = timer.set_skip_taskbar(true);
        let _ = timer.set_min_size(Some(PhysicalSize::new(
            (320.0 * scale).round() as u32,
            (120.0 * scale).round() as u32,
        )));
        let _ = timer.set_size(PhysicalSize::new(timer_w as u32, timer_h as u32));
        let _ = timer.set_position(PhysicalPosition::new(timer_x, timer_y));
        let _ = timer.set_always_on_top(true);
        let _ = timer.show();
        let _ = timer.set_always_on_top(true);
        if let Ok(actual) = timer.outer_size() {
            if actual.height > 0 {
                actual_timer_h = (actual.height as i32).max(timer_h);
            }
        }
    }

    let default_widget_x = wa_pos.x + wa_size.width as i32 - widget_w - margin_r;
    let default_widget_y = timer_y + actual_timer_h + gap;

    let (widget_x, widget_y) = saved
        .widget
        .filter(|pos| pos_fits_work_area(pos, widget_w, widget_h, wa_pos, wa_size))
        .map(|pos| clamp_pos_to_work_area(pos.x, pos.y, widget_w, widget_h, wa_pos, wa_size))
        .unwrap_or_else(|| {
            clamp_pos_to_work_area(
                default_widget_x,
                default_widget_y,
                widget_w,
                widget_h,
                wa_pos,
                wa_size,
            )
        });

    if let Some(widget) = app.get_webview_window("widget") {
        let _ = widget.set_skip_taskbar(true);
        let _ = widget.set_min_size(Some(PhysicalSize::new(
            (320.0 * scale).round() as u32,
            (300.0 * scale).round() as u32,
        )));
        let _ = widget.set_size(PhysicalSize::new(widget_w as u32, widget_h as u32));
        let _ = widget.set_position(PhysicalPosition::new(widget_x, widget_y));
        let _ = widget.set_always_on_bottom(true);
        let _ = widget.show();
        let _ = widget.set_always_on_bottom(true);
    }

    if reset {
        let mut layout = state.layout.lock().unwrap();
        layout.timer = Some(WindowPos {
            x: timer_x,
            y: timer_y,
        });
        layout.widget = Some(WindowPos {
            x: widget_x,
            y: widget_y,
        });
        drop(layout);
        save_layout_file(state);
    }

    let app_handle = app.clone();
    std::thread::spawn(move || {
        for delay in [120u64, 380] {
            std::thread::sleep(Duration::from_millis(delay));
            if let Some(widget) = app_handle.get_webview_window("widget") {
                let _ = widget.set_skip_taskbar(true);
                let _ = widget.set_always_on_bottom(true);
            }
            if let Some(timer) = app_handle.get_webview_window("timer") {
                let _ = timer.set_skip_taskbar(true);
                let _ = timer.set_always_on_top(true);
            }
        }
    });
}

fn reinforce_widget_z_order(app: &tauri::AppHandle) {
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(70));
        if let Some(widget) = app_handle.get_webview_window("widget") {
            let _ = widget.set_always_on_bottom(true);
        }
        if let Some(timer) = app_handle.get_webview_window("timer") {
            let _ = timer.set_always_on_top(true);
        }
    });
}

fn place_main_window_if_needed(app: &tauri::AppHandle, state: &AppState) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let Some((wa_pos, wa_size, scale)) = primary_work_area(app) else {
        return;
    };
    let saved = state.layout.lock().unwrap().main.clone();
    if let Some(bounds) = saved {
        if bounds.width >= 600
            && bounds.height >= 420
            && bounds.width <= wa_size.width + 60
            && bounds.height <= wa_size.height + 60
        {
            let w = bounds.width.min(wa_size.width);
            let h = bounds.height.min(wa_size.height);
            let (x, y) = clamp_pos_to_work_area(bounds.x, bounds.y, w as i32, h as i32, wa_pos, wa_size);
            let _ = main.set_size(PhysicalSize::new(w, h));
            let _ = main.set_position(PhysicalPosition::new(x, y));
            if bounds.maximized {
                let _ = main.maximize();
            }
            return;
        }
    }

    let default_w = ((1240.0 * scale).round() as u32).min(wa_size.width.saturating_sub((64.0 * scale) as u32));
    let default_h = ((800.0 * scale).round() as u32).min(wa_size.height.saturating_sub((48.0 * scale) as u32));
    let x = wa_pos.x + ((wa_size.width as i32 - default_w as i32) / 2).max(0);
    let y = wa_pos.y + ((wa_size.height as i32 - default_h as i32) / 2).max(0);
    let _ = main.set_size(PhysicalSize::new(default_w, default_h));
    let _ = main.set_position(PhysicalPosition::new(x, y));
}

fn compute_session_tag(minutes: u64, delete_rate: f64, curve: &[f64]) -> String {
    if minutes < 10 {
        return "样本不足".into();
    }
    if delete_rate > 0.16 {
        return "高频改稿攻坚型".into();
    }
    let len = curve.len().max(1);
    let avg = curve.iter().sum::<f64>() / len as f64;
    let variance = curve.iter().map(|v| (v - avg).powi(2)).sum::<f64>() / len as f64;
    let third = (len / 3).max(1);
    let first_third = curve.iter().take(third).sum::<f64>() / third as f64;
    let last_third = curve.iter().rev().take(third).sum::<f64>() / third as f64;
    if last_third > first_third * 1.16 {
        "渐入佳境型".into()
    } else if variance > 0.035 {
        "轻度分心波动型".into()
    } else {
        "稳定输出型".into()
    }
}

fn build_desktop_state(state: &AppState) -> DesktopState {
    let runtime = state.runtime.lock().unwrap();
    let telemetry = state.telemetry.lock().unwrap();
    let mut timelapse = state.timelapse.lock().unwrap();
    let posture_snap = state.posture.live_snapshot();
    let snapshot = telemetry.snapshot();
    let char_estimate = (snapshot.typing_keys as f64 / 2.5).round() as u64;
    let net_input = char_estimate.saturating_sub(snapshot.delete_count);
    let delete_rate =
        snapshot.delete_count as f64 / (char_estimate + snapshot.delete_count).max(1) as f64;
    let planned_sec = if runtime.config.count_up {
        0
    } else {
        runtime.config.duration_min * 60
    };
    let paused = match runtime.mode {
        SessionMode::Focusing => snapshot.paused,
        SessionMode::Resting => runtime.rest_paused,
        SessionMode::Idle => false,
    };

    DesktopState {
        mode: runtime.mode.as_str().to_string(),
        paused,
        scene: runtime.config.scene.clone(),
        duration_min: runtime.config.duration_min,
        break_min: runtime.config.break_min,
        count_up: runtime.config.count_up,
        timelapse_enabled: timelapse.config.enabled && runtime.config.timelapse,
        timelapse_frames: timelapse.live_frame_count(),
        timelapse_interval: timelapse.config.interval_sec,
        started_at_ms: if telemetry.active() {
            telemetry.started_ms().map(|v| v as i64)
        } else {
            None
        },
        planned_sec,
        elapsed_sec: snapshot.elapsed_sec,
        rest_total_sec: runtime.rest_total_sec,
        rest_elapsed_sec: runtime.rest_elapsed_sec(),
        kpm: snapshot.kpm,
        cpm: snapshot.cpm,
        key_count: snapshot.key_count,
        typing_keys: snapshot.typing_keys,
        delete_count: snapshot.delete_count,
        click_count: snapshot.click_count,
        wheel_count: snapshot.wheel_count,
        net_input,
        delete_rate: (delete_rate * 1000.0).round() / 1000.0,
        curve: if telemetry.active() {
            telemetry.curve()
        } else {
            Vec::new()
        },
        drift_alert: runtime.drift_alert,
        ghost: runtime.ghost,
        rest_routine_id: runtime.rest_routine_id.clone(),
        orbit_distance: (runtime.orbit_distance * 10.0).round() / 10.0,
        orbit_velocity: if paused {
            0.0
        } else {
            (runtime.orbit_velocity * 100.0).round() / 100.0
        },
        orbit_resonance_sec: runtime.orbit_resonance_ticks / 2,
        posture_enabled: runtime.config.posture,
        posture_status: posture_snap.status,
        posture_score: posture_snap.score,
        posture_alert: posture_snap.alert,
        posture_reason: posture_snap.reason,
        posture_alerts_count: posture_snap.alerts_count,
        latest_finished: runtime.latest_finished.clone(),
        finish_save_failed: runtime.pending_finish.is_some(),
    }
}

fn pick_next_rest_routine(runtime: &mut SessionRuntime) -> String {
    let mut pool: Vec<&str> = match runtime.config.scene.as_str() {
        "writing" => vec![
            "eye_care",
            "eye_care",
            "neck_yoga",
            "neck_yoga",
            "breath_478",
            "micro_move",
        ],
        "reading" => vec![
            "neck_yoga",
            "neck_yoga",
            "eye_care",
            "micro_move",
            "micro_move",
            "breath_478",
        ],
        _ => vec![
            "neck_yoga",
            "eye_care",
            "breath_478",
            "micro_move",
        ],
    };
    let last = runtime.rest_routine_id.as_str();
    let prev = runtime.rest_recent.first().map(|s| s.as_str()).unwrap_or("");
    pool.retain(|id| *id != last && *id != prev);
    if pool.is_empty() {
        pool = ["eye_care", "neck_yoga", "breath_478", "micro_move"]
            .into_iter()
            .filter(|id| *id != last)
            .collect();
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as usize ^ d.as_secs() as usize)
        .unwrap_or(0);
    let chosen = pool[nanos % pool.len()].to_string();
    runtime.rest_recent.retain(|item| item != &chosen);
    runtime.rest_recent.insert(0, chosen.clone());
    runtime.rest_recent.truncate(3);
    runtime.rest_routine_id = chosen.clone();
    chosen
}

fn emit_desktop_state(app: &tauri::AppHandle, state: &AppState) {
    let desktop_state = build_desktop_state(state);
    let _ = app.emit("focus:state", &desktop_state);
}

fn make_recovery(state: &AppState, finishing: bool) -> Option<recovery::Record> {
    let runtime = state.runtime.lock().unwrap();
    if let Some(pending) = &runtime.pending_finish {
        return Some(pending.clone());
    }
    let telemetry = state.telemetry.lock().unwrap();
    if !telemetry.active() {
        return None;
    }
    Some(recovery::Record {
        version: 2,
        started_at: telemetry.started_ms()? as u64,
        updated_at: now_ms() as u64,
        session_id: runtime.session_id.clone(),
        meta: SessionMeta {
            scene: runtime.config.scene.clone(),
            planned_sec: if runtime.config.count_up { 0 } else { runtime.config.duration_min * 60 },
            timelapse: runtime.config.timelapse,
            posture: runtime.config.posture,
        },
        summary: telemetry.build_summary(),
        finishing,
        posture_score: 0,
        posture_alerts: 0,
        orbit_distance: (runtime.orbit_distance * 10.0).round() / 10.0,
        interval: state.timelapse.lock().unwrap().config.interval_sec as i64,
    })
}

fn write_recovery(state: &AppState) {
    if let Some(record) = make_recovery(state, false) {
        if let Err(error) = recovery::write(&state.data_dir, &record) {
            eprintln!("Unable to save the session checkpoint: {error}");
        }
    }
}

fn unresolved_recovery(state: &AppState) -> Result<Option<recovery::Record>, String> {
    let Some(record) = recovery::read(&state.data_dir)?.filter(recovery::Record::recoverable) else {
        return Ok(None);
    };
    // A committed record must not prompt for recovery even if its snapshot
    // survived the crash window after COMMIT.
    if let Some(connection) = state.store.lock().unwrap().as_ref() {
        if recovery::committed(connection, &record.id())? {
            return Ok(None);
        }
    }
    Ok(Some(record))
}

// Called with focus_transition held, so no competing window can start a new
// focus or discard the recovery file while the previous focus is committing.
fn check_focus_start(state: &AppState) -> Result<(), String> {
    if state.exiting.load(Ordering::SeqCst) {
        return Err("应用正在退出".into());
    }
    if state.telemetry.lock().unwrap().active() {
        return Err("已有一轮专注，请先结束或放弃本轮".into());
    }
    if unresolved_recovery(state)?.is_some() {
        return Err("请在主窗口保存或丢弃待恢复的专注记录，再开始新一轮".into());
    }
    Ok(())
}

fn new_session_id() -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    format!("live-{now:x}-{:x}", std::process::id())
}

fn ensure_hook(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    if state.hook_started.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let result = rdev::listen(move |event| {
            if let Some(state) = handle.try_state::<AppState>() {
                if let Ok(mut telemetry) = state.telemetry.lock() {
                    telemetry.handle(event);
                }
            }
        });
        if let Err(error) = result {
            eprintln!("global input hook failed: {error:?}");
        }
    });
}

fn apply_timer_ghost(app: &tauri::AppHandle, state: &AppState, active: bool) {
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.ghost = active;
    }
    if let Some(timer) = app.get_webview_window("timer") {
        let _ = timer.set_ignore_cursor_events(active);
    }
}

fn apply_timer_height(app: &tauri::AppHandle, expanded: bool) {
    let Some(timer) = app.get_webview_window("timer") else {
        return;
    };
    let Ok(scale) = timer.scale_factor() else {
        return;
    };
    let Ok(pos) = timer.inner_position().or_else(|_| timer.outer_position()) else {
        return;
    };
    let Ok(size) = timer.inner_size().or_else(|_| timer.outer_size()) else {
        return;
    };
    let target_h = if expanded {
        (TIMER_EXPANDED_LOGICAL_HEIGHT * scale).round() as i32
    } else {
        (TIMER_LOGICAL_HEIGHT * scale).round() as i32
    };
    let target_w = (TIMER_LOGICAL_WIDTH * scale).round() as u32;
    let _ = timer.set_size(PhysicalSize::new(target_w, target_h as u32));

    if let Some((wa_pos, wa_size, _)) = primary_work_area(app) {
        let max_bottom = wa_pos.y + wa_size.height as i32;
        if pos.y + target_h > max_bottom {
            let shifted_y = (pos.y + size.height as i32 - target_h).max(wa_pos.y);
            let _ = timer.set_position(PhysicalPosition::new(pos.x, shifted_y));
        }
    }
}

fn sync_timer_height(app: &tauri::AppHandle, state: &AppState) {
    let posture_alert = state.posture.live_snapshot().alert;
    let should_expand = {
        let mut runtime = state.runtime.lock().unwrap();
        let next = runtime.timer_expanded
            || (runtime.mode == SessionMode::Focusing
                && !runtime.ghost
                && (runtime.drift_alert || (runtime.config.posture && posture_alert)));
        if next == runtime.applied_timer_expanded {
            return;
        }
        runtime.applied_timer_expanded = next;
        next
    };
    apply_timer_height(app, should_expand);
}

fn complete_focus_internal(
    app: &tauri::AppHandle,
    state: &AppState,
) -> Result<Option<FinishedSessionPayload>, String> {
    let pending = state.runtime.lock().unwrap().pending_finish.clone();
    let record = if let Some(record) = pending {
        record
    } else {
        {
            let mut telemetry = state.telemetry.lock().unwrap();
            if !telemetry.active() {
                return Ok(None);
            }
            // Freeze the timer and final statistics; a retry saves the same session.
            telemetry.pause();
        }
        let mut record = make_recovery(state, true).expect("active focus holds its start time");
        state.timelapse.lock().unwrap().set_paused(true);
        let posture = state.posture.set_paused_or_stop(true);
        if record.meta.posture {
            record.posture_score = posture.score;
            record.posture_alerts = posture.alerts_count;
        }
        record
    };
    if let Err(error) = recovery::write(&state.data_dir, &record) {
        eprintln!("Unable to checkpoint the final focus before database commit: {error}");
    }
    let saved = persist_focus(state, &record);
    let (payload, inserted) = match saved {
        Ok(saved) => saved,
        Err(error) => {
            state.runtime.lock().unwrap().pending_finish = Some(record);
            apply_timer_ghost(app, state, false);
            emit_desktop_state(app, state);
            return Err(format!("专注保存失败，请检查磁盘或数据库后重试：{error}"));
        }
    };
    state.telemetry.lock().unwrap().stop();
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.mode = SessionMode::Idle;
        runtime.pending_finish = None;
        runtime.session_id = None;
        runtime.drift_alert = false;
        runtime.drift_snoozed_until = None;
        runtime.timer_expanded = false;
        runtime.orbit_distance = 0.0;
        runtime.orbit_velocity = 0.0;
        runtime.orbit_resonance_ticks = 0;
        runtime.latest_finished = Some(payload.clone());
    }
    // Detach the capture before enabling a new focus; encoding itself can take
    // much longer and must not delay or undo a completed SQLite record.
    let work = {
        let mut manager = state.timelapse.lock().unwrap();
        let max_storage_mb = manager.config.max_storage_mb;
        manager
            .finish_and_take_workdir()
            .map(|(dir, interval)| (dir, interval, max_storage_mb))
    };
    apply_timer_ghost(app, state, false);
    sync_timer_height(app, state);
    let _ = app.emit("focus:finished", &payload);
    let _ = app.emit("sessions:updated", ());
    emit_desktop_state(app, state);
    if inserted {
        trigger_background_auto_sync(app.clone());
    }
    if let Some((work_dir, interval, max_storage_mb)) = work {
        let app = app.clone();
        let mut video_payload = payload.clone();
        std::thread::spawn(move || {
            let state = app.state::<AppState>();
            let _encoder = state.video_encoder.lock().unwrap();
            let Some((path, frames, interval)) = timelapse::synthesize_from_workdir(
                &state.data_dir,
                &work_dir,
                &video_payload.session.id,
                interval,
                max_storage_mb,
            ) else {
                return;
            };
            let attached = {
                let connection = state.store.lock().unwrap();
                connection.as_ref().is_some_and(|connection| {
                    store::attach_session_timelapse(
                        connection, &video_payload.session.id, &path, frames, interval,
                    ).is_ok()
                })
            };
            if !attached {
                eprintln!("Unable to attach the completed timelapse to its saved focus");
                return;
            }
            video_payload.session.timelapse_path = Some(path);
            video_payload.session.timelapse_frames = frames;
            video_payload.session.timelapse_interval = interval;
            {
                let mut runtime = state.runtime.lock().unwrap();
                if runtime.latest_finished.as_ref().is_some_and(|latest| latest.session.id == video_payload.session.id) {
                    runtime.latest_finished = Some(video_payload.clone());
                }
            }
            let _ = app.emit("focus:video-ready", &video_payload);
            let _ = app.emit("sessions:updated", ());
        });
    }
    Ok(Some(payload))
}

fn persist_focus(
    state: &AppState,
    record: &recovery::Record,
) -> Result<(FinishedSessionPayload, bool), String> {
    let mut connection = state.store.lock().map_err(|error| error.to_string())?;
    let connection = connection.as_mut().ok_or("本地数据库暂不可用")?;
    recovery::commit(connection, &state.data_dir, record)
}

fn compute_orbit_step(
    kpm: u64,
    typing_keys: u64,
    delete_count: u64,
    scene: &str,
    paused: bool,
    resonance_ticks: &mut u64,
) -> f64 {
    if paused {
        return 0.0;
    }
    if scene != "writing" {
        *resonance_ticks = 0;
        return 0.024;
    }
    let effective_kpm = kpm.min(240) as f64;
    let char_est = (typing_keys as f64 / 2.5).max(1.0);
    let del_ratio = delete_count as f64 / (char_est + delete_count as f64);
    let del_damp = if del_ratio > 0.35 { 0.65 } else { 1.0 };
    if (95..=230).contains(&kpm) {
        *resonance_ticks = resonance_ticks.saturating_add(1);
    } else {
        *resonance_ticks = 0;
    }
    let res_mul = if *resonance_ticks >= 20 { 1.15 } else { 1.0 };
    (0.008 + (effective_kpm / 120.0) * 0.025 * del_damp) * res_mul
}

/// Returns true when the resting ticker needs to broadcast a fresh state snapshot.
fn should_emit_rest_tick(
    last_sec: Option<u64>,
    last_paused: Option<bool>,
    cur_sec: u64,
    cur_paused: bool,
) -> bool {
    last_sec != Some(cur_sec) || last_paused != Some(cur_paused)
}

/// Returns true when the focus ticker needs to broadcast a fresh telemetry and state snapshot.
#[allow(clippy::too_many_arguments)]
fn should_emit_focus_tick(
    last_sec: Option<u64>,
    last_paused: Option<bool>,
    last_drift: Option<bool>,
    last_posture_alert: Option<bool>,
    cur_sec: u64,
    cur_paused: bool,
    cur_drift: bool,
    cur_posture_alert: bool,
) -> bool {
    last_sec != Some(cur_sec)
        || last_paused != Some(cur_paused)
        || last_drift != Some(cur_drift)
        || last_posture_alert != Some(cur_posture_alert)
}

fn start_ticker(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut ticks = 0u64;
        let mut wallpaper_ticks = 0u64;
        let mut last_focus_sec: Option<u64> = None;
        let mut last_focus_paused: Option<bool> = None;
        let mut last_focus_drift: Option<bool> = None;
        let mut last_focus_posture_alert: Option<bool> = None;
        let mut last_rest_sec: Option<u64> = None;
        let mut last_rest_paused: Option<bool> = None;
        loop {
            std::thread::sleep(Duration::from_millis(500));
            let Some(state) = app.try_state::<AppState>() else {
                continue;
            };
            if state.exiting.load(Ordering::SeqCst) {
                break;
            }
            wallpaper_ticks += 1;
            if wallpaper_ticks % 16 == 0 {
                let fp = wallpaper::wallpaper_fingerprint();
                let changed = {
                    let current = state.adaptive_theme.lock().unwrap();
                    !fp.is_empty() && fp != current.fingerprint
                };
                if changed {
                    let mut next = wallpaper::sample_desktop_theme();
                    next.fingerprint = fp;
                    *state.adaptive_theme.lock().unwrap() = next.clone();
                    let _ = app.emit("theme:adaptive", &next);
                }
            }
            let mode = state.runtime.lock().unwrap().mode;
            match mode {
                SessionMode::Idle => {
                    ticks = 0;
                    last_focus_sec = None;
                    last_focus_paused = None;
                    last_focus_drift = None;
                    last_focus_posture_alert = None;
                    last_rest_sec = None;
                    last_rest_paused = None;
                }
                SessionMode::Focusing => {
                    let _transition = state.focus_transition.lock().unwrap();
                    if state.runtime.lock().unwrap().mode != SessionMode::Focusing {
                        continue;
                    }
                    last_rest_sec = None;
                    last_rest_paused = None;
                    let (snapshot, drift_now) = {
                        let mut telemetry = state.telemetry.lock().unwrap();
                        telemetry.record_sample();
                        (telemetry.snapshot(), telemetry.check_drift())
                    };
                    let (auto_finish_id, drift_alert) = {
                        let mut runtime = state.runtime.lock().unwrap();
                        let scene_snapshot = runtime.config.scene.clone();
                        let step = compute_orbit_step(
                            snapshot.kpm,
                            snapshot.typing_keys,
                            snapshot.delete_count,
                            &scene_snapshot,
                            snapshot.paused,
                            &mut runtime.orbit_resonance_ticks,
                        );
                        runtime.orbit_distance += step;
                        runtime.orbit_velocity = step * 120.0;
                        if runtime.config.scene == "writing" && !snapshot.paused {
                            let snoozed = runtime
                                .drift_snoozed_until
                                .map(|until| snapshot.elapsed_sec < until)
                                .unwrap_or(false);
                            if !snoozed && drift_now && !runtime.drift_alert {
                                runtime.drift_alert = true;
                            }
                        }
                        let auto_finish_id = if runtime.pending_finish.is_none()
                            && !runtime.config.count_up
                            && snapshot.elapsed_sec >= runtime.config.duration_min * 60
                        {
                            runtime.session_id.clone()
                        } else {
                            None
                        };
                        (auto_finish_id, runtime.drift_alert)
                    };


                    ticks += 1;
                    if ticks % 60 == 0 {
                        write_recovery(&state);
                    }
                    // Window geometry methods may wait on the UI thread. Never
                    // hold this lock on the ticker when calling those methods.
                    drop(_transition);
                    if let Some(id) = auto_finish_id {
                        last_focus_sec = None;
                        last_focus_paused = None;
                        last_focus_drift = None;
                        last_focus_posture_alert = None;
                        let ui_app = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            let state = ui_app.state::<AppState>();
                            let _transition = state.focus_transition.lock().unwrap();
                            if state.exiting.load(Ordering::SeqCst) {
                                return;
                            }
                            let current = {
                                let runtime = state.runtime.lock().unwrap();
                                runtime.session_id.as_deref() == Some(id.as_str())
                                    && runtime.pending_finish.is_none()
                                    && runtime.mode == SessionMode::Focusing
                            };
                            if current {
                                let _ = complete_focus_internal(&ui_app, &state);
                            }
                        });
                        continue;
                    }
                    let posture_alert = state.posture.live_snapshot().alert;
                    if should_emit_focus_tick(
                        last_focus_sec,
                        last_focus_paused,
                        last_focus_drift,
                        last_focus_posture_alert,
                        snapshot.elapsed_sec,
                        snapshot.paused,
                        drift_alert,
                        posture_alert,
                    ) {
                        last_focus_sec = Some(snapshot.elapsed_sec);
                        last_focus_paused = Some(snapshot.paused);
                        last_focus_drift = Some(drift_alert);
                        last_focus_posture_alert = Some(posture_alert);
                        let _ = app.emit("telemetry:tick", &snapshot);
                        sync_timer_height(&app, &state);
                        emit_desktop_state(&app, &state);
                    }
                }
                SessionMode::Resting => {
                    last_focus_sec = None;
                    last_focus_paused = None;
                    last_focus_drift = None;
                    last_focus_posture_alert = None;
                    let (rest_elapsed, rest_total, rest_paused) = {
                        let runtime = state.runtime.lock().unwrap();
                        (
                            runtime.rest_elapsed_sec(),
                            runtime.rest_total_sec,
                            runtime.rest_paused,
                        )
                    };
                    if rest_elapsed >= rest_total {
                        {
                            let mut runtime = state.runtime.lock().unwrap();
                            runtime.mode = SessionMode::Idle;
                            runtime.rest_started = None;
                            runtime.rest_paused = false;
                            runtime.rest_paused_at = None;
                            runtime.rest_paused_total = Duration::ZERO;
                        }
                        last_rest_sec = None;
                        last_rest_paused = None;
                        let _ = app.emit("rest:finished", ());
                        emit_desktop_state(&app, &state);
                    } else if should_emit_rest_tick(
                        last_rest_sec,
                        last_rest_paused,
                        rest_elapsed,
                        rest_paused,
                    ) {
                        last_rest_sec = Some(rest_elapsed);
                        last_rest_paused = Some(rest_paused);
                        emit_desktop_state(&app, &state);
                    }
                }
            }
        }
    });
}

fn quit_application(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        if state.exiting.swap(true, Ordering::SeqCst) {
            return;
        }
        let _transition = state.focus_transition.lock().unwrap();
        save_all_visible_layouts(app, &state);
        state.timelapse.lock().unwrap().cancel_recording();
        state.posture.shutdown();
        if state.telemetry.lock().unwrap().active() {
            write_recovery(&state);
        }
    }
    for label in ["main", "timer", "widget"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.hide();
        }
    }
    app.exit(0);
}

#[tauri::command]
fn window_minimize(app: tauri::AppHandle, state: State<AppState>) -> Result<(), String> {
    // Minimizing the popup main window collapses it cleanly back to the desktop widgets.
    hide_main(app, state)
}

#[tauri::command]
fn window_close(app: tauri::AppHandle) -> Result<(), String> {
    quit_application(&app);
    Ok(())
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    quit_application(&app);
}

#[tauri::command]
fn window_toggle_pin(app: tauri::AppHandle) -> Result<bool, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let next = !window.is_always_on_top().map_err(|error| error.to_string())?;
    window
        .set_always_on_top(next)
        .map_err(|error| error.to_string())?;
    Ok(next)
}

#[tauri::command]
fn window_toggle_maximize(app: tauri::AppHandle) -> Result<bool, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let maximized = window.is_maximized().map_err(|error| error.to_string())?;
    if maximized {
        window.unmaximize().map_err(|error| error.to_string())?;
    } else {
        window.maximize().map_err(|error| error.to_string())?;
    }
    Ok(!maximized)
}

#[tauri::command]
fn window_drag_start(
    window: WebviewWindow,
    state: State<AppState>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    let position = window
        .inner_position()
        .or_else(|_| window.outer_position())
        .map_err(|error| error.to_string())?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    *state.drag.lock().unwrap() = Some(DragState {
        label: window.label().to_string(),
        start_x: x,
        start_y: y,
        window_x: position.x,
        window_y: position.y,
        scale,
    });
    Ok(())
}

#[tauri::command]
fn window_drag_move(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<AppState>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    let Some(drag) = state.drag.lock().unwrap().clone() else {
        return Ok(());
    };
    if drag.label != window.label() {
        return Ok(());
    }
    let mut next_x = drag.window_x + ((x - drag.start_x) * drag.scale).round() as i32;
    let mut next_y = drag.window_y + ((y - drag.start_y) * drag.scale).round() as i32;

    if drag.label == "timer" || drag.label == "widget" {
        if let Some((wa_pos, wa_size, _)) = primary_work_area(&app) {
            if let Ok(size) = window.inner_size().or_else(|_| window.outer_size()) {
                (next_x, next_y) = clamp_pos_to_work_area(
                    next_x,
                    next_y,
                    size.width as i32,
                    size.height as i32,
                    wa_pos,
                    wa_size,
                );
            }
        }
    }

    window
        .set_position(PhysicalPosition::new(next_x, next_y))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn window_drag_end(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<AppState>,
) -> Result<(), String> {
    let drag = state.drag.lock().unwrap().take();
    let Some(drag) = drag else {
        return Ok(());
    };
    if drag.label != window.label() {
        return Ok(());
    }
    if let Some((wa_pos, wa_size, scale)) = primary_work_area(&app) {
        if let Ok(pos) = window.inner_position().or_else(|_| window.outer_position()) {
            if let Ok(size) = window.inner_size().or_else(|_| window.outer_size()) {
                let margin = (20.0 * scale).round() as i32;
                let left = wa_pos.x;
                let top = wa_pos.y;
                let right = left + wa_size.width as i32;
                let bottom = top + wa_size.height as i32;
                let mut x = pos.x;
                let mut y = pos.y;
                if x <= left + margin {
                    x = left + (8.0 * scale) as i32;
                } else if x + size.width as i32 >= right - margin {
                    x = right - size.width as i32 - margin;
                }
                if y <= top + margin {
                    y = top + (8.0 * scale) as i32;
                } else if y + size.height as i32 >= bottom - margin {
                    y = bottom - size.height as i32 - margin;
                }
                let _ = window.set_position(PhysicalPosition::new(x, y));
            }
        }
    }
    if window.label() == "widget" {
        let _ = window.set_always_on_bottom(true);
    } else if window.label() == "timer" {
        let _ = window.set_always_on_top(true);
    }
    record_window_layout(&app, &state, window.label(), true);
    Ok(())
}

#[tauri::command]
fn open_main(
    app: tauri::AppHandle,
    state: State<AppState>,
    view: Option<String>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    if !window.is_visible().unwrap_or(false) {
        place_main_window_if_needed(&app, &state);
    }
    window.show().map_err(|error| error.to_string())?;
    let _ = window.unminimize();
    window.set_focus().map_err(|error| error.to_string())?;
    if let Some(target_view) = view {
        let _ = app.emit_to("main", "main:navigate", target_view);
    }
    reinforce_widget_z_order(&app);
    Ok(())
}

#[tauri::command]
fn hide_main(app: tauri::AppHandle, state: State<AppState>) -> Result<(), String> {
    record_window_layout(&app, &state, "main", true);
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    window.hide().map_err(|error| error.to_string())?;
    reinforce_widget_z_order(&app);
    Ok(())
}

#[tauri::command]
fn reset_widget_layout(app: tauri::AppHandle, state: State<AppState>) {
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.timer_expanded = false;
        runtime.applied_timer_expanded = false;
    }
    place_desktop_widgets(&app, &state, true);
}

#[tauri::command]
fn get_desktop_state(state: State<AppState>) -> DesktopState {
    build_desktop_state(&state)
}

#[tauri::command]
fn set_focus_config(
    app: tauri::AppHandle,
    state: State<AppState>,
    config: FocusConfigPayload,
) -> DesktopState {
    let clean = sanitize_config(config);
    save_config_file(&state.data_dir, &clean);
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.config = clean;
    }
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn start_focus(
    app: tauri::AppHandle,
    state: State<AppState>,
    config: Option<FocusConfigPayload>,
    hide_main_window: Option<bool>,
) -> Result<DesktopState, String> {
    let _transition = state.focus_transition.lock().unwrap();
    check_focus_start(&state)?;
    let (resolved_config, low_power) = {
        let mut runtime = state.runtime.lock().unwrap();
        if let Some(next) = config {
            runtime.config = sanitize_config(next);
            save_config_file(&state.data_dir, &runtime.config);
        }
        runtime.mode = SessionMode::Focusing;
        runtime.rest_started = None;
        runtime.rest_paused = false;
        runtime.rest_paused_at = None;
        runtime.rest_paused_total = Duration::ZERO;
        runtime.drift_alert = false;
        runtime.drift_snoozed_until = None;
        runtime.latest_finished = None;
        runtime.timer_expanded = false;
        runtime.orbit_distance = 0.0;
        runtime.orbit_velocity = 0.0;
        runtime.orbit_resonance_ticks = 0;
        (runtime.config.clone(), runtime.low_power)
    };
    state.runtime.lock().unwrap().session_id = Some(new_session_id());
    ensure_hook(&app);
    state.telemetry.lock().unwrap().start();
    if resolved_config.timelapse {
        state.timelapse.lock().unwrap().start_recording(&state.data_dir);
    } else {
        state.timelapse.lock().unwrap().cancel_recording();
    }
    if resolved_config.posture {
        state.posture.start_monitoring(low_power);
    } else {
        state.posture.set_paused_or_stop(true);
    }
    sync_timer_height(&app, &state);
    if hide_main_window.unwrap_or(false) {
        let _ = hide_main(app.clone(), state.clone());
    }
    emit_desktop_state(&app, &state);
    Ok(build_desktop_state(&state))
}

#[tauri::command]
fn toggle_pause(app: tauri::AppHandle, state: State<AppState>) -> DesktopState {
    let _transition = state.focus_transition.lock().unwrap();
    if state.runtime.lock().unwrap().pending_finish.is_some() {
        return build_desktop_state(&state);
    }
    let (mode, posture_enabled, low_power) = {
        let runtime = state.runtime.lock().unwrap();
        (runtime.mode, runtime.config.posture, runtime.low_power)
    };
    match mode {
        SessionMode::Focusing => {
            let mut telemetry = state.telemetry.lock().unwrap();
            if telemetry.paused() {
                telemetry.resume();
                state.timelapse.lock().unwrap().set_paused(false);
                if posture_enabled {
                    state.posture.set_paused(false, low_power);
                }
            } else {
                telemetry.pause();
                state.timelapse.lock().unwrap().set_paused(true);
                state.posture.set_paused(true, low_power);
            }
        }
        SessionMode::Resting => {
            let mut runtime = state.runtime.lock().unwrap();
            if runtime.rest_paused {
                if let Some(at) = runtime.rest_paused_at.take() {
                    runtime.rest_paused_total += at.elapsed();
                }
                runtime.rest_paused = false;
            } else {
                runtime.rest_paused = true;
                runtime.rest_paused_at = Some(Instant::now());
            }
        }
        SessionMode::Idle => {}
    }
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn finish_focus(
    app: tauri::AppHandle,
    state: State<AppState>,
) -> Result<Option<FinishedSessionPayload>, String> {
    let _transition = state.focus_transition.lock().unwrap();
    complete_focus_internal(&app, &state)
}

#[tauri::command]
fn cancel_focus(app: tauri::AppHandle, state: State<AppState>) -> Result<DesktopState, String> {
    let _transition = state.focus_transition.lock().unwrap();
    if !state.telemetry.lock().unwrap().active() {
        return Ok(build_desktop_state(&state));
    }
    recovery::clear(&state.data_dir).map_err(|error| error.to_string())?;
    {
        let mut telemetry = state.telemetry.lock().unwrap();
        if telemetry.active() {
            telemetry.stop();
        }
    }
    state.timelapse.lock().unwrap().cancel_recording();
    state.posture.set_paused_or_stop(true);
    apply_timer_ghost(&app, &state, false);
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.mode = SessionMode::Idle;
        runtime.pending_finish = None;
        runtime.session_id = None;
        runtime.drift_alert = false;
        runtime.drift_snoozed_until = None;
        runtime.timer_expanded = false;
        runtime.orbit_distance = 0.0;
        runtime.orbit_velocity = 0.0;
        runtime.orbit_resonance_ticks = 0;
    }
    sync_timer_height(&app, &state);
    emit_desktop_state(&app, &state);
    Ok(build_desktop_state(&state))
}

#[tauri::command]
fn start_rest(
    app: tauri::AppHandle,
    state: State<AppState>,
    minutes: Option<u64>,
) -> DesktopState {
    let _transition = state.focus_transition.lock().unwrap();
    if state.telemetry.lock().unwrap().active() {
        return build_desktop_state(&state);
    }
    state.posture.set_paused_or_stop(true);
    {
        let mut runtime = state.runtime.lock().unwrap();
        let mins = minutes.unwrap_or(runtime.config.break_min).clamp(1, 45);
        runtime.mode = SessionMode::Resting;
        runtime.rest_total_sec = mins * 60;
        runtime.rest_started = Some(Instant::now());
        runtime.rest_paused = false;
        runtime.rest_paused_at = None;
        runtime.rest_paused_total = Duration::ZERO;
        runtime.latest_finished = None;
        runtime.timer_expanded = false;
        pick_next_rest_routine(&mut runtime);
    }
    sync_timer_height(&app, &state);
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn shuffle_rest_routine(app: tauri::AppHandle, state: State<AppState>) -> DesktopState {
    {
        let mut runtime = state.runtime.lock().unwrap();
        pick_next_rest_routine(&mut runtime);
    }
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn set_rest_routine(
    app: tauri::AppHandle,
    state: State<AppState>,
    routine_id: String,
) -> DesktopState {
    let valid = matches!(
        routine_id.as_str(),
        "eye_care" | "neck_yoga" | "breath_478" | "micro_move" | "quiet"
    );
    if valid {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.rest_routine_id = routine_id;
    }
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn finish_rest(app: tauri::AppHandle, state: State<AppState>) -> DesktopState {
    {
        let mut runtime = state.runtime.lock().unwrap();
        if runtime.mode == SessionMode::Resting {
            runtime.mode = SessionMode::Idle;
            runtime.rest_started = None;
            runtime.rest_paused = false;
            runtime.rest_paused_at = None;
            runtime.rest_paused_total = Duration::ZERO;
        }
    }
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn snooze_drift(app: tauri::AppHandle, state: State<AppState>, minutes: u64) -> DesktopState {
    let elapsed = state.telemetry.lock().unwrap().elapsed_sec();
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.drift_alert = false;
        runtime.drift_snoozed_until = if minutes == 0 {
            Some(u64::MAX)
        } else {
            Some(elapsed.saturating_add(minutes * 60))
        };
    }
    sync_timer_height(&app, &state);
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
fn set_timer_expanded(app: tauri::AppHandle, state: State<AppState>, expanded: bool) {
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.timer_expanded = expanded;
    }
    sync_timer_height(&app, &state);
}

#[tauri::command]
fn set_ghost(app: tauri::AppHandle, state: State<AppState>, active: Option<bool>) -> bool {
    let next = {
        let runtime = state.runtime.lock().unwrap();
        active.unwrap_or(!runtime.ghost)
    };
    apply_timer_ghost(&app, &state, next);
    emit_desktop_state(&app, &state);
    next
}

#[tauri::command]
fn clear_latest_finished(app: tauri::AppHandle, state: State<AppState>) {
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.latest_finished = None;
    }
    emit_desktop_state(&app, &state);
}

#[tauri::command]
fn notify_settings_changed(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<AppState>,
    settings: serde_json::Value,
) {
    let low_power = settings
        .get("lowPower")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let posture_opt = settings.get("posture").and_then(|v| v.as_bool());
    let (mode, paused, posture_cfg) = {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.low_power = low_power;
        if let Some(enabled) = posture_opt {
            runtime.config.posture = enabled;
        }
        let paused = state.telemetry.lock().unwrap().paused();
        (runtime.mode, paused, runtime.config.posture)
    };
    if mode == SessionMode::Focusing {
        if posture_cfg && !paused {
            state.posture.set_paused(false, low_power);
        } else {
            state.posture.set_paused(true, low_power);
        }
    }
    let sender = window.label();
    for label in ["main", "timer", "widget"] {
        if label != sender {
            let _ = app.emit_to(label, "settings:updated", &settings);
        }
    }
}

#[tauri::command]
fn get_desktop_theme(state: State<AppState>) -> AdaptiveTheme {
    state.adaptive_theme.lock().unwrap().clone()
}

#[tauri::command]
fn refresh_desktop_theme(app: tauri::AppHandle, state: State<AppState>) -> AdaptiveTheme {
    let mut next = wallpaper::sample_desktop_theme();
    next.fingerprint = wallpaper::wallpaper_fingerprint();
    *state.adaptive_theme.lock().unwrap() = next.clone();
    let _ = app.emit("theme:adaptive", &next);
    next
}

#[tauri::command]
fn set_click_through(app: tauri::AppHandle, state: State<AppState>, active: bool) -> Result<(), String> {
    apply_timer_ghost(&app, &state, active);
    emit_desktop_state(&app, &state);
    Ok(())
}

#[tauri::command]
fn start_telemetry(
    app: tauri::AppHandle,
    state: State<AppState>,
    meta: SessionMeta,
) -> Result<StartResult, String> {
    let _transition = state.focus_transition.lock().unwrap();
    check_focus_start(&state)?;
    let (low_power, posture_enabled) = {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.config.scene = meta.scene;
        runtime.config.timelapse = meta.timelapse;
        runtime.config.posture = meta.posture;
        if meta.planned_sec > 0 {
            runtime.config.duration_min = (meta.planned_sec / 60).max(1);
            runtime.config.count_up = false;
        } else {
            runtime.config.count_up = true;
        }
        runtime.mode = SessionMode::Focusing;
        runtime.drift_alert = false;
        runtime.drift_snoozed_until = None;
        runtime.orbit_distance = 0.0;
        runtime.orbit_velocity = 0.0;
        runtime.orbit_resonance_ticks = 0;
        (runtime.low_power, runtime.config.posture)
    };
    state.runtime.lock().unwrap().session_id = Some(new_session_id());
    ensure_hook(&app);
    let snapshot = state.telemetry.lock().unwrap().start();
    if meta.timelapse {
        state.timelapse.lock().unwrap().start_recording(&state.data_dir);
    } else {
        state.timelapse.lock().unwrap().cancel_recording();
    }
    if posture_enabled {
        state.posture.start_monitoring(low_power);
    } else {
        state.posture.set_paused_or_stop(true);
    }
    emit_desktop_state(&app, &state);
    Ok(StartResult { ok: true, snapshot })
}

#[tauri::command]
fn pause_telemetry(app: tauri::AppHandle, state: State<AppState>) -> Snapshot {
    let snapshot = state.telemetry.lock().unwrap().pause();
    let low_power = state.runtime.lock().unwrap().low_power;
    state.timelapse.lock().unwrap().set_paused(true);
    state.posture.set_paused(true, low_power);
    emit_desktop_state(&app, &state);
    snapshot
}

#[tauri::command]
fn resume_telemetry(app: tauri::AppHandle, state: State<AppState>) -> Snapshot {
    let _transition = state.focus_transition.lock().unwrap();
    if state.runtime.lock().unwrap().pending_finish.is_some() {
        return state.telemetry.lock().unwrap().snapshot();
    }
    let snapshot = state.telemetry.lock().unwrap().resume();
    let (low_power, posture_enabled) = {
        let runtime = state.runtime.lock().unwrap();
        (runtime.low_power, runtime.config.posture)
    };
    state.timelapse.lock().unwrap().set_paused(false);
    if posture_enabled {
        state.posture.set_paused(false, low_power);
    }
    emit_desktop_state(&app, &state);
    snapshot
}

#[tauri::command]
fn snapshot_telemetry(state: State<AppState>) -> Snapshot {
    state.telemetry.lock().unwrap().snapshot()
}

#[tauri::command]
fn stop_telemetry(app: tauri::AppHandle, state: State<AppState>) -> Summary {
    let _transition = state.focus_transition.lock().unwrap();
    // Legacy frontend stops collection before independently saving its session.
    // Never remove a recovery snapshot before that independent save succeeds.
    write_recovery(&state);
    let summary = state.telemetry.lock().unwrap().stop();
    state.timelapse.lock().unwrap().cancel_recording();
    state.posture.set_paused_or_stop(true);
    {
        let mut runtime = state.runtime.lock().unwrap();
        runtime.mode = SessionMode::Idle;
        runtime.drift_alert = false;
        runtime.drift_snoozed_until = None;
    }
    emit_desktop_state(&app, &state);
    summary
}

fn trigger_background_auto_sync(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let _ = run_sync_job(&app, true, None);
    });
}

fn run_sync_job(
    app: &tauri::AppHandle,
    automatic: bool,
    migration_folder: Option<&str>,
) -> Result<Option<sync::SyncResult>, String> {
    let state = app.state::<AppState>();
    let _job = if automatic {
        state.sync_job.lock().map_err(|_| "同步任务异常")?
    } else {
        state.sync_job.try_lock().map_err(|_| "已有同步任务正在运行，请稍后再试")?
    };
    let original = state.sync.lock().unwrap().config.clone();
    if automatic && !(original.enabled && original.auto_sync_on_finish) {
        return Ok(None);
    }

    let check_current = || {
        let manager = state.sync.lock().unwrap();
        if manager.config.matches_sync_target(&original) {
            Ok(())
        } else {
            Err("同步设置已更改，请重新发起同步".into())
        }
    };
    let mut working = original.clone();
    // Network I/O uses a snapshot of the settings and a separate SQLite connection.
    // The main connection remains available to the timer, dashboard and todo list.
    let result = Connection::open_with_flags(
        &state.database_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .map_err(|error| format!("无法打开同步数据库: {error}"))
    .and_then(|mut conn| match migration_folder {
        Some(folder) => working.migrate_local_folder(&mut conn, folder, check_current),
        None => working.sync_now(&state.data_dir, &mut conn, check_current),
    });

    let public_config = {
        let mut manager = state.sync.lock().unwrap();
        if !manager.config.matches_sync_target(&original) {
            None
        } else {
            manager.record_sync_result(&state.data_dir, &working, &result);
            Some(sync::SyncConfigPublic::from(&manager.config))
        }
    };
    // The remote records may have merged locally even if uploading the result failed.
    let _ = app.emit("sessions:updated", ());
    let _ = app.emit("todos:updated", ());
    if let Some(public_config) = public_config {
        let _ = app.emit("sync:updated", &public_config);
        result.map(Some)
    } else {
        Err("同步设置已更改，请重新发起同步".into())
    }
}

#[tauri::command]
fn list_sessions(state: State<AppState>) -> Result<Vec<store::Session>, String> {
    let connection = state.store.lock().unwrap();
    match connection.as_ref() {
        Some(connection) => store::list_sessions(connection),
        None => Ok(Vec::new()),
    }
}

#[tauri::command]
fn save_session(
    app: tauri::AppHandle,
    state: State<AppState>,
    session: store::Session,
) -> Result<bool, String> {
    let connection = state.store.lock().unwrap();
    {
        let connection = connection.as_ref().ok_or("本地数据库暂不可用")?;
        store::save_session(connection, &session)?;
    }
    drop(connection);
    let _ = app.emit("sessions:updated", ());
    trigger_background_auto_sync(app);
    Ok(true)
}

#[tauri::command]
fn list_todos(state: State<AppState>) -> Result<Vec<store::TodoItem>, String> {
    let connection = state.store.lock().unwrap();
    match connection.as_ref() {
        Some(connection) => store::list_todos(connection, false),
        None => Ok(Vec::new()),
    }
}

#[tauri::command]
fn upsert_todo(
    app: tauri::AppHandle,
    state: State<AppState>,
    todo: store::TodoItem,
) -> Result<store::TodoItem, String> {
    let saved = {
        let connection = state.store.lock().unwrap();
        let conn = connection
            .as_ref()
            .ok_or_else(|| "database unavailable".to_string())?;
        store::upsert_todo(conn, &todo)?
    };
    let _ = app.emit("todos:updated", ());
    Ok(saved)
}

#[tauri::command]
fn delete_todo(app: tauri::AppHandle, state: State<AppState>, id: String) -> Result<bool, String> {
    let ok = {
        let connection = state.store.lock().unwrap();
        let conn = connection
            .as_ref()
            .ok_or_else(|| "database unavailable".to_string())?;
        store::delete_todo(conn, &id)?
    };
    let _ = app.emit("todos:updated", ());
    Ok(ok)
}

#[tauri::command]
fn get_timelapse_status(state: State<AppState>) -> timelapse::TimelapseStatus {
    state.timelapse.lock().unwrap().status(&state.data_dir)
}

#[tauri::command]
fn get_timelapse_config(state: State<AppState>) -> timelapse::TimelapseConfig {
    state.timelapse.lock().unwrap().config.clone()
}

#[tauri::command]
fn set_timelapse_config(
    app: tauri::AppHandle,
    state: State<AppState>,
    config: timelapse::TimelapseConfig,
) -> timelapse::TimelapseConfig {
    let updated = state
        .timelapse
        .lock()
        .unwrap()
        .update_config(&state.data_dir, config);
    emit_desktop_state(&app, &state);
    updated
}

#[tauri::command]
fn get_timelapse_video(
    state: State<AppState>,
    session_id: String,
) -> Result<timelapse::TimelapseVideoPayload, String> {
    let (path_opt, frames, interval) = {
        let connection = state.store.lock().unwrap();
        if let Some(conn) = connection.as_ref() {
            let sessions = store::list_sessions(conn)?;
            if let Some(found) = sessions.into_iter().find(|s| s.id == session_id) {
                (found.timelapse_path, found.timelapse_frames, found.timelapse_interval)
            } else {
                (None, 0, 30)
            }
        } else {
            (None, 0, 30)
        }
    };
    let resolved_path = match path_opt {
        Some(p) => p,
        None => {
            let candidate = timelapse::timelapses_dir(&state.data_dir).join(format!("{session_id}.mp4"));
            if candidate.exists() {
                candidate.to_string_lossy().to_string()
            } else {
                return Err("该专注记录未包含延时摄影视频".into());
            }
        }
    };
    timelapse::load_video_payload(&session_id, &resolved_path, frames.max(1), interval.max(1))
}

#[tauri::command]
fn delete_timelapse_video(
    app: tauri::AppHandle,
    state: State<AppState>,
    session_id: String,
) -> Result<bool, String> {
    let removed_path = {
        let connection = state.store.lock().unwrap();
        if let Some(conn) = connection.as_ref() {
            store::clear_session_timelapse(conn, &session_id)?
        } else {
            None
        }
    };
    if let Some(path_str) = removed_path {
        let p = std::path::Path::new(&path_str);
        let _ = fs::remove_file(p);
        let _ = fs::remove_file(p.with_extension("jpg"));
    }
    let fallback = timelapse::timelapses_dir(&state.data_dir).join(format!("{session_id}.mp4"));
    let _ = fs::remove_file(&fallback);
    let _ = fs::remove_file(fallback.with_extension("jpg"));
    let _ = app.emit("sessions:updated", ());
    Ok(true)
}

#[tauri::command]
fn open_timelapse_folder(state: State<AppState>) -> Result<bool, String> {
    let dir = timelapse::timelapses_dir(&state.data_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("xdg-open")
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("无法打开文件夹: {e}"))?;
    Ok(true)
}

#[tauri::command]
fn get_sync_config(state: State<AppState>) -> sync::SyncConfigPublic {
    sync::SyncConfigPublic::from(&state.sync.lock().unwrap().config)
}

#[tauri::command]
fn update_sync_config(
    app: tauri::AppHandle,
    state: State<AppState>,
    patch: sync::SyncConfigPatch,
) -> Result<sync::SyncConfigPublic, String> {
    let updated = state.sync.lock().unwrap().apply_patch(&state.data_dir, patch)?;
    let _ = app.emit("sync:updated", &updated);
    Ok(updated)
}

#[tauri::command]
async fn start_dropbox_auth(
    app: tauri::AppHandle,
    app_key: String,
    open_browser: Option<bool>,
) -> Result<sync::PkceStartResult, String> {
    let res = {
        let state = app.state::<AppState>();
        let mut mgr = state.sync.lock().unwrap();
        let res = mgr.start_pkce(&app_key)?;
        mgr.save(&state.data_dir);
        res
    };
    if open_browser.unwrap_or(true) {
        let auth_url = res.auth_url.clone();
        tauri::async_runtime::spawn_blocking(move || launch_browser(&auth_url))
            .await
            .map_err(|error| format!("无法打开系统默认浏览器: {error}"))??;
    }
    Ok(res)
}

#[tauri::command]
async fn finish_dropbox_auth(
    app: tauri::AppHandle,
    code: String,
    verifier: Option<String>,
) -> Result<sync::SyncConfigPublic, String> {
    let worker_app = app.clone();
    let updated = tauri::async_runtime::spawn_blocking(move || {
        let state = worker_app.state::<AppState>();
        let exchange = state
            .sync
            .lock()
            .unwrap()
            .prepare_pkce_exchange(&code, verifier.as_deref())?;
        let tokens = exchange.request_tokens()?;
        let result = state
            .sync
            .lock()
            .unwrap()
            .complete_pkce_exchange(&state.data_dir, exchange, tokens);
        result
    })
    .await
    .map_err(|error| format!("Dropbox 授权任务未完成: {error}"))??;
    let _ = app.emit("sync:updated", &updated);
    Ok(updated)
}

#[tauri::command]
async fn sync_now(app: tauri::AppHandle) -> Result<sync::SyncResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_sync_job(&app, false, None))
        .await
        .map_err(|error| format!("同步任务未完成: {error}"))??
        .ok_or_else(|| "同步任务未启动".into())
}

#[tauri::command]
async fn migrate_dropbox_folder(
    app: tauri::AppHandle,
    expected_folder: String,
) -> Result<sync::SyncResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_sync_job(&app, false, Some(&expected_folder)))
        .await
        .map_err(|error| format!("目录迁移未完成: {error}"))??
        .ok_or_else(|| "目录迁移未启动".into())
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<bool, String> {
    let trimmed = url.trim().to_string();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("仅允许打开 HTTP/HTTPS 链接".into());
    }
    tauri::async_runtime::spawn_blocking(move || launch_browser(&trimmed))
        .await
        .map_err(|error| format!("无法打开系统默认浏览器: {error}"))??;
    Ok(true)
}

fn launch_browser(url: &str) -> Result<(), String> {
    use gdk_pixbuf::gio::{AppInfo, AppLaunchContext};

    AppInfo::launch_default_for_uri(url, None::<&AppLaunchContext>)
        .map_err(|error| format!("无法打开系统默认浏览器: {error}"))
}

#[tauri::command]
fn get_recovery(state: State<AppState>) -> Result<Option<recovery::Record>, String> {
    let _transition = state.focus_transition.lock().unwrap();
    if state.telemetry.lock().unwrap().active() {
        return Ok(None);
    }
    unresolved_recovery(&state)
}

#[tauri::command]
fn save_recovery(
    app: tauri::AppHandle,
    state: State<AppState>,
    started_at: u64,
) -> Result<Option<FinishedSessionPayload>, String> {
    let _transition = state.focus_transition.lock().unwrap();
    if state.telemetry.lock().unwrap().active() {
        return Err("当前已有专注，暂不能恢复旧记录".into());
    }
    let Some(record) = unresolved_recovery(&state)? else {
        return Ok(None);
    };
    if record.started_at != started_at {
        return Err("恢复记录已变更，请刷新后重试".into());
    }
    let (payload, inserted) = persist_focus(&state, &record)?;
    let _ = app.emit("recovery:updated", ());
    let _ = app.emit("sessions:updated", ());
    if inserted {
        trigger_background_auto_sync(app);
    }
    Ok(Some(payload))
}

#[tauri::command]
fn clear_recovery(app: tauri::AppHandle, state: State<AppState>, started_at: u64) -> Result<bool, String> {
    let _transition = state.focus_transition.lock().unwrap();
    if state.telemetry.lock().unwrap().active() {
        return Err("当前已有专注，暂不能丢弃旧记录".into());
    }
    if let Some(record) = recovery::read(&state.data_dir)? {
        if record.started_at != started_at {
            return Err("恢复记录已变更，请刷新后重试".into());
        }
        recovery::clear(&state.data_dir).map_err(|error| format!("无法删除恢复快照：{error}"))?;
    }
    let _ = app.emit("recovery:updated", ());
    Ok(true)
}

#[tauri::command]
fn get_app_info(state: State<AppState>) -> AppInfo {
    AppInfo {
        mode: state.environment.name().into(),
        version: env!("CARGO_PKG_VERSION").into(),
        platform: std::env::consts::OS.into(),
    }
}

#[tauri::command]
fn get_posture_status(state: State<AppState>) -> posture::PostureRuntimeStatus {
    state.posture.runtime_status()
}

#[tauri::command]
async fn download_posture_model(app: tauri::AppHandle) -> Result<posture::PostureRuntimeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state.posture.prepare_model()
    })
    .await
    .map_err(|e| format!("模型准备任务异常: {e}"))?
}

#[tauri::command]
async fn probe_posture_pose(app: tauri::AppHandle) -> Result<posture::PosturePoseSample, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        state.posture.probe_pose_once()
    })
    .await
    .map_err(|e| format!("坐姿采样任务异常: {e}"))?
}

#[tauri::command]
fn start_posture_preview(
    state: State<AppState>,
    duration_secs: Option<u64>,
) -> Result<posture::PosturePreviewSnapshot, String> {
    state.posture.start_preview(duration_secs.unwrap_or(60))
}

#[tauri::command]
fn stop_posture_preview(state: State<AppState>) -> posture::PosturePreviewSnapshot {
    state.posture.stop_preview()
}

#[tauri::command]
fn get_posture_preview(state: State<AppState>) -> posture::PosturePreviewSnapshot {
    state.posture.preview_snapshot()
}

#[tauri::command]
async fn calibrate_posture_baseline(app: tauri::AppHandle) -> Result<posture::PostureRuntimeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let conn = state.store.lock().unwrap();
        let connection = conn
            .as_ref()
            .ok_or_else(|| "本地数据库未打开，无法保存坐姿基准".to_string())?;
        state.posture.calibrate_and_save(connection)
    })
    .await
    .map_err(|e| format!("坐姿定标任务异常: {e}"))?
}

#[tauri::command]
fn clear_posture_baseline(state: State<AppState>) -> Result<posture::PostureRuntimeStatus, String> {
    {
        let conn = state.store.lock().unwrap();
        if let Some(c) = conn.as_ref() {
            store::delete_kv(c, posture::BASELINE_KV_KEY)?;
        }
    }
    state.posture.set_baseline(None);
    Ok(state.posture.runtime_status())
}

#[tauri::command]
fn snooze_posture(app: tauri::AppHandle, state: State<AppState>, minutes: u64) -> DesktopState {
    let _ = state.posture.snooze(minutes);
    sync_timer_height(&app, &state);
    emit_desktop_state(&app, &state);
    build_desktop_state(&state)
}

#[tauri::command]
async fn check_app_update(app: tauri::AppHandle) -> Result<updater::AppUpdateInfo, String> {
    let environment = app.state::<AppState>().environment;
    tauri::async_runtime::spawn_blocking(move || updater::check_for_update(environment))
        .await
        .map_err(|e| format!("检查更新任务异常: {e}"))?
}

#[tauri::command]
async fn install_app_update(
    app: tauri::AppHandle,
    asset_name: String,
    asset_url: String,
    sha256_url: String,
) -> Result<updater::AppUpdateInstallResult, String> {
    let (data_dir, environment) = {
        let state = app.state::<AppState>();
        (state.data_dir.clone(), state.environment)
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        updater::download_and_install_update(environment, &data_dir, &asset_name, &asset_url, &sha256_url)
    })
    .await
    .map_err(|e| format!("安装更新任务异常: {e}"))??;

    if result.relaunched {
        let app_handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            quit_application(&app_handle);
        });
    }
    Ok(result)
}

fn main() {
    if std::env::var_os("GDK_BACKEND").is_none() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    let mut context = tauri::generate_context!();
    let environment = environment::Environment::configure(&mut context);
    let shortcut_plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                if let Some(state) = app.try_state::<AppState>() {
                    let next = { !state.runtime.lock().unwrap().ghost };
                    apply_timer_ghost(app, &state, next);
                    emit_desktop_state(app, &state);
                }
                let _ = app.emit("ghost:toggle", ());
            }
        })
        .build();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(state) = app.try_state::<AppState>() {
                place_desktop_widgets(app, &state, false);
            }
        }))
        .plugin(shortcut_plugin)
        .setup(move |app| {
            let data_dir = environment.data_dir();
            let database_path = data_dir.join(environment.database);
            let connection = store::open_store(&database_path)
                .map_err(|error| error.to_string())?;
            let layout = load_layout(&data_dir);
            let config = load_config(&data_dir);
            let mut initial_theme = wallpaper::sample_desktop_theme();
            initial_theme.fingerprint = wallpaper::wallpaper_fingerprint();

            let timelapse_mgr = timelapse::TimelapseManager::load(&data_dir);
            let posture_baseline = store::get_kv(&connection, posture::BASELINE_KV_KEY)
                .ok()
                .flatten()
                .and_then(|json| serde_json::from_str::<posture::PostureBaseline>(&json).ok());
            let posture_mgr = posture::PostureManager::new(&data_dir, posture_baseline);
            let sync_mgr = sync::SyncManager::load(&data_dir, environment.kind);
            sync::warm_proxy_resolver();

            app.manage(AppState {
                telemetry: Mutex::new(Telemetry::new()),
                focus_transition: Mutex::new(()),
                video_encoder: Mutex::new(()),
                environment: environment.kind,
                runtime: Mutex::new(SessionRuntime {
                    config,
                    ..SessionRuntime::default()
                }),
                adaptive_theme: Mutex::new(initial_theme),
                timelapse: Mutex::new(timelapse_mgr),
                posture: posture_mgr,
                sync: Mutex::new(sync_mgr),
                sync_job: Mutex::new(()),
                database_path,
                store: Mutex::new(Some(connection)),
                layout: Mutex::new(layout),
                drag: Mutex::new(None),
                last_state_save: Mutex::new(None),
                hook_started: AtomicBool::new(false),
                exiting: AtomicBool::new(false),
                data_dir,
            });

            {
                let state = app.state::<AppState>();
                place_desktop_widgets(app.handle(), &state, false);
            }

            if let Err(error) = app.global_shortcut().register(environment.ghost_shortcut) {
                eprintln!("global shortcut registration failed: {error}");
            }

            let show = MenuItem::with_id(app, "show", "打开完整界面", true, None::<&str>)?;
            let hide = MenuItem::with_id(app, "hide", "收起完整界面", true, None::<&str>)?;
            let ghost = MenuItem::with_id(
                app,
                "ghost",
                format!("切换计时器穿透 ({})", environment.ghost_shortcut),
                true,
                None::<&str>,
            )?;
            let reset = MenuItem::with_id(app, "reset", "重置右侧组件位置", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出澄镜专注", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &hide, &ghost, &reset, &quit])?;
            let tray = TrayIconBuilder::new()
                .icon(
                    app.default_window_icon()
                        .cloned()
                        .ok_or_else(|| "missing app icon".to_string())?,
                )
                .tooltip(format!("澄镜专注 · {}", environment.product_name))
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            let _ = open_main(app.clone(), state, Some("dashboard".into()));
                        }
                    }
                    "hide" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            let _ = hide_main(app.clone(), state);
                        }
                    }
                    "ghost" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            let next = { !state.runtime.lock().unwrap().ghost };
                            apply_timer_ghost(app, &state, next);
                            emit_desktop_state(app, &state);
                        }
                    }
                    "reset" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            place_desktop_widgets(app, &state, true);
                        }
                    }
                    "quit" => {
                        quit_application(app);
                    }
                    _ => {}
                })
                .build(app)?;
            std::mem::forget(tray);

            start_ticker(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                    if let Some(state) = app.try_state::<AppState>() {
                        record_window_layout(app, &state, window.label(), false);
                    }
                }
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    quit_application(app);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_minimize,
            window_close,
            quit_app,
            window_toggle_pin,
            window_toggle_maximize,
            window_drag_start,
            window_drag_move,
            window_drag_end,
            open_main,
            hide_main,
            reset_widget_layout,
            get_desktop_state,
            set_focus_config,
            start_focus,
            toggle_pause,
            finish_focus,
            cancel_focus,
            start_rest,
            finish_rest,
            shuffle_rest_routine,
            set_rest_routine,
            snooze_drift,
            snooze_posture,
            get_posture_status,
            download_posture_model,
            probe_posture_pose,
            start_posture_preview,
            stop_posture_preview,
            get_posture_preview,
            calibrate_posture_baseline,
            clear_posture_baseline,
            set_timer_expanded,
            set_ghost,
            clear_latest_finished,
            notify_settings_changed,
            get_desktop_theme,
            refresh_desktop_theme,
            set_click_through,
            start_telemetry,
            pause_telemetry,
            resume_telemetry,
            snapshot_telemetry,
            stop_telemetry,
            list_sessions,
            save_session,
            list_todos,
            upsert_todo,
            delete_todo,
            get_timelapse_status,
            get_timelapse_config,
            set_timelapse_config,
            get_timelapse_video,
            delete_timelapse_video,
            open_timelapse_folder,
            get_sync_config,
            update_sync_config,
            start_dropbox_auth,
            finish_dropbox_auth,
            sync_now,
            migrate_dropbox_folder,
            open_external_url,
            check_app_update,
            install_app_update,
            get_recovery,
            save_recovery,
            clear_recovery,
            get_app_info,
        ])
        .run(context)
        .expect("error while running LuminaDesk");
}

#[cfg(test)]
mod tests {
    use super::{compute_orbit_step, should_emit_focus_tick, should_emit_rest_tick};

    #[test]
    fn focus_ticker_throttles_duplicate_subsecond_ticks_and_keeps_alerts_immediate() {
        assert!(should_emit_focus_tick(None, None, None, None, 0, false, false, false));
        assert!(!should_emit_focus_tick(
            Some(0),
            Some(false),
            Some(false),
            Some(false),
            0,
            false,
            false,
            false
        ));
        assert!(should_emit_focus_tick(
            Some(0),
            Some(false),
            Some(false),
            Some(false),
            1,
            false,
            false,
            false
        ));
        assert!(should_emit_focus_tick(
            Some(1),
            Some(false),
            Some(false),
            Some(false),
            1,
            true,
            false,
            false
        ));
        assert!(should_emit_focus_tick(
            Some(1),
            Some(false),
            Some(false),
            Some(false),
            1,
            false,
            true,
            false
        ));
        assert!(should_emit_focus_tick(
            Some(1),
            Some(false),
            Some(false),
            Some(false),
            1,
            false,
            false,
            true
        ));
    }

    #[test]
    fn rest_ticker_throttles_duplicate_subsecond_and_paused_ticks() {
        assert!(should_emit_rest_tick(None, None, 0, false));
        assert!(!should_emit_rest_tick(Some(0), Some(false), 0, false));
        assert!(should_emit_rest_tick(Some(0), Some(false), 1, false));
        assert!(should_emit_rest_tick(Some(1), Some(false), 1, true));
        assert!(!should_emit_rest_tick(Some(1), Some(true), 1, true));
        assert!(should_emit_rest_tick(Some(1), Some(true), 1, false));
    }

    #[test]
    fn orbit_step_computes_resonance_and_pause_deterministically() {
        let mut ticks = 0;
        assert_eq!(compute_orbit_step(150, 250, 0, "writing", true, &mut ticks), 0.0);
        let passive = compute_orbit_step(0, 0, 0, "reading", false, &mut ticks);
        assert!((passive - 0.024).abs() < 1e-9);
        assert_eq!(ticks, 0);
        let before = compute_orbit_step(120, 300, 0, "writing", false, &mut ticks);
        assert_eq!(ticks, 1);
        ticks = 19;
        let boosted = compute_orbit_step(120, 300, 0, "writing", false, &mut ticks);
        assert_eq!(ticks, 20);
        assert!((boosted / before - 1.15).abs() < 1e-6);
    }
}
