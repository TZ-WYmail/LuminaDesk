import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

const SKELETON_EDGES: Array<[number, number]> = [
  [3, 1],
  [1, 0],
  [0, 2],
  [2, 4],
  [5, 6],
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10],
];

const PREVIEW_DURATION_SEC = 60;

function formatPct(score: number | undefined): string {
  if (score == null || Number.isNaN(score)) return "--";
  return `${Math.round(Math.max(0, Math.min(1, score)) * 100)}%`;
}

export function PostureCalibrationModal({
  onClose,
  onChanged,
  onToast,
}: {
  onClose: () => void;
  onChanged?: (status: PostureRuntimeStatus) => void;
  onToast: (message: string) => void;
}) {
  const [status, setStatus] = useState<PostureRuntimeStatus | null>(null);
  const [sample, setSample] = useState<PosturePoseSample | null>(null);
  const [previewFrame, setPreviewFrame] = useState<string | null>(null);
  const [frameAspect, setFrameAspect] = useState<string>("4 / 3");
  const [previewActive, setPreviewActive] = useState(false);
  const [previewRemaining, setPreviewRemaining] = useState(0);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [busy, setBusy] = useState<"model" | "preview" | "calibrate" | "clear" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const stopPreview = useCallback(async () => {
    stopPolling();
    setPreviewActive(false);
    setPreviewRemaining(0);
    setCameraOpen(false);
    setPreviewFrame(null);
    try {
      await window.luminaDesktop?.stopPosturePreview?.();
    } catch {
      // Ignore cleanup errors on close
    }
  }, [stopPolling]);

  useEffect(() => {
    let cancelled = false;
    const api = window.luminaDesktop;
    if (api?.getPostureStatus) {
      void api
        .getPostureStatus()
        .then((next) => {
          if (!cancelled) {
            setStatus(next);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError(String(err));
          }
        });
    }
    return () => {
      cancelled = true;
      stopPolling();
      void window.luminaDesktop?.stopPosturePreview?.().catch(() => undefined);
    };
  }, [stopPolling]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        void stopPreview();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, stopPreview]);

  useEffect(() => {
    if (!previewActive) {
      stopPolling();
      return;
    }
    const api = window.luminaDesktop;
    if (!api?.getPosturePreview) return;

    const tick = async () => {
      try {
        const snap = await api.getPosturePreview?.();
        if (!snap) return;
        setPreviewActive(snap.active);
        setPreviewRemaining(snap.remainingSec);
        setCameraOpen(snap.cameraOpen);
        if (snap.sample) {
          setSample(snap.sample);
        }
        if (snap.active && snap.frameDataUrl) {
          setPreviewFrame(snap.frameDataUrl);
        } else if (!snap.active) {
          setPreviewFrame(null);
        }
        if (snap.lastError) {
          setError(snap.lastError);
        }
        if (!snap.active) {
          stopPolling();
        }
      } catch (err) {
        setError(String(err));
        setPreviewActive(false);
        setCameraOpen(false);
        stopPolling();
      }
    };

    void tick();
    pollTimerRef.current = window.setInterval(() => {
      void tick();
    }, 420);
    return stopPolling;
  }, [previewActive, stopPolling]);

  const handleClose = () => {
    void stopPreview();
    onClose();
  };

  const handleDownloadModel = async () => {
    const api = window.luminaDesktop;
    if (!api?.downloadPostureModel) return;
    setBusy("model");
    setError(null);
    try {
      const next = await api.downloadPostureModel();
      setStatus(next);
      onChanged?.(next);
      onToast("本地 ONNX 坐姿模型准备完成");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleTogglePreview = async () => {
    const api = window.luminaDesktop;
    if (previewActive) {
      await stopPreview();
      return;
    }
    if (!api?.startPosturePreview) return;
    setBusy("preview");
    setError(null);
    try {
      const snap = await api.startPosturePreview(PREVIEW_DURATION_SEC);
      setPreviewActive(snap.active);
      setPreviewRemaining(snap.remainingSec);
      setCameraOpen(snap.cameraOpen);
      if (snap.sample) setSample(snap.sample);
    } catch (err) {
      setError(String(err));
      setPreviewActive(false);
    } finally {
      setBusy(null);
    }
  };

  const handleCalibrate = async () => {
    const api = window.luminaDesktop;
    if (!api?.calibratePostureBaseline) return;
    stopPolling();
    setPreviewActive(false);
    setPreviewRemaining(0);
    setCameraOpen(false);
    setPreviewFrame(null);
    setBusy("calibrate");
    setError(null);
    try {
      const next = await api.calibratePostureBaseline();
      setStatus(next);
      onChanged?.(next);
      if (next.lastSample) {
        setSample(next.lastSample);
      }
      onToast("标准坐姿基准已保存（仅存关键点数值，零画面落盘）");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    const api = window.luminaDesktop;
    if (!api?.clearPostureBaseline) return;
    setBusy("clear");
    setError(null);
    try {
      const next = await api.clearPostureBaseline();
      setStatus(next);
      setSample(null);
      onChanged?.(next);
      onToast("已清除坐姿基准");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const readyToRun = Boolean(
    status?.modelReady && status?.runtimeReady && status?.cameraDevice,
  );
  const keypoints = sample?.keypoints ?? [];
  const faceScore = sample?.faceScore ?? 0;
  const shoulderScore = sample?.shoulderScore ?? 0;
  const lumaAvg = sample?.lumaAvg;
  const readyForCalib = Boolean(sample?.detected && (lumaAvg == null || lumaAvg >= 18));

  return (
    <div className="overlay-scrim" onMouseDown={handleClose}>
      <div
        className="posture-modal glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="坐姿守护校准与模型准备"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="settings-head">
          <div>
            <span className="eyebrow">POSTURE GUARD · ONNX RUNTIME</span>
            <h2>端侧坐姿估计校准</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={handleClose}
            aria-label="关闭"
          >
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="posture-modal__body">
          <div className="posture-privacy-banner">
            <Icon name="shield" size={14} />
            <span>
              隐私保护：仅在你手动开启「实时预览」时，画面才会于本机内存实时渲染（不落盘、不上传，60 秒自动熄灯）；正式专注监测期间只提取 17 个骨架节点，原始帧即刻销毁。
            </span>
          </div>

          <div className="posture-checklist">
            <div>
              <span>ONNX Runtime</span>
              <b className={status?.runtimeReady ? "is-ok" : "is-warn"}>
                {status?.runtimeReady ? "已就绪" : "待下载"}
              </b>
            </div>
            <div>
              <span>MoveNet 模型</span>
              <b className={status?.modelReady ? "is-ok" : "is-warn"}>
                {status?.modelReady ? "已校验" : "待下载 (~2.7 MB)"}
              </b>
            </div>
            <div>
              <span>采集设备</span>
              <b className={status?.cameraDevice ? "is-ok" : "is-warn"}>
                {status?.cameraDevice ?? "未检测到摄像头"}
              </b>
            </div>
            <div>
              <span>个人基线</span>
              <b className={status?.hasBaseline ? "is-ok" : "is-warn"}>
                {status?.hasBaseline ? "已定标" : "待坐直定标"}
              </b>
            </div>
          </div>

          {!status?.modelReady || !status?.runtimeReady ? (
            <div className="posture-setup-box">
              <p>
                采用 <b>纯 Rust + ONNX Runtime</b> 端侧推理，不额外打包重型运行库。首次使用需拉取 MoveNet Lightning 量化模型到本机数据目录并校验 SHA256。
              </p>
              <button
                type="button"
                className="primary-btn"
                disabled={busy !== null}
                onClick={() => void handleDownloadModel()}
              >
                <Icon name="download" size={14} />
                {busy === "model" ? "正在准备模型与运行库…" : "一键下载并校验坐姿模型"}
              </button>
            </div>
          ) : (
            <div className="posture-canvas-wrap">
              <div className={`posture-skeleton-box ${previewActive ? "is-live" : ""}`}>
                <div className="posture-stage-bar">
                  <span
                    className={`posture-live-badge ${
                      previewActive
                        ? readyForCalib
                          ? "is-ready"
                          : "is-live"
                        : ""
                    }`}
                  >
                    <i />
                    {previewActive
                      ? cameraOpen
                        ? readyForCalib
                          ? `实时预览 · 已入镜 (${previewRemaining}s)`
                          : `实时预览 · 调整入镜 (${previewRemaining}s)`
                        : "正在开启摄像头…"
                      : busy === "calibrate"
                        ? "正在连续采样定标…"
                        : sample
                          ? "上次采样结果（摄像头已关闭）"
                          : "预览未开启（摄像头已关闭）"}
                  </span>
                  {lumaAvg != null && (
                    <span className="posture-stage-luma">
                      亮度 {Math.round(lumaAvg)}
                    </span>
                  )}
                </div>

                <div
                  className="posture-stage-viewport"
                  style={{ aspectRatio: frameAspect }}
                >
                  {previewFrame && (
                    <img
                      src={previewFrame}
                      alt="摄像头实时预览（仅本机内存渲染）"
                      className="posture-video-feed"
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          setFrameAspect(`${img.naturalWidth} / ${img.naturalHeight}`);
                        }
                      }}
                    />
                  )}
                  <svg
                    viewBox="0 0 320 240"
                    preserveAspectRatio="none"
                    aria-label="骨架关键点实时预览"
                    className="posture-skeleton-svg"
                  >
                    <rect
                      x="12"
                      y="10"
                      width="296"
                      height="220"
                      rx="14"
                      fill="none"
                      stroke="rgba(255,255,255,0.16)"
                      strokeDasharray="5 5"
                    />
                    {/* Framing guide for face and shoulders */}
                    <ellipse
                      cx="160"
                      cy="88"
                      rx="36"
                      ry="44"
                      fill="none"
                      stroke={
                        readyForCalib
                          ? "rgba(159,227,192,0.55)"
                          : "rgba(255,255,255,0.28)"
                      }
                      strokeWidth="1.5"
                      strokeDasharray="4 4"
                    />
                    <path
                      d="M 88 192 Q 160 150 232 192"
                      fill="none"
                      stroke={
                        shoulderScore >= 0.2
                          ? "rgba(159,227,192,0.55)"
                          : "rgba(255,255,255,0.28)"
                      }
                      strokeWidth="1.5"
                      strokeDasharray="4 4"
                    />
                    {keypoints.length >= 11 && sample?.detected ? (
                      <>
                        {SKELETON_EDGES.map(([a, b], idx) => {
                          const ka = keypoints[a];
                          const kb = keypoints[b];
                          if (!ka || !kb || ka[2] < 0.18 || kb[2] < 0.18) return null;
                          // Mirror X cleanly so the skeleton matches the mirrored camera feed
                          const x1 = (1 - ka[1]) * 320;
                          const y1 = ka[0] * 240;
                          const x2 = (1 - kb[1]) * 320;
                          const y2 = kb[0] * 240;
                          return (
                            <line
                              key={idx}
                              x1={x1}
                              y1={y1}
                              x2={x2}
                              y2={y2}
                              stroke="var(--accent)"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeOpacity="0.92"
                            />
                          );
                        })}
                        {keypoints.slice(0, 11).map((kp, idx) => {
                          if (kp[2] < 0.18) return null;
                          return (
                            <circle
                              key={idx}
                              cx={(1 - kp[1]) * 320}
                              cy={kp[0] * 240}
                              r={idx === 0 ? 5.2 : 3.8}
                              fill={idx <= 4 ? "#f3ce93" : "#9fe8f2"}
                            />
                          );
                        })}
                      </>
                    ) : !previewFrame ? (
                      <text
                        x="160"
                        y="214"
                        textAnchor="middle"
                        fill="rgba(255,255,255,0.52)"
                        fontSize="12"
                      >
                        {previewActive
                          ? "正在等待摄像头画面…"
                          : "点击「开启实时预览」实时查看摄像头画面与骨架"}
                      </text>
                    ) : null}
                  </svg>
                </div>
              </div>

              <div className="posture-metrics">
                <div className="posture-metric">
                  <div>
                    <span>眼鼻置信度</span>
                    <b>{formatPct(sample ? faceScore : undefined)}</b>
                  </div>
                  <div className="posture-meter">
                    <i
                      className={faceScore >= 0.25 ? "is-ok" : "is-warn"}
                      style={{ width: `${Math.min(100, Math.round(faceScore * 100))}%` }}
                    />
                  </div>
                </div>
                <div className="posture-metric">
                  <div>
                    <span>双肩置信度</span>
                    <b>{formatPct(sample ? shoulderScore : undefined)}</b>
                  </div>
                  <div className="posture-meter">
                    <i
                      className={shoulderScore >= 0.2 ? "is-ok" : "is-warn"}
                      style={{
                        width: `${Math.min(100, Math.round(shoulderScore * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="posture-sample-note">
                {sample ? (
                  <span
                    className={
                      sample.issue || !sample.detected ? "is-issue" : "is-good"
                    }
                  >
                    {sample.issue ?? sample.message ?? "姿态检测正常"}
                  </span>
                ) : status?.baseline ? (
                  <span>
                    已锁定标准坐姿基线 · 眼宽参考{" "}
                    {(status.baseline.eyeDist * 100).toFixed(1)}% · 肩倾角{" "}
                    {status.baseline.shoulderTiltDeg.toFixed(1)}°
                  </span>
                ) : (
                  <span>
                    建议先点击「开启实时预览」调整好镜头与光线，再点击「开始坐直定标」。
                  </span>
                )}
              </div>
            </div>
          )}

          {(error || status?.lastError) && (
            <div className="posture-error">{error || status?.lastError}</div>
          )}

          <div className="posture-modal__actions">
            {readyToRun && (
              <>
                <button
                  type="button"
                  className={`ghost-btn ${previewActive ? "is-active-preview" : ""}`}
                  disabled={busy !== null}
                  onClick={() => void handleTogglePreview()}
                >
                  <Icon name={previewActive ? "stop" : "camera"} size={14} />
                  {busy === "preview"
                    ? "启动预览中…"
                    : previewActive
                      ? "停止预览"
                      : "开启实时预览"}
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={busy !== null}
                  onClick={() => void handleCalibrate()}
                >
                  <Icon name="posture" size={14} />
                  {busy === "calibrate"
                    ? "定标采样中 (约 1.5s)…"
                    : status?.hasBaseline
                      ? "重新坐直定标"
                      : "开始坐直定标"}
                </button>
              </>
            )}
            {status?.hasBaseline && (
              <button
                type="button"
                className="text-btn"
                disabled={busy !== null}
                onClick={() => void handleClear()}
              >
                清除基线
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
