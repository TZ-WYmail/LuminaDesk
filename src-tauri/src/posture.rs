use crate::store;
use crate::sync;
use flate2::read::GzDecoder;
use kodecs_v4l::buffer::Type;
use kodecs_v4l::format::{Format, FourCC};
use kodecs_v4l::io::mmap::Stream;
use kodecs_v4l::video::traits::Capture;
use kodecs_v4l::Device;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::{Tensor, TensorElementType, ValueType};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tar::Archive;
use zune_jpeg::JpegDecoder;

pub const BASELINE_KV_KEY: &str = "posture_baseline";
const MODEL_FILE_NAME: &str = "movenet-singlepose-lightning.onnx";
const ORT_SO_FILE_NAME: &str = "libonnxruntime.so";

const MOVENET_QUANTIZED_URL: &str =
    "https://huggingface.co/Xenova/movenet-singlepose-lightning/resolve/main/onnx/model_quantized.onnx";
const MOVENET_QUANTIZED_SHA256: &str =
    "5021097f4e9a4be612f2feb1d7d998f4a07b2ab3dbee0e8717e059c00315587f";
const MOVENET_FP32_SHA256: &str =
    "1ad4f8d6c2f776a9967db3993c9ca740bc350104f9d37c151dc183fc29a464ad";

const ORT_LINUX_TGZ_URL: &str =
    "https://github.com/microsoft/onnxruntime/releases/download/v1.20.1/onnxruntime-linux-x64-1.20.1.tgz";

