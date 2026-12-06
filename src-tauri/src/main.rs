#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod store;
mod telemetry;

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WidgetState {
    active: bool,
    paused: bool,
    elapsed_sec: u64,
    kpm: u64,
    cpm: u64,
    net_input: u64,
    scene: String,
    planned_sec: u64,
    curve: Vec<f64>,
}

#[derive(Clone)]
struct DragState {
    start_x: f64,
    start_y: f64,
    window_x: i32,
    window_y: i32,
    scale: f64,
}

struct CompactState {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    on_top: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WindowLayout {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

struct AppState {
    telemetry: Mutex<Telemetry>,
    store: Mutex<Option<Connection>>,
    meta: Mutex<Option<SessionMeta>>,
    drag: Mutex<Option<DragState>>,
    compact: Mutex<Option<CompactState>>,
    last_state_save: Mutex<Option<Instant>>,
    hook_started: AtomicBool,
    data_dir: PathBuf,
}

fn lumina_data_dir() -> PathBuf {
    if let Some(config) = std::env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(config).join("LuminaDesk");
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home).join(".config").join("LuminaDesk");
    }
    PathBuf::from("LuminaDesk")
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn window_layout_path(state: &AppState) -> PathBuf {
    state.data_dir.join("window-state-tauri.json")
}

fn save_current_window_state(app: &tauri::AppHandle, state: &AppState, force: bool) {
    if state.compact.lock().unwrap().is_some() {
        return;
    }
    if !force {
        let mut last = state.last_state_save.lock().unwrap();
        if let Some(at) = *last {
            if at.elapsed() < Duration::from_millis(350) {
                return;
            }
        }
        *last = Some(Instant::now());
    }
    let Ok(window) = main_window(app) else {
        return;
    };
    let position = window
        .inner_position()
        .or_else(|_| window.outer_position())
        .unwrap_or(PhysicalPosition::new(0, 0));
    let size = window
        .inner_size()
        .or_else(|_| window.outer_size())
        .unwrap_or(PhysicalSize::new(1120, 860));
    if size.width < 640 || size.height < 480 {
        return;
    }
    let layout = WindowLayout {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().unwrap_or(false),
    };
    if let Ok(payload) = serde_json::to_string(&layout) {
        let _ = fs::write(window_layout_path(state), payload);
    }
}

fn restore_window_state(window: &WebviewWindow, state: &AppState) {
    let Ok(text) = fs::read_to_string(window_layout_path(state)) else {
        return;
    };
    let Ok(layout) = serde_json::from_str::<WindowLayout>(&text) else {
        return;
    };
    if layout.width < 640 || layout.height < 480 || layout.width > 5000 || layout.height > 3500 {
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(120));
        let _ = window.set_size(PhysicalSize::new(layout.width, layout.height));
        let _ = window.set_position(PhysicalPosition::new(layout.x, layout.y));
        if layout.maximized {
            let _ = window.maximize();
        }
    });
}

fn main_window(app: &tauri::AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())
}

fn recovery_path(state: &AppState) -> PathBuf {
    state.data_dir.join("session-recovery.json")
}

fn write_recovery(state: &AppState) {
    let (active, summary, started_at) = {
        let telemetry = state.telemetry.lock().unwrap();
        (
            telemetry.active(),
            telemetry.build_summary(),
            telemetry.started_ms().unwrap_or_else(now_ms),
        )
    };
    if !active {
        return;
    }
    let meta = state
        .meta
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_default();
    let payload = serde_json::json!({
        "version": 1,
        "startedAt": started_at,
        "updatedAt": now_ms(),
        "meta": meta,
        "summary": summary,
    });
    let _ = fs::write(recovery_path(state), payload.to_string());
}

fn clear_recovery_file(state: &AppState) {
    let _ = fs::remove_file(recovery_path(state));
}

