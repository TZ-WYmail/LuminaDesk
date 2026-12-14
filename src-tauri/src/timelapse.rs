use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DEFAULT_INTERVAL_SEC: u64 = 30;
const DEFAULT_MAX_STORAGE_MB: u64 = 2048;

fn default_true() -> bool {
    true
}

fn default_interval_sec() -> u64 {
    DEFAULT_INTERVAL_SEC
}

fn default_max_storage_mb() -> u64 {
    DEFAULT_MAX_STORAGE_MB
}

fn default_blacklist() -> Vec<String> {
    vec![
        "1Password".into(),
        "Bitwarden".into(),
        "KeePass".into(),
        "密码".into(),
        "银行".into(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelapseConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_interval_sec")]
    pub interval_sec: u64,
    #[serde(default = "default_blacklist")]
    pub blacklist: Vec<String>,
    #[serde(default = "default_max_storage_mb")]
    pub max_storage_mb: u64,
}

impl Default for TimelapseConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            interval_sec: DEFAULT_INTERVAL_SEC,
            blacklist: default_blacklist(),
            max_storage_mb: DEFAULT_MAX_STORAGE_MB,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelapseStatus {
    pub enabled: bool,
    pub recording: bool,
    pub paused: bool,
    pub captured_frames: u64,
    pub interval_sec: u64,
    pub backend: String,
    pub storage_bytes: u64,
    pub clip_count: usize,
    pub status_note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelapseVideoPayload {
    pub session_id: String,
    pub frames: i64,
    pub interval_sec: i64,
    pub duration_sec: f64,
    pub size_bytes: u64,
    pub file_path: String,
    pub video_data_url: String,
    pub poster_data_url: Option<String>,
}

const WAYLAND_CAPTURE_PY: &str = r#"#!/usr/bin/env python3
import json
import os
import signal
import subprocess
import sys
import traceback

WORK_DIR = sys.argv[1]
TOKEN_PATH = sys.argv[2]
INTERVAL = max(5, int(sys.argv[3]))
BLACKLIST = [item.lower() for item in json.loads(sys.argv[4]) if item.strip()]
PARENT_PID = os.getppid()

STATUS_FILE = os.path.join(WORK_DIR, "status.json")
PAUSED_FILE = os.path.join(WORK_DIR, ".paused")
STOP_FILE = os.path.join(WORK_DIR, ".stop")

frame_index = 0
req_counter = 0
capture_inflight = False
used_restore_token = False
retried_without_token = False
pipeline = None
gate = None
sink = None
loop = None
bus = None
sender_name = ""
screencast = None
session_handle = None


def write_status(state, note=""):
    try:
        tmp = STATUS_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "state": state,
                    "frames": frame_index,
                    "backend": "wayland-portal",
                    "note": note,
                },
                f,
                ensure_ascii=False,
            )
        os.replace(tmp, STATUS_FILE)
    except Exception:
        pass


def check_dependencies():
    missing_pkgs = []
    try:
        import dbus  # noqa: F401
        from dbus.mainloop.glib import DBusGMainLoop  # noqa: F401
    except Exception:
        missing_pkgs.append("python3-dbus")
    try:
        import gi
        gi.require_version("Gst", "1.0")
        from gi.repository import GLib, Gst  # noqa: F401
    except Exception:
        missing_pkgs.extend(["python3-gi", "gir1.2-gstreamer-1.0"])
        return missing_pkgs

    Gst.init(None)
    element_pkg = {
        "pipewiresrc": "gstreamer1.0-pipewire",
        "valve": "gstreamer1.0-plugins-bad",
        "videoscale": "gstreamer1.0-plugins-base",
        "videoconvert": "gstreamer1.0-plugins-base",
        "jpegenc": "gstreamer1.0-plugins-good",
        "appsink": "gstreamer1.0-plugins-base",
    }
    for elem, pkg in element_pkg.items():
        if Gst.ElementFactory.find(elem) is None and pkg not in missing_pkgs:
            missing_pkgs.append(pkg)
    return missing_pkgs


def log_err(msg):
    try:
        sys.stderr.write(msg.rstrip() + "\n")
        sys.stderr.flush()
    except Exception:
        pass


missing = check_dependencies()
if missing:
    hint = "缺少延时摄影依赖，请安装: sudo apt install " + " ".join(dict.fromkeys(missing))
    log_err(hint)
    write_status("error", hint)
    sys.exit(2)

import dbus  # noqa: E402
from dbus.mainloop.glib import DBusGMainLoop  # noqa: E402
import gi  # noqa: E402

gi.require_version("Gst", "1.0")
from gi.repository import GLib, Gst  # noqa: E402

Gst.init(None)
DBusGMainLoop(set_as_default=True)
loop = GLib.MainLoop()


def active_window_blacklisted():
    if not BLACKLIST:
        return False
    try:
        root = subprocess.run(
            ["xprop", "-root", "_NET_ACTIVE_WINDOW"],
            capture_output=True,
            text=True,
            timeout=0.5,
        )
        parts = root.stdout.strip().split()
        if not parts or parts[-1] == "0x0":
            return False
        win_id = parts[-1]
        info = subprocess.run(
            ["xprop", "-id", win_id, "WM_NAME", "_NET_WM_NAME", "WM_CLASS"],
            capture_output=True,
            text=True,
            timeout=0.5,
        )
        lower = info.stdout.lower()
        return any(word in lower for word in BLACKLIST)
    except Exception:
        return False


def clear_restore_token():
    try:
        if os.path.exists(TOKEN_PATH):
            os.remove(TOKEN_PATH)
    except Exception:
        pass


def check_bus_error():
    if pipeline is None:
        return False
    gst_bus = pipeline.get_bus()
    if gst_bus is None:
        return False
    msg = gst_bus.pop_filtered(Gst.MessageType.ERROR)
    if msg is None:
        return False
    err, debug = msg.parse_error()
    detail = f"视频流错误: {err.message}"
    if debug:
        log_err(f"{detail} | {debug}")
    else:
        log_err(detail)
    write_status("error", detail)
    shutdown()
    return True


def save_jpeg_sample(sample):
    global frame_index
    buf = sample.get_buffer()
    if buf is None:
        return
    ok, mapinfo = buf.map(Gst.MapFlags.READ)
    if not ok:
        return
    try:
        data = bytes(mapinfo.data)
    finally:
        buf.unmap(mapinfo)

    if len(data) < 4 or data[:2] != b"\xff\xd8":
        write_status("recording", "抓帧返回无效 JPEG 数据，已跳过")
        return

    frame_index += 1
    out_path = os.path.join(WORK_DIR, f"frame-{frame_index:05d}.jpg")
    tmp_path = out_path + ".tmp"
    try:
        with open(tmp_path, "wb") as f:
            f.write(data)
        os.replace(tmp_path, out_path)
        write_status("recording", "")
    except Exception as exc:
        frame_index -= 1
        note = f"帧写入失败: {exc}"
        log_err(note)
        write_status("recording", note)


def close_gate():
    global capture_inflight
    capture_inflight = False
    if gate is not None:
        try:
            gate.set_property("drop", True)
        except Exception:
            pass


def capture_once():
    global capture_inflight
    if os.path.exists(STOP_FILE) or os.getppid() != PARENT_PID:
        shutdown()
        return False
    if check_bus_error():
        return False
    if os.path.exists(PAUSED_FILE) or sink is None or gate is None or capture_inflight:
        return True
    if active_window_blacklisted():
        write_status("recording", "检测到隐私黑名单窗口，已自动跳过本帧")
        return True

    # Open the valve strictly long enough to grab one JPEG frame so idle CPU stays near 0%.
    capture_inflight = True
    attempts = [0]
    gate.set_property("drop", False)

    def poll_one():
        if os.path.exists(STOP_FILE) or os.getppid() != PARENT_PID or sink is None:
            close_gate()
            shutdown()
            return False
        if check_bus_error():
            close_gate()
            return False
        attempts[0] += 1
        sample = sink.emit("try-pull-sample", 0)
        if sample is not None:
            close_gate()
            save_jpeg_sample(sample)
            return False
        if attempts[0] >= 30:
            close_gate()
            if frame_index == 0:
                write_status("recording", "等待桌面画面输出（请确认屏幕共享授权有效）")
            return False
        return True

    GLib.timeout_add(100, poll_one)
    return True


def shutdown(*_args):
    global pipeline, gate, sink
    close_gate()
    if pipeline is not None:
        try:
            pipeline.set_state(Gst.State.NULL)
        except Exception:
            pass
        pipeline = None
    gate = None
    sink = None
    if loop is not None and loop.is_running():
        loop.quit()


def next_token():
    global req_counter
    req_counter += 1
    return f"lumina_{os.getpid()}_{req_counter}"


def watch_request(token, handler):
    req_path = f"/org/freedesktop/portal/desktop/request/{sender_name}/{token}"
    bus.add_signal_receiver(
        handler,
        signal_name="Response",
        dbus_interface="org.freedesktop.portal.Request",
        path=req_path,
    )


def on_start_response(response, results):
    global pipeline, gate, sink, retried_without_token
    try:
        code = int(response)
        if code != 0:
            if used_restore_token and not retried_without_token and code != 1:
                retried_without_token = True
                clear_restore_token()
                write_status("authorizing", "屏幕共享凭证已失效，正在重新申请授权…")
                start_portal_session(allow_token=False)
                return
            if code == 1:
                write_status("denied", "桌面共享未授权，本次未录制延时摄影")
            else:
                if used_restore_token:
                    clear_restore_token()
                write_status("error", f"ScreenCast 启动失败 (portal code={code})")
            shutdown()
            return
        restore_token = str(results.get("restore_token", ""))
        if restore_token:
            try:
                with open(TOKEN_PATH, "w", encoding="utf-8") as f:
                    f.write(restore_token)
            except Exception:
                pass
        streams = results.get("streams", [])
        if not streams:
            write_status("error", "未获取到桌面视频流")
            shutdown()
            return
        node_id = int(streams[0][0])
        fd_obj = screencast.OpenPipeWireRemote(session_handle, dbus.Dictionary({}, signature="sv"))
        fd = fd_obj.take()
        # Use native GStreamer jpegenc + async=false to avoid GdkPixbuf/glycin Rgba8 bugs and preroll stalls.
        desc = (
            f"pipewiresrc fd={fd} path={node_id} do-timestamp=true ! "
            "valve name=gate drop=true ! "
            "videoscale ! video/x-raw,width=1280,pixel-aspect-ratio=1/1 ! "
            "videoconvert ! video/x-raw,format=I420 ! "
            "jpegenc quality=82 ! "
            "appsink name=sink max-buffers=1 drop=true sync=false async=false emit-signals=false"
        )
        pipeline = Gst.parse_launch(desc)
        gate = pipeline.get_by_name("gate")
        sink = pipeline.get_by_name("sink")
        ret = pipeline.set_state(Gst.State.PLAYING)
        if ret == Gst.StateChangeReturn.FAILURE:
            write_status("error", "GStreamer 管道启动失败，请检查 gstreamer1.0-pipewire")
            shutdown()
            return
        write_status("recording", "")
        GLib.timeout_add(1200, lambda: (capture_once(), False)[1])
        GLib.timeout_add_seconds(INTERVAL, capture_once)
    except Exception as exc:
        log_err(traceback.format_exc())
        write_status("error", f"启动延时摄影采集失败: {exc}")
        shutdown()


def on_select_response(response, _results):
    global retried_without_token
    try:
        code = int(response)
        if code != 0:
            if used_restore_token and not retried_without_token and code != 1:
                retried_without_token = True
                clear_restore_token()
                write_status("authorizing", "屏幕共享凭证已失效，正在重新申请授权…")
                start_portal_session(allow_token=False)
                return
            if code == 1:
                write_status("denied", "未选择录制屏幕，本次未录制延时摄影")
            else:
                if used_restore_token:
                    clear_restore_token()
                write_status("error", f"选择录制屏幕失败 (portal code={code})")
            shutdown()
            return
        tok = next_token()
        watch_request(tok, on_start_response)
        screencast.Start(
            session_handle,
            "",
            dbus.Dictionary({"handle_token": tok}, signature="sv"),
        )
    except Exception as exc:
        log_err(traceback.format_exc())
        write_status("error", f"屏幕共享选择失败: {exc}")
        shutdown()


def on_create_response(response, results):
    global session_handle, used_restore_token
    try:
        code = int(response)
        if code != 0:
            write_status("error", f"无法创建 ScreenCast 会话 (portal code={code})")
            shutdown()
            return
        session_handle = str(results.get("session_handle", ""))
        tok = next_token()
        watch_request(tok, on_select_response)
        opts = {
            "handle_token": tok,
            "types": dbus.UInt32(1),
            "multiple": dbus.Boolean(False),
            "cursor_mode": dbus.UInt32(1),
            "persist_mode": dbus.UInt32(2),
        }
        used_restore_token = False
        if not retried_without_token and os.path.exists(TOKEN_PATH):
            try:
                saved = open(TOKEN_PATH, "r", encoding="utf-8").read().strip()
                if saved:
                    opts["restore_token"] = saved
                    used_restore_token = True
            except Exception:
                pass
        screencast.SelectSources(session_handle, dbus.Dictionary(opts, signature="sv"))
    except Exception as exc:
        log_err(traceback.format_exc())
        write_status("error", f"创建 ScreenCast 会话失败: {exc}")
        shutdown()


def start_portal_session(allow_token=True):
    global retried_without_token
    if not allow_token:
        retried_without_token = True
    init_tok = next_token()
    watch_request(init_tok, on_create_response)
    screencast.CreateSession(
        dbus.Dictionary(
            {
                "handle_token": init_tok,
                "session_handle_token": f"lumina_sess_{os.getpid()}_{req_counter}",
            },
            signature="sv",
        )
    )


def watchdog():
    if os.path.exists(STOP_FILE) or os.getppid() != PARENT_PID:
        shutdown()
        return False
    if check_bus_error():
        return False
    return True


signal.signal(signal.SIGTERM, shutdown)
signal.signal(signal.SIGINT, shutdown)

try:
    bus = dbus.SessionBus()
    sender_name = bus.get_unique_name().lstrip(":").replace(".", "_")
    portal = bus.get_object("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop")
    screencast = dbus.Interface(portal, "org.freedesktop.portal.ScreenCast")
    write_status("authorizing", "等待系统屏幕录制授权…")
    start_portal_session(allow_token=True)
    GLib.timeout_add_seconds(1, watchdog)
    loop.run()
except Exception as exc:
    log_err(traceback.format_exc())
    write_status("error", f"Wayland 延时摄影初始化失败: {exc}")
finally:
    shutdown()
"#;

struct ActiveCapture {
    work_dir: PathBuf,
    interval_sec: u64,
    backend: String,
    paused: bool,
    child: Option<Child>,
    x11_stop: Option<Arc<AtomicBool>>,
    cached_frames: (std::time::Instant, u64),
}

pub struct TimelapseManager {
    pub config: TimelapseConfig,
    active: Option<ActiveCapture>,
    last_note: Option<String>,
}

impl TimelapseManager {
    pub fn load(data_dir: &Path) -> Self {
        let cfg_path = config_path(data_dir);
        let mut config = fs::read_to_string(&cfg_path)
            .ok()
            .and_then(|t| serde_json::from_str::<TimelapseConfig>(&t).ok())
            .unwrap_or_default();
        config.interval_sec = sanitize_interval(config.interval_sec);
        config.max_storage_mb = config.max_storage_mb.clamp(256, 16_384);
        Self {
            config,
            active: None,
            last_note: None,
        }
    }

    pub fn update_config(&mut self, data_dir: &Path, mut next: TimelapseConfig) -> TimelapseConfig {
        next.interval_sec = sanitize_interval(next.interval_sec);
        next.max_storage_mb = next.max_storage_mb.clamp(256, 16_384);
        next.blacklist = next
            .blacklist
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        self.config = next.clone();
        if let Ok(json) = serde_json::to_string_pretty(&self.config) {
            let _ = fs::create_dir_all(data_dir);
            let _ = fs::write(config_path(data_dir), json);
        }
        next
    }

    pub fn start_recording(&mut self, data_dir: &Path) {
        self.cancel_recording();
        if !self.config.enabled {
            return;
        }
        let base_dir = timelapses_dir(data_dir);
        if fs::create_dir_all(&base_dir).is_err() {
            return;
        }
        // Signal any orphaned work-* capture workers from prior runs to stop cleanly.
        if let Ok(entries) = fs::read_dir(&base_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.starts_with("work-"))
                {
                    let _ = fs::write(p.join(".stop"), b"1");
                }
            }
        }
        let work_dir = base_dir.join(format!("work-{}", now_ms()));
        if fs::create_dir_all(&work_dir).is_err() {
            return;
        }

        let interval_sec = sanitize_interval(self.config.interval_sec);
        let is_wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE")
                .map(|v| v.eq_ignore_ascii_case("wayland"))
                .unwrap_or(false);

        if is_wayland {
            self.last_note = None;
            let script_path = base_dir.join(".wayland_capture.py");
            if fs::write(&script_path, WAYLAND_CAPTURE_PY).is_ok() {
                let token_path = data_dir.join("screencast-token.txt");
                let blacklist_json =
                    serde_json::to_string(&self.config.blacklist).unwrap_or_else(|_| "[]".into());
                let stderr_cfg = fs::File::create(work_dir.join("capture.log"))
                    .map(Stdio::from)
                    .unwrap_or_else(|_| Stdio::null());
                match Command::new("python3")
                    .arg(&script_path)
                    .arg(&work_dir)
                    .arg(&token_path)
                    .arg(interval_sec.to_string())
                    .arg(blacklist_json)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(stderr_cfg)
                    .spawn()
                {
                    Ok(child) => {
                        self.active = Some(ActiveCapture {
                            work_dir,
                            interval_sec,
                            backend: "wayland-portal".into(),
                            paused: false,
                            child: Some(child),
                            x11_stop: None,
                            cached_frames: (std::time::Instant::now(), 0),
                        });
                        return;
                    }
                    Err(err) => {
                        self.last_note = Some(format!(
                            "无法启动 python3 延时摄影进程 ({err})；请安装 python3、python3-dbus、python3-gi、gstreamer1.0-pipewire、gstreamer1.0-plugins-good"
                        ));
                    }
                }
            }
        }

        // X11 fallback using periodic ffmpeg x11grab
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop_flag);
        let thread_work_dir = work_dir.clone();
        std::thread::spawn(move || {
            let display = std::env::var("DISPLAY").unwrap_or_else(|_| ":0".into());
            let mut idx = 0u64;
            let mut waited = interval_sec;
            while !stop_clone.load(Ordering::SeqCst) {
                if waited >= interval_sec {
                    waited = 0;
                    if !thread_work_dir.join(".paused").exists() {
                        idx += 1;
                        let out = thread_work_dir.join(format!("frame-{idx:05}.jpg"));
                        let _ = Command::new("ffmpeg")
                            .args([
                                "-loglevel",
                                "error",
                                "-y",
                                "-f",
                                "x11grab",
                                "-i",
                                &display,
                                "-vf",
                                "scale=1280:-2",
                                "-frames:v",
                                "1",
                                "-q:v",
                                "4",
                            ])
                            .arg(&out)
                            .stdin(Stdio::null())
                            .stdout(Stdio::null())
                            .stderr(Stdio::null())
                            .status();
                    }
                }
                std::thread::sleep(Duration::from_secs(1));
                waited += 1;
            }
        });

        self.active = Some(ActiveCapture {
            work_dir,
            interval_sec,
            backend: "x11grab".into(),
            paused: false,
            child: None,
            x11_stop: Some(stop_flag),
            cached_frames: (std::time::Instant::now(), 0),
        });
    }

    pub fn set_paused(&mut self, paused: bool) {
        let Some(active) = self.active.as_mut() else {
            return;
        };
        active.paused = paused;
        let marker = active.work_dir.join(".paused");
        if paused {
            let _ = fs::write(marker, b"1");
        } else {
            let _ = fs::remove_file(marker);
        }
    }

    pub fn live_frame_count(&mut self) -> u64 {
        let Some(active) = self.active.as_mut() else {
            return 0;
        };
        if active.cached_frames.0.elapsed() >= Duration::from_secs(5) {
            active.cached_frames = (std::time::Instant::now(), count_frames(&active.work_dir));
        }
        active.cached_frames.1
    }

    pub fn status(&mut self, data_dir: &Path) -> TimelapseStatus {
        let (storage_bytes, clip_count) = storage_stats(&timelapses_dir(data_dir));
        if let Some(active) = self.active.as_mut() {
            let mut recording = true;
            let mut note = read_status_note(&active.work_dir);
            if let Some(child) = active.child.as_mut() {
                if let Ok(Some(exit)) = child.try_wait() {
                    recording = false;
                    if note.is_none() {
                        note = read_capture_log_tail(&active.work_dir)
                            .or_else(|| Some(format!("延时摄影进程已退出 ({exit})")));
                    }
                    if note.is_some() {
                        self.last_note = note.clone();
                    }
                }
            }
            if note.is_some() {
                self.last_note = note.clone();
            }
            TimelapseStatus {
                enabled: self.config.enabled,
                recording,
                paused: active.paused,
                captured_frames: count_frames(&active.work_dir),
                interval_sec: active.interval_sec,
                backend: active.backend.clone(),
                storage_bytes,
                clip_count,
                status_note: note.or_else(|| self.last_note.clone()),
            }
        } else {
            TimelapseStatus {
                enabled: self.config.enabled,
                recording: false,
                paused: false,
                captured_frames: 0,
                interval_sec: self.config.interval_sec,
                backend: if std::env::var_os("WAYLAND_DISPLAY").is_some() {
                    "wayland-portal".into()
                } else {
                    "x11grab".into()
                },
                storage_bytes,
                clip_count,
                status_note: self.last_note.clone(),
            }
        }
    }

    pub fn cancel_recording(&mut self) {
        let Some(mut active) = self.active.take() else {
            return;
        };
        stop_active_worker(&mut active);
        if let Some(note) = read_status_note(&active.work_dir) {
            self.last_note = Some(note);
        }
        let _ = fs::remove_dir_all(&active.work_dir);
    }

    pub fn finish_and_take_workdir(&mut self) -> Option<(PathBuf, u64)> {
        let mut active = self.active.take()?;
        stop_active_worker(&mut active);
        let note = read_status_note(&active.work_dir)
            .or_else(|| read_capture_log_tail(&active.work_dir));
        let frames = count_frames(&active.work_dir);
        if frames == 0 {
            self.last_note = note.or_else(|| {
                Some("本轮未采集到桌面帧；若在 Wayland 下请检查屏幕共享授权与 gstreamer1.0-pipewire".into())
            });
            let _ = fs::remove_dir_all(&active.work_dir);
            return None;
        }
        self.last_note = None;
        Some((active.work_dir, active.interval_sec))
    }
}