const DEBOUNCE_BAD_SECS: u64 = 15;
const MAX_DOWNLOAD_BYTES: u64 = 128 * 1024 * 1024;

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostureBaseline {
    pub calibrated_at: i64,
    pub nose_y: f32,
    pub eye_mid_y: f32,
    pub eye_dist: f32,
    pub shoulder_mid_y: f32,
    pub shoulder_width: f32,
    pub shoulder_tilt_deg: f32,
    pub head_tilt_deg: f32,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PostureRuntimeStatus {
    pub model_ready: bool,
    pub runtime_ready: bool,
    pub downloading: bool,
    pub model_path: String,
    pub runtime_path: Option<String>,
    pub has_baseline: bool,
    pub baseline: Option<PostureBaseline>,
    pub camera_device: Option<String>,
    pub last_error: Option<String>,
    pub live_status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosturePoseSample {
    pub ok: bool,
    pub detected: bool,
    pub keypoints: Vec<[f32; 3]>, // [y, x, score] normalized 0..1
    pub issue: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PostureLiveSnapshot {
    pub status: String,
    pub score: u64,
    pub alert: bool,
    pub reason: Option<String>,
    pub alerts_count: u64,
}

impl Default for PostureLiveSnapshot {
    fn default() -> Self {
        Self {
            status: "off".into(),
            score: 0,
            alert: false,
            reason: None,
            alerts_count: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AssessmentKind {
    Ok,
    Away,
    Slouch,
    TooClose,
    Tilt,
}

impl AssessmentKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Away => "away",
            Self::Slouch => "slouch",
            Self::TooClose => "too_close",
            Self::Tilt => "tilt",
        }
    }

    pub fn reason_cn(&self) -> Option<&'static str> {
        match self {
            Self::Slouch => Some("低头前倾 · 抬起视线伸展颈椎"),
            Self::TooClose => Some("距离屏幕过近 · 稍微向后靠一靠"),
            Self::Tilt => Some("歪头或高低肩 · 放松双肩回正"),
            _ => None,
        }
    }
}

pub fn models_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("models")
}

pub fn model_file_path(data_dir: &Path) -> PathBuf {
    models_dir(data_dir).join(MODEL_FILE_NAME)
}

pub fn resolve_ort_library(data_dir: &Path) -> Option<PathBuf> {
    let local = models_dir(data_dir).join(ORT_SO_FILE_NAME);
    if local.is_file() {
        return Some(local);
    }
    for candidate in [
        "/usr/lib/x86_64-linux-gnu/libonnxruntime.so.1.23",
        "/usr/lib/x86_64-linux-gnu/libonnxruntime.so.1",
        "/usr/lib/x86_64-linux-gnu/libonnxruntime.so",
        "/usr/lib/libonnxruntime.so",
        "/usr/local/lib/libonnxruntime.so",
    ] {
        let p = Path::new(candidate);
        if p.exists() {
            return Some(p.to_path_buf());
        }
    }
    None
}

pub fn find_capture_camera() -> Option<(usize, String)> {
    for index in 0..6 {
        let Ok(dev) = Device::new(index) else {
            continue;
        };
        let Ok(caps) = dev.query_caps() else {
            continue;
        };
        if caps.capabilities.contains(kodecs_v4l::capability::Flags::VIDEO_CAPTURE) {
            if dev.enum_formats().map(|f| !f.is_empty()).unwrap_or(false) {
                return Some((index, format!("/dev/video{index}")));
            }
        }
    }
    None
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn verify_model_file(path: &Path) -> bool {
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    if bytes.is_empty() {
        return false;
    }
    let hex = sha256_hex(&bytes);
    hex == MOVENET_QUANTIZED_SHA256 || hex == MOVENET_FP32_SHA256
}

fn get_or_init_ort_env(data_dir: &Path) -> Result<Environment, String> {
    let lib_path = resolve_ort_library(data_dir).ok_or_else(|| {
        "未找到 ONNX Runtime 动态库，请先点击准备模型".to_string()
    })?;
    ORT_ENV
        .get_or_init(|| {
            let builder = ort::init_from(&lib_path)
                .map_err(|e| format!("加载 ONNX Runtime 失败 ({}): {e}", lib_path.display()))?;
            builder
                .with_name("luminadesk_posture")
                .build()
                .map_err(|e| format!("初始化 ONNX Runtime 环境失败: {e}"))
        })
        .clone()
}

fn download_bytes(url: &str, max_time: &str) -> Result<Vec<u8>, String> {
    let output = sync::proxy_curl(url, max_time)?
        .args(["-fL", "--max-filesize", &MAX_DOWNLOAD_BYTES.to_string()])
        .output()
        .map_err(|e| format!("无法启动 curl 下载: {e}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(format!("下载失败 ({url}): {}", detail.trim()));
    }
    if output.stdout.is_empty() {
        return Err(format!("下载返回空内容: {url}"));
    }
    Ok(output.stdout)
}

pub fn ensure_model_and_runtime(data_dir: &Path) -> Result<(PathBuf, PathBuf), String> {
    let dir = models_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建模型目录失败: {e}"))?;

    let ort_path = match resolve_ort_library(data_dir) {
        Some(path) => path,
        None => {
            let tgz_bytes = download_bytes(ORT_LINUX_TGZ_URL, "120")?;
            let gz = GzDecoder::new(Cursor::new(tgz_bytes));
            let mut archive = Archive::new(gz);
            let target_so = dir.join(ORT_SO_FILE_NAME);
            let tmp_so = dir.join(format!("{ORT_SO_FILE_NAME}.part"));
            let mut extracted = false;
            let entries = archive
                .entries()
                .map_err(|e| format!("解析 ONNX Runtime 压缩包失败: {e}"))?;
            for entry in entries {
                let mut entry = entry.map_err(|e| format!("读取压缩包条目失败: {e}"))?;
                let Ok(path) = entry.path() else {
                    continue;
                };
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if name.starts_with("libonnxruntime.so") && !name.contains("providers") && entry.size() > 1_000_000 {
                    let mut buf = Vec::with_capacity(entry.size() as usize);
                    entry
                        .read_to_end(&mut buf)
                        .map_err(|e| format!("解压 libonnxruntime.so 失败: {e}"))?;
                    fs::write(&tmp_so, &buf).map_err(|e| format!("写入运行库失败: {e}"))?;
                    fs::rename(&tmp_so, &target_so).map_err(|e| format!("保存运行库失败: {e}"))?;
                    extracted = true;
                    break;
                }
            }
            if !extracted {
                let _ = fs::remove_file(&tmp_so);
                return Err("压缩包中未找到 libonnxruntime.so".into());
            }
            target_so
        }
    };

    let model_path = model_file_path(data_dir);
    if !verify_model_file(&model_path) {
        let model_bytes = download_bytes(MOVENET_QUANTIZED_URL, "90")?;
        let actual = sha256_hex(&model_bytes);
        if actual != MOVENET_QUANTIZED_SHA256 {
            return Err(format!("MoveNet 模型 SHA256 校验失败: {actual}"));
        }
        let tmp_model = dir.join(format!("{MODEL_FILE_NAME}.part"));
        fs::write(&tmp_model, &model_bytes).map_err(|e| format!("写入模型文件失败: {e}"))?;
        fs::rename(&tmp_model, &model_path).map_err(|e| format!("保存模型文件失败: {e}"))?;
    }

    Ok((ort_path, model_path))
}

struct OrtPoseSession {
    session: Session,
    input_name: String,
    input_ty: TensorElementType,
    nchw: bool,
}

impl OrtPoseSession {
    fn load(data_dir: &Path) -> Result<Self, String> {
        let env = get_or_init_ort_env(data_dir)?;
        let model_path = model_file_path(data_dir);
        if !verify_model_file(&model_path) {
            return Err("坐姿模型文件未准备或校验未通过，请点击准备模型".into());
        }
        let session = Session::builder(&env)
            .map_err(|e| format!("创建推理会话构造器失败: {e}"))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| format!("设置图优化级别失败: {e}"))?
            .with_intra_threads(1)
            .map_err(|e| format!("设置单线程推理失败: {e}"))?
            .commit_from_file(&model_path)
            .map_err(|e| format!("加载 MoveNet ONNX 失败: {e}"))?;

        let input_outlet = session
            .inputs()
            .first()
            .ok_or_else(|| "ONNX 模型缺少输入节点".to_string())?;
        let input_name = input_outlet.name().to_string();
        let (input_ty, nchw) = match input_outlet.dtype() {
            ValueType::Tensor { ty, shape, .. } => {
                let dims: &[i64] = shape;
                let is_nchw = dims.len() == 4 && dims[1] == 3;
                (*ty, is_nchw)
            }
            _ => (TensorElementType::Int32, false),
        };

        Ok(Self {
            session,
            input_name,
            input_ty,
            nchw,
        })
    }

    fn infer(&mut self, rgb_192: &[u8], pad_x: f32, pad_y: f32, scale_w: f32, scale_h: f32) -> Result<Vec<[f32; 3]>, String> {
        let expected_len = 192 * 192 * 3;
        if rgb_192.len() != expected_len {
            return Err("推理输入图像尺寸不匹配 192x192x3".into());
        }

        let ordered_rgb: Vec<u8> = if self.nchw {
            let mut out = vec![0u8; expected_len];
            let plane = 192 * 192;
            for i in 0..plane {
                out[i] = rgb_192[i * 3];
                out[plane + i] = rgb_192[i * 3 + 1];
                out[plane * 2 + i] = rgb_192[i * 3 + 2];
            }
            out
        } else {
            rgb_192.to_vec()
        };

        let shape: [usize; 4] = if self.nchw {
            [1, 3, 192, 192]
        } else {
            [1, 192, 192, 3]
        };

        let input_val = match self.input_ty {
            TensorElementType::Int32 => {
                let data: Vec<i32> = ordered_rgb.iter().map(|&b| b as i32).collect();
                Tensor::from_array((shape, data))
                    .map_err(|e| format!("构造 Int32 张量失败: {e}"))?
                    .into_dyn()
            }
            TensorElementType::Uint8 => Tensor::from_array((shape, ordered_rgb))
                .map_err(|e| format!("构造 Uint8 张量失败: {e}"))?
                .into_dyn(),
            TensorElementType::Float32 => {
                let data: Vec<f32> = ordered_rgb.iter().map(|&b| b as f32 / 255.0).collect();
                Tensor::from_array((shape, data))
                    .map_err(|e| format!("构造 Float32 张量失败: {e}"))?
                    .into_dyn()
            }
            TensorElementType::Int64 => {
                let data: Vec<i64> = ordered_rgb.iter().map(|&b| b as i64).collect();
                Tensor::from_array((shape, data))
                    .map_err(|e| format!("构造 Int64 张量失败: {e}"))?
                    .into_dyn()
            }
            other => {
                return Err(format!("不支持的 MoveNet 输入张量类型: {other:?}"));
            }
        };

        let outputs = self
            .session
            .run(ort::inputs![self.input_name.as_str() => input_val])
            .map_err(|e| format!("ONNX 推理执行失败: {e}"))?;

        let (_out_shape, raw) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("提取关键点输出张量失败: {e}"))?;
        if raw.len() < 17 * 3 {
            return Err("关键点输出长度不足 17x3".into());
        }

        let mut keypoints = Vec::with_capacity(17);
        for chunk in raw[..17 * 3].chunks_exact(3) {
            let y_pad = chunk[0];
            let x_pad = chunk[1];
            let score = chunk[2];
            // Unpad letterbox back into source camera normalized 0..1 coordinates
            let y = ((y_pad - pad_y) / scale_h).clamp(0.0, 1.0);
            let x = ((x_pad - pad_x) / scale_w).clamp(0.0, 1.0);
            keypoints.push([y, x, score]);
        }
        Ok(keypoints)
    }
}

struct ActiveCamera {
    _device_path: String,
    width: u32,
    height: u32,
    fourcc: [u8; 4],
    stream: Stream<kodecs_v4l::io::mmap::Streaming>,
    _dev: Device,
}

impl ActiveCamera {
    fn open(warmup_frames: usize) -> Result<Self, String> {
        let (index, device_path) =
            find_capture_camera().ok_or_else(|| "未检测到可用摄像头 (/dev/video*)".to_string())?;
        let dev = Device::new(index).map_err(|e| format!("打开摄像头失败 ({device_path}): {e}"))?;
        let formats = dev
            .enum_formats()
            .map_err(|e| format!("枚举摄像头格式失败: {e}"))?;
        let supports_mjpg = formats.iter().any(|f| f.fourcc.repr == *b"MJPG");
        let supports_yuyv = formats.iter().any(|f| f.fourcc.repr == *b"YUYV");
        let target_fourcc = if supports_yuyv {
            FourCC::new(b"YUYV")
        } else if supports_mjpg {
            FourCC::new(b"MJPG")
        } else if let Some(first) = formats.first() {
            first.fourcc
        } else {
            return Err("摄像头不支持可用的像素格式".into());
        };

        let mut fmt = dev
            .format()
            .unwrap_or_else(|_| Format::new(320, 240, target_fourcc));
        fmt.width = 320;
        fmt.height = 240;
        fmt.fourcc = target_fourcc;
        let negotiated = dev
            .set_format(&fmt)
            .map_err(|e| format!("设置摄像头 320x240 采集格式失败: {e}"))?;

        let mut stream = Stream::with_buffers(&dev, Type::VideoCapture, 2)
            .map_err(|e| format!("分配摄像头采集缓冲失败: {e}"))?;
        stream.set_timeout(Duration::from_millis(1200));
        let mut streaming = stream
            .start()
            .map_err(|(e, _)| format!("启动摄像头采集失败: {e}"))?;

        for _ in 0..warmup_frames {
            let _ = streaming.next_frame();
        }

        Ok(Self {
            _device_path: device_path,
            width: negotiated.width.max(1),
            height: negotiated.height.max(1),
            fourcc: negotiated.fourcc.repr,
            stream: streaming,
            _dev: dev,
        })
    }

    fn capture_rgb(&mut self) -> Result<(Vec<u8>, u32, u32), String> {
        let (buf, meta) = self
            .stream
            .next_frame()
            .map_err(|e| format!("读取摄像头帧失败: {e}"))?;
        let len = (meta.bytesused as usize).min(buf.len());
        let frame = &buf[..len];
        if self.fourcc == *b"YUYV" {
            let rgb = yuyv_to_rgb(frame, self.width, self.height)?;
            Ok((rgb, self.width, self.height))
        } else if self.fourcc == *b"MJPG" {
            let mut decoder = JpegDecoder::new(Cursor::new(frame));
            let pixels = decoder
                .decode()
                .map_err(|e| format!("JPEG 内存解码失败: {e:?}"))?;
            let info = decoder.info().ok_or_else(|| "缺少 JPEG 尺寸信息".to_string())?;
            Ok((pixels, info.width as u32, info.height as u32))
        } else {
            Err(format!(
                "暂不支持的摄像头像素格式: {:?}",
                String::from_utf8_lossy(&self.fourcc)
            ))
        }
    }
}

pub fn yuyv_to_rgb(yuyv: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let pixel_count = (width as usize).saturating_mul(height as usize);
    let expected = pixel_count.saturating_mul(2);
    if yuyv.len() < expected {
        return Err(format!(
            "YUYV 缓冲大小不足: got {}, expected {}",
            yuyv.len(),
            expected
        ));
    }
    let mut rgb = vec![0u8; pixel_count * 3];
    for (pair_idx, chunk) in yuyv[..expected].chunks_exact(4).enumerate() {
        let y0 = chunk[0] as i32;
        let u = chunk[1] as i32 - 128;
        let y1 = chunk[2] as i32;
        let v = chunk[3] as i32 - 128;

        let r_diff = (359 * v) >> 8;
        let g_diff = (88 * u + 183 * v) >> 8;
        let b_diff = (454 * u) >> 8;

        let base = pair_idx * 6;
        rgb[base] = (y0 + r_diff).clamp(0, 255) as u8;
        rgb[base + 1] = (y0 - g_diff).clamp(0, 255) as u8;
        rgb[base + 2] = (y0 + b_diff).clamp(0, 255) as u8;
        rgb[base + 3] = (y1 + r_diff).clamp(0, 255) as u8;
        rgb[base + 4] = (y1 - g_diff).clamp(0, 255) as u8;
        rgb[base + 5] = (y1 + b_diff).clamp(0, 255) as u8;
    }
    Ok(rgb)
}

/// Resize & center-letterbox an RGB frame cleanly into 192x192 in memory.
/// Returns (192x192x3 RGB bytes, pad_x_norm, pad_y_norm, scale_w, scale_h).
pub fn letterbox_rgb_192(rgb: &[u8], src_w: u32, src_h: u32) -> (Vec<u8>, f32, f32, f32, f32) {
    let dst = 192usize;
    let mut out = vec![0u8; dst * dst * 3];
    if src_w == 0 || src_h == 0 || rgb.len() < (src_w as usize * src_h as usize * 3) {
        return (out, 0.0, 0.0, 1.0, 1.0);
    }
    let sw = src_w as f32;
    let sh = src_h as f32;
    let scale = (dst as f32 / sw).min(dst as f32 / sh);
    let new_w = ((sw * scale).round() as usize).clamp(1, dst);
    let new_h = ((sh * scale).round() as usize).clamp(1, dst);
    let off_x = (dst - new_w) / 2;
    let off_y = (dst - new_h) / 2;

    for dy in 0..new_h {
        let sy = ((dy as f32 + 0.5) / new_h as f32 * sh)
            .floor()
            .clamp(0.0, sh - 1.0) as usize;
        for dx in 0..new_w {
            let sx = ((dx as f32 + 0.5) / new_w as f32 * sw)
                .floor()
                .clamp(0.0, sw - 1.0) as usize;
            let src_idx = (sy * src_w as usize + sx) * 3;
            let dst_idx = ((off_y + dy) * dst + (off_x + dx)) * 3;
            out[dst_idx..dst_idx + 3].copy_from_slice(&rgb[src_idx..src_idx + 3]);
        }
    }

    (
        out,
        off_x as f32 / dst as f32,
        off_y as f32 / dst as f32,
        new_w as f32 / dst as f32,
        new_h as f32 / dst as f32,
    )
}

fn median(values: &mut [f32]) -> f32 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(|a, b| a.total_cmp(b));
    let mid = values.len() / 2;
    if values.len() % 2 == 0 {
        (values[mid - 1] + values[mid]) / 2.0
    } else {
        values[mid]
    }
}

