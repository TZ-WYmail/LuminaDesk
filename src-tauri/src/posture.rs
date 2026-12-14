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
    pub last_sample: Option<PosturePoseSample>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosturePoseSample {
    pub ok: bool,
    pub detected: bool,
    pub keypoints: Vec<[f32; 3]>, // [y, x, score] normalized 0..1
    pub face_score: f32,
    pub shoulder_score: f32,
    pub luma_avg: f32,
    pub issue: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosturePreviewSnapshot {
    pub active: bool,
    pub remaining_sec: u64,
    pub camera_open: bool,
    pub sample: Option<PosturePoseSample>,
    pub frame_data_url: Option<String>,
    pub last_error: Option<String>,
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

pub fn find_capture_cameras() -> Vec<(usize, String)> {
    let mut found = Vec::new();
    for index in 0..10 {
        let Ok(dev) = Device::new(index) else {
            continue;
        };
        let Ok(caps) = dev.query_caps() else {
            continue;
        };
        if caps
            .capabilities
            .contains(kodecs_v4l::capability::Flags::VIDEO_CAPTURE)
            && dev.enum_formats().map(|f| !f.is_empty()).unwrap_or(false)
        {
            found.push((index, format!("/dev/video{index}")));
        }
    }
    found
}

pub fn find_capture_camera() -> Option<(usize, String)> {
    find_capture_cameras().into_iter().next()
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
            .with_parallel_execution(false)
            .map_err(|e| format!("设置顺序推理失败: {e}"))?
            .with_intra_threads(1)
            .map_err(|e| format!("设置单线程推理失败: {e}"))?
            .with_inter_threads(1)
            .map_err(|e| format!("设置单线程图调度失败: {e}"))?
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
    fn open_device_with_fourcc(
        index: usize,
        device_path: &str,
        target_fourcc: FourCC,
        warmup_frames: usize,
    ) -> Result<Self, String> {
        let dev = Device::new(index).map_err(|e| format!("打开 {device_path} 失败: {e}"))?;
        let mut fmt = dev
            .format()
            .unwrap_or_else(|_| Format::new(320, 240, target_fourcc));
        fmt.width = 320;
        fmt.height = 240;
        fmt.fourcc = target_fourcc;
        let negotiated = dev
            .set_format(&fmt)
            .map_err(|e| format!("设置 {device_path} 320x240 采集格式失败: {e}"))?;

        let mut stream = Stream::with_buffers(&dev, Type::VideoCapture, 3)
            .map_err(|e| format!("分配 {device_path} 采集缓冲失败: {e}"))?;
        stream.set_timeout(Duration::from_millis(2000));
        let mut streaming = stream
            .start()
            .map_err(|(e, _)| format!("启动 {device_path} 采集失败: {e}"))?;

        let mut got_any = false;
        for _ in 0..warmup_frames {
            if streaming.next_frame().is_ok() {
                got_any = true;
            }
        }
        if warmup_frames > 0 && !got_any {
            return Err(format!(
                "摄像头 {device_path} ({}) 预热超时，未返回图像帧",
                String::from_utf8_lossy(&negotiated.fourcc.repr)
            ));
        }

        Ok(Self {
            _device_path: device_path.to_string(),
            width: negotiated.width.max(1),
            height: negotiated.height.max(1),
            fourcc: negotiated.fourcc.repr,
            stream: streaming,
            _dev: dev,
        })
    }

    fn open(warmup_frames: usize) -> Result<Self, String> {
        let candidates = find_capture_cameras();
        if candidates.is_empty() {
            return Err(
                "未检测到可用摄像头 (/dev/video*)，请检查连接、隐私开关或 video 组权限".into(),
            );
        }

        let mut errors = Vec::new();
        for (index, device_path) in candidates {
            let Ok(dev) = Device::new(index) else {
                errors.push(format!("{device_path}: 无法打开设备"));
                continue;
            };
            let Ok(formats) = dev.enum_formats() else {
                errors.push(format!("{device_path}: 无法枚举像素格式"));
                continue;
            };
            let mut preferred = Vec::new();
            if formats.iter().any(|f| f.fourcc.repr == *b"YUYV") {
                preferred.push(FourCC::new(b"YUYV"));
            }
            if formats.iter().any(|f| f.fourcc.repr == *b"MJPG") {
                preferred.push(FourCC::new(b"MJPG"));
            }
            if preferred.is_empty() {
                if let Some(first) = formats.first() {
                    preferred.push(first.fourcc);
                } else {
                    errors.push(format!("{device_path}: 无可用像素格式"));
                    continue;
                }
            }
            drop(dev);

            for fourcc in preferred {
                match Self::open_device_with_fourcc(index, &device_path, fourcc, warmup_frames) {
                    Ok(cam) => return Ok(cam),
                    Err(err) => errors.push(err),
                }
            }
        }

        Err(format!("无法启动摄像头: {}", errors.join("；")))
    }

    fn capture_rgb(&mut self) -> Result<(Vec<u8>, u32, u32), String> {
        let (buf, meta) = match self.stream.next_frame() {
            Ok(pair) => pair,
            Err(err) if err.kind() == std::io::ErrorKind::TimedOut => self
                .stream
                .next_frame()
                .map_err(|e| format!("读取摄像头帧超时 ({}): {e}", self._device_path))?,
            Err(err) => return Err(format!("读取摄像头帧失败 ({}): {err}", self._device_path)),
        };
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
        return Err(
            "未能清晰捕捉到面部与眼部特征，请确认摄像头未被遮挡、面向屏幕且光线充足后再定标"
                .into(),
        );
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

fn average_luma(rgb: &[u8]) -> f32 {
    if rgb.len() < 3 {
        return 0.0;
    }
    let mut sum = 0f64;
    let mut count = 0u64;
    let mut i = 0usize;
    while i + 2 < rgb.len() {
        let r = rgb[i] as f64;
        let g = rgb[i + 1] as f64;
        let b = rgb[i + 2] as f64;
        sum += 0.299 * r + 0.587 * g + 0.114 * b;
        count += 1;
        i += 24; // sample every 8th pixel for near-zero CPU cost
    }
    if count == 0 {
        0.0
    } else {
        (sum / count as f64) as f32
    }
}

fn build_pose_sample(
    keypoints: Vec<[f32; 3]>,
    rgb: &[u8],
    baseline_opt: Option<&PostureBaseline>,
) -> PosturePoseSample {
    let luma_avg = average_luma(rgb);
    let face_score = if keypoints.len() >= 3 {
        (keypoints[0][2] + keypoints[1][2] + keypoints[2][2]) / 3.0
    } else {
        0.0
    };
    let shoulder_score = if keypoints.len() >= 7 {
        (keypoints[5][2] + keypoints[6][2]) / 2.0
    } else {
        0.0
    };
    let detected = extract_geometry(&keypoints).is_some();
    let issue = if detected {
        baseline_opt
            .map(|b| evaluate_keypoints(b, &keypoints))
            .and_then(|kind| kind.reason_cn().map(|s| s.to_string()))
    } else {
        None
    };

    let message = if luma_avg < 18.0 {
        format!(
            "画面过暗（亮度 {:.0}），请开启照明或检查摄像头物理遮挡",
            luma_avg
        )
    } else if !detected {
        "未检测到清晰人脸，请面向镜头并保持居中".into()
    } else if shoulder_score < 0.20 {
        "已识别面部，建议略微后退或调整俯仰角露出双肩".into()
    } else if let Some(ref iss) = issue {
        iss.clone()
    } else {
        "面部与双肩均已清晰入镜，随时可以开始定标".into()
    };

    PosturePoseSample {
        ok: true,
        detected,
        keypoints,
        face_score,
        shoulder_score,
        luma_avg,
        issue,
        message: Some(message),
    }
}

/// Encodes an RGB24 frame into a top-down 24-bit BMP data URL strictly in memory
/// (capped at width 320 to keep IPC bandwidth & memory negligible).
pub fn encode_rgb_bmp_data_url(rgb: &[u8], src_w: u32, src_h: u32) -> Option<String> {
    if src_w == 0 || src_h == 0 {
        return None;
    }
    let expected_src = (src_w as usize)
        .checked_mul(src_h as usize)?
        .checked_mul(3)?;
    if rgb.len() < expected_src {
        return None;
    }

    let (dst_w, dst_h) = if src_w > 320 {
        let h = ((src_h as f64 * 320.0) / src_w as f64).round().max(1.0) as u32;
        (320u32, h)
    } else {
        (src_w, src_h)
    };
    let row_stride = ((dst_w as usize) * 3 + 3) & !3;
    let pixel_bytes = row_stride * (dst_h as usize);
    let file_size = 54 + pixel_bytes;

    let mut bmp = Vec::with_capacity(file_size);
    // BITMAPFILEHEADER (14 bytes)
    bmp.extend_from_slice(b"BM");
    bmp.extend_from_slice(&(file_size as u32).to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&54u32.to_le_bytes());
    // BITMAPINFOHEADER (40 bytes) — negative height for top-down row order
    bmp.extend_from_slice(&40u32.to_le_bytes());
    bmp.extend_from_slice(&(dst_w as i32).to_le_bytes());
    bmp.extend_from_slice(&(-(dst_h as i32)).to_le_bytes());
    bmp.extend_from_slice(&1u16.to_le_bytes()); // planes
    bmp.extend_from_slice(&24u16.to_le_bytes()); // bit count
    bmp.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    bmp.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());
    bmp.extend_from_slice(&0u32.to_le_bytes());

    let pad = row_stride - (dst_w as usize) * 3;
    let mut row = vec![0u8; row_stride];
    for dy in 0..dst_h {
        let sy = ((dy as u64 * src_h as u64) / dst_h as u64) as usize;
        for dx in 0..dst_w {
            let sx = ((dx as u64 * src_w as u64) / dst_w as u64) as usize;
            let s_idx = (sy * src_w as usize + sx) * 3;
            let d_idx = (dx as usize) * 3;
            row[d_idx] = rgb[s_idx + 2]; // B
            row[d_idx + 1] = rgb[s_idx + 1]; // G
            row[d_idx + 2] = rgb[s_idx]; // R
        }
        if pad > 0 {
            for b in &mut row[(dst_w as usize) * 3..row_stride] {
                *b = 0;
            }
        }
        bmp.extend_from_slice(&row);
    }

    Some(format!(
        "data:image/bmp;base64,{}",
        crate::timelapse::base64_encode(&bmp)
    ))
}

struct WorkerState {
    desired_active: bool,
    preview_deadline: Option<Instant>,
    preview_sample: Option<PosturePoseSample>,
    preview_frame_data_url: Option<String>,
    calibration_active: bool,
    camera_held: bool,
    interval_ms: u64,
    baseline: Option<PostureBaseline>,
    downloading: bool,
    last_error: Option<String>,
    tracker: DebouncedPostureTracker,
    stop_requested: bool,
}

struct CalibrationGuard<'a> {
    shared: &'a (Mutex<WorkerState>, Condvar),
    session_slot: &'a Mutex<Option<OrtPoseSession>>,
}

impl<'a> CalibrationGuard<'a> {
    fn acquire(
        shared: &'a (Mutex<WorkerState>, Condvar),
        session_slot: &'a Mutex<Option<OrtPoseSession>>,
    ) -> Self {
        let (lock, cvar) = shared;
        let mut st = lock.lock().unwrap();
        st.calibration_active = true;
        cvar.notify_all();
        // Wait briefly for worker_loop to release /dev/video* so calibration never hits EBUSY.
        let deadline = Instant::now() + Duration::from_millis(2500);
        while st.camera_held && !st.stop_requested {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            let (next, _) = cvar.wait_timeout(st, deadline - now).unwrap();
            st = next;
        }
        Self {
            shared,
            session_slot,
        }
    }
}

impl Drop for CalibrationGuard<'_> {
    fn drop(&mut self) {
        let (lock, cvar) = self.shared;
        let mut st = lock.lock().unwrap();
        st.calibration_active = false;
        let should_release_session = !st.desired_active;
        cvar.notify_all();
        drop(st);
        if should_release_session {
            // Drop ORT session memory immediately when posture monitoring is idle.
            *self.session_slot.lock().unwrap() = None;
        }
    }
}

pub struct PostureManager {
    data_dir: PathBuf,
    shared: Arc<(Mutex<WorkerState>, Condvar)>,
    session: Arc<Mutex<Option<OrtPoseSession>>>,
}

impl PostureManager {
    pub fn new(data_dir: &Path, baseline: Option<PostureBaseline>) -> Self {
        let shared = Arc::new((
            Mutex::new(WorkerState {
                desired_active: false,
                preview_deadline: None,
                preview_sample: None,
                preview_frame_data_url: None,
                calibration_active: false,
                camera_held: false,
                interval_ms: 2000,
                baseline,
                downloading: false,
                last_error: None,
                tracker: DebouncedPostureTracker::new(),
                stop_requested: false,
            }),
            Condvar::new(),
        ));
        let session = Arc::new(Mutex::new(None));

        let thread_shared = Arc::clone(&shared);
        let thread_session = Arc::clone(&session);
        let thread_dir = data_dir.to_path_buf();
        std::thread::spawn(move || worker_loop(thread_dir, thread_shared, thread_session));

        Self {
            data_dir: data_dir.to_path_buf(),
            shared,
            session,
        }
    }

    fn run_inference(
        &self,
        rgb: &[u8],
        w: u32,
        h: u32,
    ) -> Result<Vec<[f32; 3]>, String> {
        let (inp, px, py, sw, sh) = letterbox_rgb_192(rgb, w, h);
        let mut slot = self.session.lock().unwrap();
        if slot.is_none() {
            *slot = Some(OrtPoseSession::load(&self.data_dir)?);
        }
        slot.as_mut()
            .unwrap()
            .infer(&inp, px, py, sw, sh)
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
            last_sample: None,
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

    pub fn start_preview(&self, duration_secs: u64) -> Result<PosturePreviewSnapshot, String> {
        if !verify_model_file(&model_file_path(&self.data_dir))
            || resolve_ort_library(&self.data_dir).is_none()
        {
            return Err("坐姿模型或 ONNX Runtime 尚未就绪，请先下载模型".into());
        }
        let secs = duration_secs.clamp(5, 60);
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.last_error = None;
        st.preview_sample = None;
        st.preview_frame_data_url = None;
        st.preview_deadline = Some(Instant::now() + Duration::from_secs(secs));
        cvar.notify_all();
        Ok(PosturePreviewSnapshot {
            active: true,
            remaining_sec: secs,
            camera_open: st.camera_held,
            sample: None,
            frame_data_url: None,
            last_error: None,
        })
    }

    pub fn stop_preview(&self) -> PosturePreviewSnapshot {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.preview_deadline = None;
        st.preview_frame_data_url = None;
        cvar.notify_all();
        PosturePreviewSnapshot {
            active: false,
            remaining_sec: 0,
            camera_open: st.desired_active && st.camera_held,
            sample: st.preview_sample.clone(),
            frame_data_url: None,
            last_error: st.last_error.clone(),
        }
    }

    pub fn preview_snapshot(&self) -> PosturePreviewSnapshot {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        let now = Instant::now();
        let remaining_sec = match st.preview_deadline {
            Some(deadline) if deadline > now => deadline.duration_since(now).as_secs().max(1),
            Some(_) => {
                st.preview_deadline = None;
                st.preview_frame_data_url = None;
                cvar.notify_all();
                0
            }
            None => 0,
        };
        PosturePreviewSnapshot {
            active: remaining_sec > 0,
            remaining_sec,
            camera_open: st.camera_held,
            sample: st.preview_sample.clone(),
            frame_data_url: if remaining_sec > 0 {
                st.preview_frame_data_url.clone()
            } else {
                None
            },
            last_error: st.last_error.clone(),
        }
    }

    /// Probes one pose frame from webcam (keypoints ONLY; frame dropped immediately).
    pub fn probe_pose_once(&self) -> Result<PosturePoseSample, String> {
        let _guard = CalibrationGuard::acquire(&self.shared, &self.session);
        let _ = get_or_init_ort_env(&self.data_dir)?;
        let mut cam = ActiveCamera::open(4)?;
        let (rgb, w, h) = cam.capture_rgb()?;
        drop(cam); // Release camera hardware immediately after probe

        let keypoints = self.run_inference(&rgb, w, h)?;
        let baseline_opt = self.shared.0.lock().unwrap().baseline.clone();
        Ok(build_pose_sample(keypoints, &rgb, baseline_opt.as_ref()))
    }

    /// Samples ~5 pose frames over ~1.5s, computes median baseline, saves to SQLite, releases camera.
    pub fn calibrate_and_save(&self, conn: &Connection) -> Result<PostureRuntimeStatus, String> {
        {
            let (lock, cvar) = &*self.shared;
            let mut st = lock.lock().unwrap();
            st.preview_deadline = None;
            st.preview_frame_data_url = None;
            st.last_error = None;
            cvar.notify_all();
        }
        let _guard = CalibrationGuard::acquire(&self.shared, &self.session);
        let _ = get_or_init_ort_env(&self.data_dir)?;
        let mut cam = ActiveCamera::open(5)?;
        let mut collected = Vec::with_capacity(6);
        let mut last_sample: Option<PosturePoseSample> = None;

        for attempt in 0..10 {
            if let Ok((rgb, w, h)) = cam.capture_rgb() {
                if let Ok(kp) = self.run_inference(&rgb, w, h) {
                    let sample = build_pose_sample(kp.clone(), &rgb, None);
                    if sample.detected {
                        collected.push(kp);
                    }
                    last_sample = Some(sample);
                }
            }
            if collected.len() >= 5 {
                break;
            }
            if attempt < 9 {
                std::thread::sleep(Duration::from_millis(160));
            }
        }
        drop(cam); // Release hardware LED immediately

        let baseline = build_baseline_from_samples(&collected)?;
        let json = serde_json::to_string(&baseline).map_err(|e| e.to_string())?;
        store::set_kv(conn, BASELINE_KV_KEY, &json)?;
        self.set_baseline(Some(baseline));

        let mut status = self.runtime_status();
        status.last_sample = last_sample;
        Ok(status)
    }

    pub fn shutdown(&self) {
        let (lock, cvar) = &*self.shared;
        let mut st = lock.lock().unwrap();
        st.desired_active = false;
        st.preview_deadline = None;
        st.preview_frame_data_url = None;
        st.stop_requested = true;
        cvar.notify_all();
    }
}

fn worker_loop(
    data_dir: PathBuf,
    shared: Arc<(Mutex<WorkerState>, Condvar)>,
    session_slot: Arc<Mutex<Option<OrtPoseSession>>>,
) {
    let (lock, cvar) = &*shared;
    let mut camera: Option<ActiveCamera> = None;

    loop {
        let (should_monitor, should_preview, interval_ms, baseline) = {
            let mut st = lock.lock().unwrap();
            loop {
                let now = Instant::now();
                let preview_live = match st.preview_deadline {
                    Some(deadline) if deadline > now => true,
                    Some(_) => {
                        st.preview_deadline = None;
                        st.preview_frame_data_url = None;
                        false
                    }
                    None => false,
                };
                if st.stop_requested {
                    break;
                }
                if !st.calibration_active && (st.desired_active || preview_live) {
                    break;
                }
                // Ensure hardware camera is strictly released when idle/paused/resting/calibrating.
                if camera.take().is_some() || st.camera_held {
                    st.camera_held = false;
                    cvar.notify_all();
                }
                let drop_session = !st.desired_active && !preview_live && !st.calibration_active;
                if drop_session {
                    st.preview_frame_data_url = None;
                    drop(st);
                    *session_slot.lock().unwrap() = None;
                    st = lock.lock().unwrap();
                    let still_idle = !st.stop_requested
                        && !st.desired_active
                        && !st.calibration_active
                        && st.preview_deadline.is_none_or(|d| d <= Instant::now());
                    if !still_idle {
                        continue;
                    }
                }
                st = cvar.wait(st).unwrap();
            }
            if st.stop_requested {
                break;
            }
            let preview_live = st
                .preview_deadline
                .is_some_and(|deadline| deadline > Instant::now());
            (
                st.desired_active && !st.calibration_active,
                preview_live && !st.calibration_active,
                st.interval_ms,
                st.baseline.clone(),
            )
        };

        if !should_monitor && !should_preview {
            drop(camera.take());
            let mut st = lock.lock().unwrap();
            st.camera_held = false;
            cvar.notify_all();
            continue;
        }

        if should_monitor && !should_preview && is_on_low_battery() {
            drop(camera.take());
            let mut st = lock.lock().unwrap();
            st.camera_held = false;
            st.tracker.current_status = "low_battery".into();
            cvar.notify_all();
            let _ = cvar.wait_timeout(st, Duration::from_secs(10)).unwrap();
            continue;
        }

        {
            let load_err = {
                let mut slot = session_slot.lock().unwrap();
                if slot.is_none() {
                    match OrtPoseSession::load(&data_dir) {
                        Ok(sess) => {
                            *slot = Some(sess);
                            None
                        }
                        Err(err) => Some(err),
                    }
                } else {
                    None
                }
            };
            if let Some(err) = load_err {
                let mut st = lock.lock().unwrap();
                if should_preview {
                    st.preview_deadline = None;
                }
                if should_monitor {
                    st.desired_active = false;
                    st.tracker.current_status = "missing_model".into();
                }
                st.last_error = Some(err);
                cvar.notify_all();
                continue;
            }
        }

        if camera.is_none() {
            {
                let mut st = lock.lock().unwrap();
                let preview_live = st
                    .preview_deadline
                    .is_some_and(|deadline| deadline > Instant::now());
                if st.calibration_active
                    || st.stop_requested
                    || (!st.desired_active && !preview_live)
                {
                    continue;
                }
                st.camera_held = true;
            }
            match ActiveCamera::open(3) {
                Ok(cam) => {
                    camera = Some(cam);
                    let mut st = lock.lock().unwrap();
                    st.last_error = None;
                    cvar.notify_all();
                }
                Err(err) => {
                    let mut st = lock.lock().unwrap();
                    st.camera_held = false;
                    if should_preview {
                        st.preview_deadline = None;
                    }
                    if should_monitor {
                        st.desired_active = false;
                        st.tracker.current_status = "no_camera".into();
                    }
                    st.last_error = Some(err);
                    cvar.notify_all();
                    continue;
                }
            }
        }

        let frame_res = if let Some(cam) = camera.as_mut() {
            match cam.capture_rgb() {
                Ok((rgb, w, h)) => {
                    let preview_url = if should_preview {
                        encode_rgb_bmp_data_url(&rgb, w, h)
                    } else {
                        None
                    };
                    let (inp, px, py, sw, sh) = letterbox_rgb_192(&rgb, w, h);
                    let infer_res = {
                        let mut slot = session_slot.lock().unwrap();
                        match slot.as_mut() {
                            Some(sess) => sess.infer(&inp, px, py, sw, sh),
                            None => Err("坐姿推理会话未加载".into()),
                        }
                    };
                    infer_res.map(|kp| {
                        let sample = build_pose_sample(kp.clone(), &rgb, baseline.as_ref());
                        let kind = baseline
                            .as_ref()
                            .map(|base| evaluate_keypoints(base, &kp));
                        (sample, kind, preview_url)
                    })
                }
                Err(err) => Err(err),
            }
        } else {
            Err("坐姿引擎尚未初始化".into())
        };

        {
            let mut st = lock.lock().unwrap();
            let now = Instant::now();
            let preview_still_live = st.preview_deadline.is_some_and(|d| d > now);
            if !st.calibration_active && !st.stop_requested {
                match frame_res {
                    Ok((sample, kind_opt, preview_url)) => {
                        st.last_error = None;
                        if preview_still_live {
                            st.preview_sample = Some(sample);
                            if preview_url.is_some() {
                                st.preview_frame_data_url = preview_url;
                            }
                        } else {
                            st.preview_frame_data_url = None;
                        }
                        if st.desired_active {
                            if let Some(kind) = kind_opt {
                                st.tracker.record_sample(kind, now);
                            }
                        }
                    }
                    Err(err) => {
                        st.last_error = Some(err);
                        st.preview_frame_data_url = None;
                        drop(camera.take());
                        st.camera_held = false;
                        cvar.notify_all();
                    }
                }
            }
            if !st.calibration_active && !st.stop_requested {
                let preview_live = st.preview_deadline.is_some_and(|d| d > Instant::now());
                if st.desired_active || preview_live {
                    let wait_ms = if preview_live { 380 } else { interval_ms };
                    let _ = cvar.wait_timeout(st, Duration::from_millis(wait_ms)).unwrap();
                }
            }
        }
    }

    drop(camera.take());
    let mut st = lock.lock().unwrap();
    st.camera_held = false;
    cvar.notify_all();
    drop(st);
    *session_slot.lock().unwrap() = None;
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
    fn bmp_data_url_encodes_top_down_bgr_with_padding() {
        // 3x2 RGB frame (row stride = 12 bytes with 3 bytes padding)
        let rgb = vec![
            255, 0, 0, 0, 255, 0, 0, 0, 255, // top row: R, G, B
            10, 20, 30, 40, 50, 60, 70, 80, 90, // bottom row
        ];
        let url = encode_rgb_bmp_data_url(&rgb, 3, 2).expect("bmp url");
        assert!(url.starts_with("data:image/bmp;base64,"));
        let b64 = url.trim_start_matches("data:image/bmp;base64,");
        // 54-byte header + 2 * 12-byte padded rows = 78 bytes -> 104 base64 chars;
        // bytes [0x42, 0x4d, 0x4e] ("BM" + size 78) encode to prefix "Qk1O".
        assert_eq!(b64.len(), 104);
        assert!(b64.starts_with("Qk1O"));
    }

    #[test]
    fn pose_sample_diagnostics_cover_dark_undetected_and_ready_states() {
        let dark = vec![5u8; 32 * 24 * 3];
        let dark_sample = build_pose_sample(vec![[0.0, 0.0, 0.05]; 17], &dark, None);
        assert!(dark_sample.luma_avg < 18.0);
        assert!(!dark_sample.detected);
        assert!(dark_sample
            .message
            .as_deref()
            .unwrap_or("")
            .contains("画面过暗"));

        let lit = vec![140u8; 32 * 24 * 3];
        let undetected = build_pose_sample(vec![[0.0, 0.0, 0.05]; 17], &lit, None);
        assert!(!undetected.detected);
        assert!(undetected
            .message
            .as_deref()
            .unwrap_or("")
            .contains("未检测到清晰人脸"));

        let mut face_only = vec![[0.0, 0.0, 0.05]; 17];
        face_only[0] = [0.42, 0.50, 0.9];
        face_only[1] = [0.37, 0.46, 0.9];
        face_only[2] = [0.37, 0.54, 0.9];
        let face_sample = build_pose_sample(face_only, &lit, None);
        assert!(face_sample.detected);
        assert!(face_sample.face_score > 0.8);
        assert!(face_sample.shoulder_score < 0.2);
        assert!(face_sample
            .message
            .as_deref()
            .unwrap_or("")
            .contains("双肩"));

        let full_sample = build_pose_sample(upright_pose(), &lit, None);
        assert!(full_sample.detected);
        assert!(full_sample.shoulder_score > 0.7);
        assert!(full_sample
            .message
            .as_deref()
            .unwrap_or("")
            .contains("随时可以开始定标"));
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

    #[test]
    #[ignore]
    fn real_camera_and_pose_smoke_test() {
        let dir = std::env::var_os("HOME")
            .map(|h| PathBuf::from(h).join(".config/LuminaDesk"))
            .unwrap();
        println!("resolve_ort_library: {:?}", resolve_ort_library(&dir));
        println!("find_capture_camera: {:?}", find_capture_camera());
        let mut cam = ActiveCamera::open(3).expect("open camera");
        println!(
            "opened {} {}x{} fourcc={:?}",
            cam._device_path,
            cam.width,
            cam.height,
            String::from_utf8_lossy(&cam.fourcc)
        );
        let (rgb, w, h) = cam.capture_rgb().expect("capture_rgb");
        println!("captured {}x{} rgb bytes={}", w, h, rgb.len());
        let avg: f64 = rgb.iter().step_by(37).map(|&b| b as f64).sum::<f64>()
            / rgb.iter().step_by(37).count().max(1) as f64;
        let min_v = rgb.iter().copied().min().unwrap_or(0);
        let max_v = rgb.iter().copied().max().unwrap_or(0);
        let r_avg = rgb.iter().step_by(3).map(|&b| b as f64).sum::<f64>() / (w * h) as f64;
        let g_avg = rgb.iter().skip(1).step_by(3).map(|&b| b as f64).sum::<f64>() / (w * h) as f64;
        let b_avg = rgb.iter().skip(2).step_by(3).map(|&b| b as f64).sum::<f64>() / (w * h) as f64;
        println!("avg_rgb={avg:.1} min={min_v} max={max_v} R={r_avg:.1} G={g_avg:.1} B={b_avg:.1}");
        drop(cam);
        let mut sess = OrtPoseSession::load(&dir).expect("load MoveNet session");
        println!(
            "model input: name={} ty={:?} nchw={}",
            sess.input_name, sess.input_ty, sess.nchw
        );
        let (inp, px, py, sw, sh) = letterbox_rgb_192(&rgb, w, h);
        let kp = sess.infer(&inp, px, py, sw, sh).expect("infer");
        println!("kp={:?}", kp);
    }
}