fn read_recovery(state: &AppState) -> Option<serde_json::Value> {
    let text = fs::read_to_string(recovery_path(state)).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let updated = value.get("updatedAt")?.as_u64()? as u128;
    if now_ms().saturating_sub(updated) > 12 * 60 * 60 * 1000 {
        clear_recovery_file(state);
        return None;
    }
    let elapsed = value
        .get("summary")
        .and_then(|summary| summary.get("elapsedSec"))
        .and_then(|elapsed| elapsed.as_u64())
        .unwrap_or(0);
    if elapsed < 60 {
        clear_recovery_file(state);
        return None;
    }
    Some(value)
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

fn start_ticker(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut ticks = 0u64;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let Some(state) = app.try_state::<AppState>() else {
                continue;
            };
            let snapshot = state.telemetry.lock().unwrap().snapshot();
            if !snapshot.active {
                ticks = 0;
                continue;
            }
            let _ = app.emit("telemetry:tick", &snapshot);
            ticks += 1;
            if ticks % 30 == 0 {
                write_recovery(&state);
            }
        }
    });
}

#[tauri::command]
fn window_minimize(app: tauri::AppHandle) -> Result<(), String> {
    main_window(&app)?.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_close(app: tauri::AppHandle) -> Result<(), String> {
    main_window(&app)?.close().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_toggle_pin(app: tauri::AppHandle) -> Result<bool, String> {
    let window = main_window(&app)?;
    let next = !window.is_always_on_top().map_err(|error| error.to_string())?;
    window
        .set_always_on_top(next)
        .map_err(|error| error.to_string())?;
    Ok(next)
}

#[tauri::command]
fn window_toggle_maximize(app: tauri::AppHandle) -> Result<bool, String> {
    let window = main_window(&app)?;
    let maximized = window.is_maximized().map_err(|error| error.to_string())?;
    if maximized {
        window.unmaximize().map_err(|error| error.to_string())?;
    } else {
        window.maximize().map_err(|error| error.to_string())?;
    }
    Ok(!maximized)
}

#[tauri::command]
fn window_drag_start(app: tauri::AppHandle, state: State<AppState>, x: f64, y: f64) -> Result<(), String> {
    let window = main_window(&app)?;
    let position = window.inner_position().map_err(|error| error.to_string())?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    *state.drag.lock().unwrap() = Some(DragState {
        start_x: x,
        start_y: y,
        window_x: position.x,
        window_y: position.y,
        scale,
    });
    Ok(())
}

#[tauri::command]
fn window_drag_move(app: tauri::AppHandle, state: State<AppState>, x: f64, y: f64) -> Result<(), String> {
    let Some(drag) = state.drag.lock().unwrap().clone() else {
        return Ok(());
    };
    let window = main_window(&app)?;
    let next_x = drag.window_x + ((x - drag.start_x) * drag.scale).round() as i32;
    let next_y = drag.window_y + ((y - drag.start_y) * drag.scale).round() as i32;
    window
        .set_position(PhysicalPosition::new(next_x, next_y))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn window_drag_end(app: tauri::AppHandle, state: State<AppState>) -> Result<(), String> {
    *state.drag.lock().unwrap() = None;
    let window = main_window(&app)?;
    let Ok(Some(monitor)) = window.current_monitor() else {
        return Ok(());
    };
    let scale = monitor.scale_factor();
    let position = window.inner_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let margin = (24.0 * scale) as i32;
    let left = monitor.position().x;
    let top = monitor.position().y;
    let right = left + monitor.size().width as i32;
    let bottom = top + monitor.size().height as i32;
    let mut x = position.x;
    let mut y = position.y;
    if x <= left + margin {
        x = left;
    } else if x + size.width as i32 >= right - margin {
        x = right - size.width as i32;
    }
    if y <= top + margin {
        y = top;
    } else if y + size.height as i32 >= bottom - margin {
        y = bottom - size.height as i32;
    }
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn enter_compact(app: tauri::AppHandle, state: State<AppState>) -> Result<(), String> {
    let window = main_window(&app)?;
    if state.compact.lock().unwrap().is_some() {
        return Ok(());
    }
    save_current_window_state(&app, &state, true);
    let position = window.inner_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let on_top = window.is_always_on_top().map_err(|error| error.to_string())?;
    *state.compact.lock().unwrap() = Some(CompactState {
        position,
        size,
        on_top,
    });
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "no monitor".to_string())?;
    let scale = monitor.scale_factor();
    let width = (520.0 * scale) as i32;
    let height = (240.0 * scale) as i32;
    let margin = (24.0 * scale) as i32;
    let x = monitor.position().x + monitor.size().width as i32 - width - margin;
    let y = monitor.position().y + monitor.size().height as i32 - height - margin;
    let _ = window.unmaximize();
    let _ = window.set_resizable(true);
    window
        .set_size(PhysicalSize::new(width as u32, height as u32))
        .map_err(|error| error.to_string())?;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())?;
    window
        .set_always_on_top(true)
        .map_err(|error| error.to_string())?;
    window
        .set_skip_taskbar(true)
        .map_err(|error| error.to_string())?;
    let resize_window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(180));
        let _ = resize_window.set_size(PhysicalSize::new(width as u32, height as u32));
        let _ = resize_window.set_position(PhysicalPosition::new(x, y));
    });
    Ok(())
}