#[derive(Debug, Clone)]
struct ExtractedGeometry {
    nose_y: f32,
    eye_mid_y: f32,
    eye_dist: f32,
    shoulder_mid_y: f32,
    shoulder_width: f32,
    shoulder_tilt_deg: f32,
    head_tilt_deg: f32,
}

fn extract_geometry(kp: &[[f32; 3]]) -> Option<ExtractedGeometry> {
    if kp.len() < 7 {
        return None;
    }
    let nose = kp[0];
    let left_eye = kp[1];
    let right_eye = kp[2];
    let left_shoulder = kp[5];
    let right_shoulder = kp[6];

    let eyes_ok = left_eye[2] >= 0.25 && right_eye[2] >= 0.25;
    let nose_ok = nose[2] >= 0.25;
    if !eyes_ok && !nose_ok {
        return None;
    }

    let eye_mid_y = if eyes_ok {
        (left_eye[0] + right_eye[0]) / 2.0
    } else {
        nose[0]
    };
    let eye_dist = if eyes_ok {
        let dx = right_eye[1] - left_eye[1];
        let dy = right_eye[0] - left_eye[0];
        (dx * dx + dy * dy).sqrt().max(0.015)
    } else if kp[3][2] >= 0.22 && kp[4][2] >= 0.22 {
        let dx = kp[4][1] - kp[3][1];
        let dy = kp[4][0] - kp[3][0];
        ((dx * dx + dy * dy).sqrt() * 0.48).max(0.015)
    } else {
        0.06
    };

    let head_tilt_deg = if eyes_ok {
        let dx = (right_eye[1] - left_eye[1]).abs().max(0.005);
        let dy = right_eye[0] - left_eye[0];
        dy.atan2(dx).to_degrees()
    } else {
        0.0
    };

    let shoulders_ok = left_shoulder[2] >= 0.20 && right_shoulder[2] >= 0.20;
    let (shoulder_mid_y, shoulder_width, shoulder_tilt_deg) = if shoulders_ok {
        let dx = right_shoulder[1] - left_shoulder[1];
        let dy = right_shoulder[0] - left_shoulder[0];
        let width = (dx * dx + dy * dy).sqrt();
        let tilt = dy.atan2(dx.abs().max(0.01)).to_degrees();
        ((left_shoulder[0] + right_shoulder[0]) / 2.0, width, tilt)
    } else {
        (0.0, 0.0, 0.0)
    };

    Some(ExtractedGeometry {
        nose_y: if nose_ok { nose[0] } else { eye_mid_y + 0.03 },
        eye_mid_y,
        eye_dist,
        shoulder_mid_y,
        shoulder_width,
        shoulder_tilt_deg,
        head_tilt_deg,
    })
}