fn read_status_note(work_dir: &Path) -> Option<String> {
    fs::read_to_string(work_dir.join("status.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| {
            v.get("note")
                .and_then(|n| n.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
        })
}

fn read_capture_log_tail(work_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(work_dir.join("capture.log")).ok()?;
    let last = text.lines().rev().find(|l| !l.trim().is_empty())?.trim();
    Some(last.chars().take(220).collect())
}

fn stop_active_worker(active: &mut ActiveCapture) {
    let _ = fs::write(active.work_dir.join(".stop"), b"1");
    if let Some(flag) = active.x11_stop.take() {
        flag.store(true, Ordering::SeqCst);
    }
    if let Some(mut child) = active.child.take() {
        for _ in 0..12 {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

pub fn synthesize_from_workdir(
    data_dir: &Path,
    work_dir: &Path,
    session_id: &str,
    interval_sec: u64,
    max_storage_mb: u64,
) -> Option<(String, i64, i64)> {
    let mut frames = list_frame_files(work_dir);
    if frames.is_empty() {
        let _ = fs::remove_dir_all(work_dir);
        return None;
    }
    frames.sort();
    let frame_count = frames.len() as i64;

    let out_dir = timelapses_dir(data_dir);
    let _ = fs::create_dir_all(&out_dir);
    let safe_id: String = session_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let mp4_path = out_dir.join(format!("{safe_id}.mp4"));
    let poster_path = out_dir.join(format!("{safe_id}.jpg"));

    let mid_idx = frames.len() / 2;
    let _ = fs::copy(&frames[mid_idx], &poster_path);

    // Re-number sequentially in case any frame number had a gap
    let seq_dir = work_dir.join("seq");
    let _ = fs::create_dir_all(&seq_dir);
    for (i, src) in frames.iter().enumerate() {
        let dst = seq_dir.join(format!("f-{:05}.jpg", i + 1));
        let _ = fs::hard_link(src, &dst).or_else(|_| fs::copy(src, &dst).map(|_| ()));
    }

    let ok = if frame_count == 1 {
        Command::new("ffmpeg")
            .args([
                "-loglevel",
                "error",
                "-y",
                "-loop",
                "1",
                "-t",
                "2",
                "-i",
            ])
            .arg(seq_dir.join("f-00001.jpg"))
            .args([
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "25",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
            ])
            .arg(&mp4_path)
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    } else {
        let fps = ((frame_count as f64 / 6.0).round() as i64).clamp(3, 15);
        Command::new("ffmpeg")
            .args([
                "-loglevel",
                "error",
                "-y",
                "-framerate",
                &fps.to_string(),
                "-i",
            ])
            .arg(seq_dir.join("f-%05d.jpg"))
            .args([
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "25",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
            ])
            .arg(&mp4_path)
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };

    // Always delete temporary frame directory after synthesis ("成片后删帧")
    let _ = fs::remove_dir_all(work_dir);
    enforce_quota(&out_dir, max_storage_mb * 1024 * 1024);

    if ok && mp4_path.exists() {
        Some((
            mp4_path.to_string_lossy().to_string(),
            frame_count,
            interval_sec as i64,
        ))
    } else {
        let _ = fs::remove_file(&poster_path);
        None
    }
}

pub fn load_video_payload(
    session_id: &str,
    video_path_str: &str,
    frames: i64,
    interval_sec: i64,
) -> Result<TimelapseVideoPayload, String> {
    let video_path = Path::new(video_path_str);
    if !video_path.exists() {
        return Err("延时摄影视频文件不存在或已被清理".into());
    }
    let video_bytes = fs::read(video_path).map_err(|e| e.to_string())?;
    let size_bytes = video_bytes.len() as u64;
    let video_b64 = base64_encode(&video_bytes);
    let video_data_url = format!("data:video/mp4;base64,{video_b64}");

    let poster_path = video_path.with_extension("jpg");
    let poster_data_url = if poster_path.exists() {
        fs::read(&poster_path)
            .ok()
            .map(|bytes| format!("data:image/jpeg;base64,{}", base64_encode(&bytes)))
    } else {
        None
    };

    let fps = if frames <= 1 {
        0.5
    } else {
        ((frames as f64 / 6.0).round()).clamp(3.0, 15.0)
    };
    let duration_sec = if frames <= 1 {
        2.0
    } else {
        ((frames as f64 / fps) * 10.0).round() / 10.0
    };

    Ok(TimelapseVideoPayload {
        session_id: session_id.to_string(),
        frames,
        interval_sec,
        duration_sec,
        size_bytes,
        file_path: video_path_str.to_string(),
        video_data_url,
        poster_data_url,
    })
}

pub fn timelapses_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("timelapses")
}

fn config_path(data_dir: &Path) -> PathBuf {
    data_dir.join("timelapse-config.json")
}

fn sanitize_interval(val: u64) -> u64 {
    match val {
        0..=20 => 15,
        21..=45 => 30,
        _ => 60,
    }
}

fn list_frame_files(work_dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(work_dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.starts_with("frame-") && s.ends_with(".jpg"))
                .unwrap_or(false)
        })
        .collect()
}

fn count_frames(work_dir: &Path) -> u64 {
    list_frame_files(work_dir).len() as u64
}

pub fn storage_stats(dir: &Path) -> (u64, usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return (0, 0);
    };
    let mut total = 0u64;
    let mut clips = 0usize;
    for entry in entries.flatten() {
        let path = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                total += meta.len();
                if path.extension().and_then(|e| e.to_str()) == Some("mp4") {
                    clips += 1;
                }
            }
        }
    }
    (total, clips)
}