#[tauri::command]
fn exit_compact(app: tauri::AppHandle, state: State<AppState>) -> Result<(), String> {
    let window = main_window(&app)?;
    let Some(compact) = state.compact.lock().unwrap().take() else {
        return Ok(());
    };
    window
        .set_skip_taskbar(false)
        .map_err(|error| error.to_string())?;
    window
        .set_always_on_top(compact.on_top)
        .map_err(|error| error.to_string())?;
    let _ = window.set_resizable(true);
    window
        .set_size(PhysicalSize::new(compact.size.width, compact.size.height))
        .map_err(|error| error.to_string())?;
    window
        .set_position(compact.position)
        .map_err(|error| error.to_string())?;
    let resize_window = window.clone();
    let resize_app = app.clone();
    let size = PhysicalSize::new(compact.size.width, compact.size.height);
    let position = compact.position;
    std::thread::spawn(move || {
        for delay in [180u64, 600, 1200] {
            std::thread::sleep(Duration::from_millis(delay));
            let _ = resize_window.set_size(size);
            let _ = resize_window.set_position(position);
        }
        if let Some(state) = resize_app.try_state::<AppState>() {
            save_current_window_state(&resize_app, &state, true);
        }
    });
    Ok(())
}

#[tauri::command]
fn set_compact_expanded(app: tauri::AppHandle, expanded: bool) -> Result<(), String> {
    let window = main_window(&app)?;
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let position = window.inner_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let height = if expanded { 560.0 } else { 240.0 };
    let new_height = (height * scale) as i32;
    window
        .set_size(PhysicalSize::new((520.0 * scale) as u32, new_height as u32))
        .map_err(|error| error.to_string())?;
    window
        .set_position(PhysicalPosition::new(
            position.x,
            position.y + size.height as i32 - new_height,
        ))
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn set_click_through(app: tauri::AppHandle, active: bool) -> Result<(), String> {
    main_window(&app)?
        .set_ignore_cursor_events(active)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn start_telemetry(
    app: tauri::AppHandle,
    state: State<AppState>,
    meta: SessionMeta,
) -> StartResult {
    *state.meta.lock().unwrap() = Some(meta);
    clear_recovery_file(&state);
    ensure_hook(&app);
    let snapshot = state.telemetry.lock().unwrap().start();
    StartResult { ok: true, snapshot }
}

#[tauri::command]
fn pause_telemetry(state: State<AppState>) -> Snapshot {
    state.telemetry.lock().unwrap().pause()
}

#[tauri::command]
fn resume_telemetry(state: State<AppState>) -> Snapshot {
    state.telemetry.lock().unwrap().resume()
}

#[tauri::command]
fn snapshot_telemetry(state: State<AppState>) -> Snapshot {
    state.telemetry.lock().unwrap().snapshot()
}

#[tauri::command]
fn stop_telemetry(state: State<AppState>) -> Summary {
    let summary = state.telemetry.lock().unwrap().stop();
    clear_recovery_file(&state);
    *state.meta.lock().unwrap() = None;
    summary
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
fn save_session(state: State<AppState>, session: store::Session) -> Result<bool, String> {
    let connection = state.store.lock().unwrap();
    if let Some(connection) = connection.as_ref() {
        store::save_session(connection, &session)?;
    }
    Ok(true)
}

#[tauri::command]
fn get_recovery(state: State<AppState>) -> Option<serde_json::Value> {
    read_recovery(&state)
}

#[tauri::command]
fn clear_recovery(state: State<AppState>) -> bool {
    clear_recovery_file(&state);
    true
}

#[tauri::command]
fn get_widget_state(state: State<AppState>) -> WidgetState {
    let telemetry = state.telemetry.lock().unwrap();
    let snapshot = telemetry.snapshot();
    let summary = telemetry.build_summary();
    let meta = state.meta.lock().unwrap().clone().unwrap_or_default();
    WidgetState {
        active: snapshot.active,
        paused: snapshot.paused,
        elapsed_sec: snapshot.elapsed_sec,
        kpm: snapshot.kpm,
        cpm: snapshot.cpm,
        net_input: summary.net_input,
        scene: meta.scene,
        planned_sec: meta.planned_sec,
        curve: summary.curve,
    }
}

#[tauri::command]
fn open_main(app: tauri::AppHandle) -> Result<(), String> {
    let window = main_window(&app)?;
    window.show().map_err(|error| error.to_string())?;
    let _ = window.unminimize();
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
fn hide_main(app: tauri::AppHandle) -> Result<(), String> {
    main_window(&app)?.hide().map_err(|error| error.to_string())
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        mode: "production".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        platform: std::env::consts::OS.into(),
    }
}

fn main() {
    if std::env::var_os("GDK_BACKEND").is_none() {
        std::env::set_var("GDK_BACKEND", "x11");
    }
    let shortcut_plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let _ = app.emit("ghost:toggle", ());
            }
        })
        .build();

    tauri::Builder::default()
        .plugin(shortcut_plugin)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let data_dir = lumina_data_dir();
            fs::create_dir_all(&data_dir).map_err(|error| error.to_string())?;
            let connection = store::open_store(&data_dir.join("luminadesk.sqlite"))
                .map_err(|error| error.to_string())?;
            app.manage(AppState {
                telemetry: Mutex::new(Telemetry::new()),
                store: Mutex::new(Some(connection)),
                meta: Mutex::new(None),
                drag: Mutex::new(None),
                compact: Mutex::new(None),
                last_state_save: Mutex::new(None),
                hook_started: AtomicBool::new(false),
                data_dir,
            });
            if let Some(window) = app.get_webview_window("main") {
                let state = app.state::<AppState>();
                restore_window_state(&window, &state);
            }
            if let Some(widget) = app.get_webview_window("widget") {
                let _ = widget.set_always_on_bottom(true);
                let _ = widget.set_skip_taskbar(true);
                let _ = widget.set_position(PhysicalPosition::new(24, 24));
                let widget_to_place = widget.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(350));
                    let _ = widget_to_place.set_always_on_bottom(true);
                    let _ = widget_to_place.set_position(PhysicalPosition::new(24, 24));
                });
            }
            if let Err(error) = app.global_shortcut().register("Alt+Shift+G") {
                eprintln!("global shortcut registration failed: {error}");
            }

            let show = MenuItem::with_id(app, "show", "显示", true, None::<&str>)?;
            let hide = MenuItem::with_id(app, "hide", "隐藏", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &hide, &quit])?;
            let tray = TrayIconBuilder::new()
                .icon(
                    app.default_window_icon()
                        .cloned()
                        .ok_or_else(|| "missing app icon".to_string())?,
                )
                .tooltip("澄镜专注 · LuminaDesk")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "hide" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.hide();
                        }
                    }
                    "quit" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            save_current_window_state(app, &state, true);
                            write_recovery(&state);
                        }
                        app.exit(0);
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
                        save_current_window_state(app, &state, false);
                    }
                }
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if let Some(state) = app.try_state::<AppState>() {
                        save_current_window_state(app, &state, true);
                        let has_widget = app.get_webview_window("widget").is_some();
                        if has_widget {
                            api.prevent_close();
                            let _ = window.hide();
                        } else if state.telemetry.lock().unwrap().active() {
                            write_recovery(&state);
                        } else {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            window_minimize,
            window_close,
            window_toggle_pin,
            window_toggle_maximize,
            window_drag_start,
            window_drag_move,
            window_drag_end,
            enter_compact,
            exit_compact,
            set_compact_expanded,
            set_click_through,
            start_telemetry,
            pause_telemetry,
            resume_telemetry,
            snapshot_telemetry,
            stop_telemetry,
            list_sessions,
            save_session,
            get_recovery,
            clear_recovery,
            get_widget_state,
            open_main,
            hide_main,
            get_app_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LuminaDesk");
}