pub fn build_baseline_from_samples(samples: &[Vec<[f32; 3]>]) -> Result<PostureBaseline, String> {
    let geos: Vec<ExtractedGeometry> = samples.iter().filter_map(|kp| extract_geometry(kp)).collect();
    if geos.len() < 2 {
        return Err("未能清晰捕捉到面部与眼部特征，请面向摄像头保持光线充足后再定标".into());
    }
    let mut nose_ys: Vec<f32> = geos.iter().map(|g| g.nose_y).collect();
    let mut eye_mid_ys: Vec<f32> = geos.iter().map(|g| g.eye_mid_y).collect();
    let mut eye_dists: Vec<f32> = geos.iter().map(|g| g.eye_dist).collect();
    let mut head_tilts: Vec<f32> = geos.iter().map(|g| g.head_tilt_deg).collect();
    let mut sh_ys: Vec<f32> = geos
        .iter()
        .filter(|g| g.shoulder_width > 0.05)
        .map(|g| g.shoulder_mid_y)
        .collect();
    let mut sh_ws: Vec<f32> = geos
        .iter()
        .filter(|g| g.shoulder_width > 0.05)
        .map(|g| g.shoulder_width)
        .collect();
    let mut sh_tilts: Vec<f32> = geos
        .iter()
        .filter(|g| g.shoulder_width > 0.05)
        .map(|g| g.shoulder_tilt_deg)
        .collect();

    Ok(PostureBaseline {
        calibrated_at: store::now_millis(),
        nose_y: median(&mut nose_ys),
        eye_mid_y: median(&mut eye_mid_ys),
        eye_dist: median(&mut eye_dists).max(0.015),
        shoulder_mid_y: if sh_ys.is_empty() { 0.0 } else { median(&mut sh_ys) },
        shoulder_width: if sh_ws.is_empty() { 0.0 } else { median(&mut sh_ws) },
        shoulder_tilt_deg: if sh_tilts.is_empty() { 0.0 } else { median(&mut sh_tilts) },
        head_tilt_deg: median(&mut head_tilts),
        source: "MoveNet Lightning ONNX".into(),
    })
}