pub fn enforce_quota(dir: &Path, max_bytes: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut mp4s: Vec<(SystemTime, u64, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("mp4") {
                return None;
            }
            let meta = entry.metadata().ok()?;
            let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
            Some((mtime, meta.len(), path))
        })
        .collect();
    mp4s.sort_by_key(|item| item.0);
    let mut total: u64 = mp4s.iter().map(|i| i.1).sum();
    for (_mtime, len, mp4_path) in mp4s {
        if total <= max_bytes {
            break;
        }
        let _ = fs::remove_file(&mp4_path);
        let _ = fs::remove_file(mp4_path.with_extension("jpg"));
        total = total.saturating_sub(len);
    }
}

pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize]);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize]);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize]);
        } else {
            out.push(b'=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize]);
        } else {
            out.push(b'=');
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synthesize_mp4_from_frames_and_delete_workdir() {
        let root = std::env::temp_dir().join(format!("lumina-lapse-test-{}", now_ms()));
        let work = root.join("timelapses").join("work-1");
        fs::create_dir_all(&work).unwrap();

        // Generate 3 tiny test JPEGs via gdk_pixbuf
        for idx in 1..=3 {
            let pb = gdk_pixbuf::Pixbuf::new(gdk_pixbuf::Colorspace::Rgb, false, 8, 320, 180)
                .expect("pixbuf");
            pb.fill(((idx * 60) << 24) | 0x22448800);
            pb.savev(
                work.join(format!("frame-{idx:05}.jpg")),
                "jpeg",
                &[("quality", "80")],
            )
            .expect("save jpg");
        }

        let (mp4_str, frames, interval) =
            synthesize_from_workdir(&root, &work, "live-test-1", 30, 2048)
                .expect("ffmpeg synthesize");
        assert_eq!(frames, 3);
        assert_eq!(interval, 30);
        assert!(!work.exists(), "raw frames workdir must be deleted after synthesis");
        assert!(Path::new(&mp4_str).exists());

        let payload = load_video_payload("live-test-1", &mp4_str, frames, interval)
            .expect("load video payload");
        assert!(payload.video_data_url.starts_with("data:video/mp4;base64,"));
        assert!(payload.poster_data_url.is_some());
        assert!(payload.size_bytes > 100);

        let _ = fs::remove_dir_all(&root);
    }
}