pub fn evaluate_keypoints(baseline: &PostureBaseline, keypoints: &[[f32; 3]]) -> AssessmentKind {
    let Some(geo) = extract_geometry(keypoints) else {
        return AssessmentKind::Away;
    };

    let eye_ratio = geo.eye_dist / baseline.eye_dist.max(0.015);
    let shoulder_ratio = if baseline.shoulder_width > 0.05 && geo.shoulder_width > 0.05 {
        geo.shoulder_width / baseline.shoulder_width
    } else {
        1.0
    };
    if eye_ratio > 1.26 || shoulder_ratio > 1.24 {
        return AssessmentKind::TooClose;
    }

    let head_drop = (geo.eye_mid_y - baseline.eye_mid_y).max(geo.nose_y - baseline.nose_y);
    let shoulder_drop = if baseline.shoulder_mid_y > 0.0 && geo.shoulder_mid_y > 0.0 {
        geo.shoulder_mid_y - baseline.shoulder_mid_y
    } else {
        0.0
    };
    if head_drop > 0.085 || (head_drop > 0.055 && eye_ratio > 1.12) || shoulder_drop > 0.095 {
        return AssessmentKind::Slouch;
    }

    let head_tilt_diff = (geo.head_tilt_deg - baseline.head_tilt_deg).abs();
    let shoulder_tilt_diff = if baseline.shoulder_width > 0.05 && geo.shoulder_width > 0.05 {
        (geo.shoulder_tilt_deg - baseline.shoulder_tilt_deg).abs()
    } else {
        0.0
    };
    if head_tilt_diff > 11.5 || shoulder_tilt_diff > 9.5 {
        return AssessmentKind::Tilt;
    }

    AssessmentKind::Ok
}

#[derive(Debug)]
pub struct DebouncedPostureTracker {
    good_frames: u64,
    bad_frames: u64,
    bad_streak_start: Option<Instant>,
    snoozed_until: Option<Instant>,
    pub current_status: String,
    pub alert_active: bool,
    pub alert_reason: Option<String>,
    pub alerts_count: u64,
    alert_counted_this_streak: bool,
}

impl Default for DebouncedPostureTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl DebouncedPostureTracker {
    pub fn new() -> Self {
        Self {
            good_frames: 0,
            bad_frames: 0,
            bad_streak_start: None,
            snoozed_until: None,
            current_status: "off".into(),
            alert_active: false,
            alert_reason: None,
            alerts_count: 0,
            alert_counted_this_streak: false,
        }
    }

    pub fn reset(&mut self) {
        *self = Self::new();
    }

    pub fn snooze(&mut self, minutes: u64) {
        self.alert_active = false;
        self.alert_reason = None;
        self.bad_streak_start = None;
        self.alert_counted_this_streak = false;
        if minutes > 0 {
            self.snoozed_until = Some(Instant::now() + Duration::from_secs(minutes * 60));
        } else {
            // Re-arm cleanly for next 15s deviation streak
            self.snoozed_until = None;
        }
    }

    pub fn record_sample(&mut self, kind: AssessmentKind, now: Instant) {
        self.current_status = kind.as_str().to_string();
        match kind {
            AssessmentKind::Away => {
                // Stepping away resets continuous posture deviation without hurting score.
                self.bad_streak_start = None;
                self.alert_active = false;
                self.alert_reason = None;
                self.alert_counted_this_streak = false;
            }
            AssessmentKind::Ok => {
                self.good_frames += 1;
                self.bad_streak_start = None;
                self.alert_active = false;
                self.alert_reason = None;
                self.alert_counted_this_streak = false;
            }
            bad => {
                self.bad_frames += 1;
                let start = self.bad_streak_start.get_or_insert(now);
                let is_snoozed = self.snoozed_until.map(|u| now < u).unwrap_or(false);
                if !is_snoozed && now.duration_since(*start) >= Duration::from_secs(DEBOUNCE_BAD_SECS) {
                    self.alert_active = true;
                    self.alert_reason = bad.reason_cn().map(|s| s.to_string());
                    if !self.alert_counted_this_streak {
                        self.alerts_count += 1;
                        self.alert_counted_this_streak = true;
                    }
                }
            }
        }
    }

    pub fn score(&self) -> u64 {
        let total = self.good_frames + self.bad_frames;
        if total < 3 {
            return 0;
        }
        ((self.good_frames as f64 / total as f64) * 100.0).round() as u64
    }

    pub fn snapshot(&self) -> PostureLiveSnapshot {
        PostureLiveSnapshot {
            status: self.current_status.clone(),
            score: self.score(),
            alert: self.alert_active,
            reason: self.alert_reason.clone(),
            alerts_count: self.alerts_count,
        }
    }
}

fn is_on_low_battery() -> bool {
    let Ok(entries) = fs::read_dir("/sys/class/power_supply") else {
        return false;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !name.starts_with("BAT") {
            continue;
        }
        let status = fs::read_to_string(path.join("status")).unwrap_or_default();
        if status.trim().eq_ignore_ascii_case("Discharging") {
            if let Ok(cap_str) = fs::read_to_string(path.join("capacity")) {
                if let Ok(cap) = cap_str.trim().parse::<u32>() {
                    if cap <= 20 {
                        return true;
                    }
                }
            }
        }
    }
    false
}

struct WorkerState {
    desired_active: bool,
    interval_ms: u64,
    baseline: Option<PostureBaseline>,
    downloading: bool,
    last_error: Option<String>,
    tracker: DebouncedPostureTracker,
    stop_requested: bool,
}

pub struct PostureManager {
    data_dir: PathBuf,
    shared: Arc<(Mutex<WorkerState>, Condvar)>,
}

impl PostureManager {
    pub fn new(data_dir: &Path, baseline: Option<PostureBaseline>) -> Self {
        let shared = Arc::new((
            Mutex::new(WorkerState {
                desired_active: false,
                interval_ms: 2000,
                baseline,
                downloading: false,
                last_error: None,
                tracker: DebouncedPostureTracker::new(),
                stop_requested: false,
            }),
            Condvar::new(),
        ));

        let thread_shared = Arc::clone(&shared);
        let thread_dir = data_dir.to_path_buf();
        std::thread::spawn(move || worker_loop(thread_dir, thread_shared));

        Self {
            data_dir: data_dir.to_path_buf(),
            shared,
        }
    }

    pub fn set_baseline(&self, baseline: Option<PostureBaseline>) {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.baseline = baseline;
        st.last_error = None;
        cvar.notify_all();
    }

    pub fn start_monitoring(&self, low_power: bool) {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.tracker.reset();
        st.last_error = None;
        if st.baseline.is_none() {
            st.desired_active = false;
            st.tracker.current_status = "uncalibrated".into();
        } else if !verify_model_file(&model_file_path(&self.data_dir))
            || resolve_ort_library(&self.data_dir).is_none()
        {
            st.desired_active = false;
            st.tracker.current_status = "missing_model".into();
        } else {
            st.interval_ms = if low_power { 3500 } else { 2000 };
            st.desired_active = true;
            st.tracker.current_status = "initializing".into();
        }
        cvar.notify_all();
    }

    pub fn set_paused_or_stop(&self, stop_permanently: bool) -> PostureLiveSnapshot {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.desired_active = false;
        if stop_permanently {
            st.tracker.current_status = "off".into();
            st.tracker.alert_active = false;
            st.tracker.alert_reason = None;
        } else if st.tracker.current_status != "off" {
            st.tracker.current_status = "paused".into();
            st.tracker.alert_active = false;
            st.tracker.alert_reason = None;
        }
        let snap = st.tracker.snapshot();
        cvar.notify_all();
        snap
    }

    pub fn set_paused(&self, paused: bool, low_power: bool) {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        if paused {
            st.desired_active = false;
            st.tracker.current_status = "paused".into();
            st.tracker.alert_active = false;
            st.tracker.alert_reason = None;
        } else if st.baseline.is_some()
            && verify_model_file(&model_file_path(&self.data_dir))
            && resolve_ort_library(&self.data_dir).is_some()
        {
            st.interval_ms = if low_power { 3500 } else { 2000 };
            st.desired_active = true;
            st.tracker.current_status = "initializing".into();
        }
        cvar.notify_all();
    }

    pub fn snooze(&self, minutes: u64) -> PostureLiveSnapshot {
        let (lock, _) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.tracker.snooze(minutes);
        st.tracker.snapshot()
    }

    pub fn live_snapshot(&self) -> PostureLiveSnapshot {
        let (lock, _) = &*self.shared;
        let st = lock.lock().unwrap();
        st.tracker.snapshot()
    }

    pub fn runtime_status(&self) -> PostureRuntimeStatus {
        let (lock, _) = &*self.shared;
        let st = lock.lock().unwrap();
        let model_path = model_file_path(&self.data_dir);
        let runtime_path = resolve_ort_library(&self.data_dir);
        let cam = find_capture_camera().map(|(_, p)| p);
        PostureRuntimeStatus {
            model_ready: verify_model_file(&model_path),
            runtime_ready: runtime_path.is_some(),
            downloading: st.downloading,
            model_path: model_path.to_string_lossy().to_string(),
            runtime_path: runtime_path.map(|p| p.to_string_lossy().to_string()),
            has_baseline: st.baseline.is_some(),
            baseline: st.baseline.clone(),
            camera_device: cam,
            last_error: st.last_error.clone(),
            live_status: st.tracker.current_status.clone(),
        }
    }

    pub fn prepare_model(&self) -> Result<PostureRuntimeStatus, String> {
        {
            let (lock, _) = &*self.shared;
            let mut st = lock.lock().unwrap();
            st.downloading = true;
            st.last_error = None;
        }
        let res = ensure_model_and_runtime(&self.data_dir);
        {
            let (lock, _) = &*self.shared;
            let mut st = lock.lock().unwrap();
            st.downloading = false;
            if let Err(ref err) = res {
                st.last_error = Some(err.clone());
            }
        }
        res?;
        Ok(self.runtime_status())
    }

    /// Probes one pose frame from webcam (keypoints ONLY; frame dropped immediately).
    pub fn probe_pose_once(&self) -> Result<PosturePoseSample, String> {
        let _ = get_or_init_ort_env(&self.data_dir)?;
        let mut session = OrtPoseSession::load(&self.data_dir)?;
        let mut cam = ActiveCamera::open(3)?;
        let (rgb, w, h) = cam.capture_rgb()?;
        drop(cam); // Release camera hardware immediately after probe

        let (inp, px, py, sw, sh) = letterbox_rgb_192(&rgb, w, h);
        let keypoints = session.infer(&inp, px, py, sw, sh)?;
        let baseline_opt = self.shared.0.lock().unwrap().baseline.clone();
        let detected = extract_geometry(&keypoints).is_some();
        let issue = if detected {
            baseline_opt
                .as_ref()
                .map(|b| evaluate_keypoints(b, &keypoints))
                .and_then(|kind| kind.reason_cn().map(|s| s.to_string()))
        } else {
            None
        };

        Ok(PosturePoseSample {
            ok: true,
            detected,
            keypoints,
            issue,
            message: if detected {
                Some("已识别到坐姿关键点".into())
            } else {
                Some("画面中未清晰检测到人脸与肩部，请调整机位或光线".into())
            },
        })
    }

    /// Samples ~5 pose frames over ~1.5s, computes median baseline, saves to SQLite, releases camera.
    pub fn calibrate_and_save(&self, conn: &Connection) -> Result<PostureRuntimeStatus, String> {
        let _ = get_or_init_ort_env(&self.data_dir)?;
        let mut session = OrtPoseSession::load(&self.data_dir)?;
        let mut cam = ActiveCamera::open(4)?;
        let mut collected = Vec::with_capacity(6);

        for attempt in 0..8 {
            if let Ok((rgb, w, h)) = cam.capture_rgb() {
                let (inp, px, py, sw, sh) = letterbox_rgb_192(&rgb, w, h);
                if let Ok(kp) = session.infer(&inp, px, py, sw, sh) {
                    if extract_geometry(&kp).is_some() {
                        collected.push(kp);
                    }
                }
            }
            if collected.len() >= 5 {
                break;
            }
            if attempt < 7 {
                std::thread::sleep(Duration::from_millis(220));
            }
        }
        drop(cam); // Release hardware LED immediately

        let baseline = build_baseline_from_samples(&collected)?;
        let json = serde_json::to_string(&baseline).map_err(|e| e.to_string())?;
        store::set_kv(conn, BASELINE_KV_KEY, &json)?;
        self.set_baseline(Some(baseline));
        Ok(self.runtime_status())
    }

    pub fn shutdown(&self) {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.desired_active = false;
        st.stop_requested = true;
        cvar.notify_all();
    }
}

fn worker_loop(data_dir: PathBuf, shared: Arc<(Mutex<WorkerState>, Condvar)>) {
    let (lock, cvar) = &*shared;
    let mut camera: Option<ActiveCamera> = None;
    let mut pose_session: Option<OrtPoseSession> = None;

    loop {
        let (should_run, interval_ms, baseline) = {
            let mut st = lock.lock().unwrap();
            while !st.stop_requested && !st.desired_active {
                // Ensure hardware camera is strictly released when idle/paused/resting
                drop(camera.take());
                st = cvar.wait(st).unwrap();
            }
            if st.stop_requested {
                break;
            }
            (st.desired_active, st.interval_ms, st.baseline.clone())
        };

        if !should_run {
            drop(camera.take());
            continue;
        }

        if is_on_low_battery() {
            drop(camera.take());
            let mut st = lock.lock().unwrap();
            st.tracker.current_status = "low_battery".into();
            let _ = cvar.wait_timeout(st, Duration::from_secs(10)).unwrap();
            continue;
        }

        if pose_session.is_none() {
            match OrtPoseSession::load(&data_dir) {
                Ok(sess) => pose_session = Some(sess),
                Err(err) => {
                    let mut st = lock.lock().unwrap();
                    st.desired_active = false;
                    st.last_error = Some(err);
                    st.tracker.current_status = "missing_model".into();
                    continue;
                }
            }
        }

        if camera.is_none() {
            match ActiveCamera::open(3) {
                Ok(cam) => camera = Some(cam),
                Err(err) => {
                    let mut st = lock.lock().unwrap();
                    st.desired_active = false;
                    st.last_error = Some(err);
                    st.tracker.current_status = "no_camera".into();
                    continue;
                }
            }
        }

        let frame_res = if let (Some(cam), Some(sess), Some(base)) =
            (camera.as_mut(), pose_session.as_mut(), baseline.as_ref())
        {
            match cam.capture_rgb() {
                Ok((rgb, w, h)) => {
                    let (inp, px, py, sw, sh) = letterbox_rgb_192(&rgb, w, h);
                    sess.infer(&inp, px, py, sw, sh)
                        .map(|kp| evaluate_keypoints(base, &kp))
                }
                Err(err) => Err(err),
            }
        } else {
            Err("坐姿引擎尚未初始化".into())
        };

        {
            let mut st = lock.lock().unwrap();
            if st.desired_active && !st.stop_requested {
                match frame_res {
                    Ok(kind) => {
                        st.last_error = None;
                        st.tracker.record_sample(kind, Instant::now());
                    }
                    Err(err) => {
                        st.last_error = Some(err);
                        drop(camera.take());
                    }
                }
            }
            if st.desired_active && !st.stop_requested {
                let _ = cvar.wait_timeout(st, Duration::from_millis(interval_ms)).unwrap();
            }
        }
    }

    drop(camera.take());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_pose(
        nose: (f32, f32, f32),
        left_eye: (f32, f32, f32),
        right_eye: (f32, f32, f32),
        left_sh: (f32, f32, f32),
        right_sh: (f32, f32, f32),
    ) -> Vec<[f32; 3]> {
        let mut kp = vec![[0.0, 0.0, 0.0]; 17];
        kp[0] = [nose.0, nose.1, nose.2];
        kp[1] = [left_eye.0, left_eye.1, left_eye.2];
        kp[2] = [right_eye.0, right_eye.1, right_eye.2];
        kp[5] = [left_sh.0, left_sh.1, left_sh.2];
        kp[6] = [right_sh.0, right_sh.1, right_sh.2];
        kp
    }

    fn upright_pose() -> Vec<[f32; 3]> {
        make_pose(
            (0.42, 0.50, 0.9),
            (0.37, 0.46, 0.9),
            (0.37, 0.54, 0.9),
            (0.68, 0.34, 0.8),
            (0.68, 0.66, 0.8),
        )
    }

    #[test]
    fn baseline_calibration_and_posture_classification() {
        let samples = vec![upright_pose(), upright_pose(), upright_pose()];
        let baseline = build_baseline_from_samples(&samples).unwrap();
        assert_eq!(evaluate_keypoints(&baseline, &upright_pose()), AssessmentKind::Ok);

        // Slouch / head drop downward
        let slouch = make_pose(
            (0.54, 0.50, 0.9),
            (0.49, 0.46, 0.9),
            (0.49, 0.54, 0.9),
            (0.75, 0.34, 0.8),
            (0.75, 0.66, 0.8),
        );
        assert_eq!(evaluate_keypoints(&baseline, &slouch), AssessmentKind::Slouch);

        // Too close to screen
        let too_close = make_pose(
            (0.42, 0.50, 0.9),
            (0.37, 0.44, 0.9),
            (0.37, 0.56, 0.9),
            (0.70, 0.25, 0.8),
            (0.70, 0.75, 0.8),
        );
        assert_eq!(evaluate_keypoints(&baseline, &too_close), AssessmentKind::TooClose);

        // Head/shoulder tilt > 12 degrees
        let tilted = make_pose(
            (0.43, 0.50, 0.9),
            (0.36, 0.46, 0.9),
            (0.40, 0.54, 0.9),
            (0.64, 0.34, 0.8),
            (0.73, 0.66, 0.8),
        );
        assert_eq!(evaluate_keypoints(&baseline, &tilted), AssessmentKind::Tilt);

        // Away (low confidence)
        let away = vec![[0.0, 0.0, 0.05]; 17];
        assert_eq!(evaluate_keypoints(&baseline, &away), AssessmentKind::Away);
    }

    #[test]
    fn debounce_15_seconds_and_snooze_behavior() {
        let mut tracker = DebouncedPostureTracker::new();
        let t0 = Instant::now();

        for sec in [0, 2, 4, 6, 8, 10, 12, 14] {
            tracker.record_sample(AssessmentKind::Slouch, t0 + Duration::from_secs(sec));
            assert!(!tracker.alert_active, "should not alert before 15s (sec={sec})");
        }
        tracker.record_sample(AssessmentKind::Slouch, t0 + Duration::from_secs(15));
        assert!(tracker.alert_active);
        assert_eq!(tracker.alerts_count, 1);

        // Sitting upright clears alert immediately
        tracker.record_sample(AssessmentKind::Ok, t0 + Duration::from_secs(17));
        assert!(!tracker.alert_active);

        // Trigger again and snooze for 5 minutes
        tracker.record_sample(AssessmentKind::Tilt, t0 + Duration::from_secs(20));
        tracker.record_sample(AssessmentKind::Tilt, t0 + Duration::from_secs(36));
        assert!(tracker.alert_active);
        assert_eq!(tracker.alerts_count, 2);
        tracker.snooze(5);
        assert!(!tracker.alert_active);
    }

    #[test]
    fn yuyv_and_letterbox_preprocess_preserve_dimensions() {
        // 4x2 YUYV buffer -> 8 RGB pixels = 24 bytes
        let yuyv = vec![128u8; 4 * 2 * 2];
        let rgb = yuyv_to_rgb(&yuyv, 4, 2).unwrap();
        assert_eq!(rgb.len(), 4 * 2 * 3);
        let (out, px, py, sw, sh) = letterbox_rgb_192(&rgb, 320, 240); // mismatch -> zeros safe
        assert_eq!(out.len(), 192 * 192 * 3);
        assert!((px - 0.0).abs() < 1e-6);
        assert!((sw - 1.0).abs() < 1e-6);
        assert!((py - 0.0).abs() < 1e-6);
        assert!((sh - 1.0).abs() < 1e-6);

        let full = vec![200u8; 320 * 240 * 3];
        let (out2, px2, py2, sw2, sh2) = letterbox_rgb_192(&full, 320, 240);
        assert_eq!(out2.len(), 192 * 192 * 3);
        assert!((px2 - 0.0).abs() < 1e-6);
        assert!((sw2 - 1.0).abs() < 1e-6);
        assert!(py2 > 0.1 && sh2 > 0.7 && sh2 < 0.8);
    }

    #[test]
    #[ignore]
    fn real_ort_movenet_smoke_test() {
        let dir = std::env::temp_dir().join("lumina-ort-smoke");
        let (ort_path, model_path) = ensure_model_and_runtime(&dir).expect("ensure model & ORT");
        assert!(ort_path.exists());
        assert!(model_path.exists());
        let mut sess = OrtPoseSession::load(&dir).expect("load MoveNet ONNX session");
        let dummy_rgb = vec![128u8; 320 * 240 * 3];
        let (inp, px, py, sw, sh) = letterbox_rgb_192(&dummy_rgb, 320, 240);
        let kp = sess.infer(&inp, px, py, sw, sh).expect("infer 17 keypoints");
        assert_eq!(kp.len(), 17);
        let _ = fs::remove_dir_all(&dir);
    }
}
