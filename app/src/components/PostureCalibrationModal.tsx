import { useCallback, useEffect, useState } from "react";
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
  const [busy, setBusy] = useState<"model" | "probe" | "calibrate" | "clear" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const api = window.luminaDesktop;
    if (!api?.getPostureStatus) return;
    try {
      const next = await api.getPostureStatus();
      setStatus(next);
      onChanged?.(next);
    } catch (err) {
      setError(String(err));
    }
  }, [onChanged]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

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

  const handleProbe = async () => {
    const api = window.luminaDesktop;
    if (!api?.probePosturePose) return;
    setBusy("probe");
    setError(null);
    try {
      const next = await api.probePosturePose();
      setSample(next);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCalibrate = async () => {
    const api = window.luminaDesktop;
    if (!api?.calibratePostureBaseline) return;
    setBusy("calibrate");
    setError(null);
    try {
      const next = await api.calibratePostureBaseline();
      setStatus(next);
      onChanged?.(next);
      const probed = await api.probePosturePose?.();
      if (probed) setSample(probed);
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

  const readyToRun = Boolean(status?.modelReady && status?.runtimeReady && status?.cameraDevice);
  const keypoints = sample?.keypoints ?? [];

  return (
    <div className="overlay-scrim" onMouseDown={onClose}>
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
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="posture-modal__body">
          <div className="posture-privacy-banner">
            <Icon name="shield" size={14} />
            <span>
              严格隐私红线：视频帧只在 Rust 内存里提取 17 个骨架节点后即刻销毁；暂停、休息或关闭时 1 秒内熄灯释放摄像头。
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
              <div className="posture-skeleton-box">
                <svg viewBox="0 0 240 176" aria-label="骨架关键点示意图">
                  <rect
                    x="18"
                    y="12"
                    width="204"
                    height="152"
                    rx="10"
                    fill="none"
                    stroke="rgba(255,255,255,0.08)"
                    strokeDasharray="4 4"
                  />
                  {keypoints.length >= 11 ? (
                    <>
                      {SKELETON_EDGES.map(([a, b], idx) => {
                        const ka = keypoints[a];
                        const kb = keypoints[b];
                        if (!ka || !kb || ka[2] < 0.2 || kb[2] < 0.2) return null;
                        // Mirror X cleanly so the skeleton feels natural like a mirror
                        const x1 = (1 - ka[1]) * 240;
                        const y1 = ka[0] * 176;
                        const x2 = (1 - kb[1]) * 240;
                        const y2 = kb[0] * 176;
                        return (
                          <line
                            key={idx}
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke="var(--accent)"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeOpacity="0.82"
                          />
                        );
                      })}
                      {keypoints.slice(0, 11).map((kp, idx) => {
                        if (kp[2] < 0.2) return null;
                        return (
                          <circle
                            key={idx}
                            cx={(1 - kp[1]) * 240}
                            cy={kp[0] * 176}
                            r={idx === 0 ? 4.2 : 3.1}
                            fill={idx <= 4 ? "#f3ce93" : "#9fe8f2"}
                          />
                        );
                      })}
                    </>
                  ) : (
                    <text
                      x="120"
                      y="92"
                      textAnchor="middle"
                      fill="rgba(255,255,255,0.42)"
                      fontSize="11.5"
                    >
                      仅显示骨架点，点击下方按钮检测或定标
                    </text>
                  )}
                </svg>
              </div>
              <div className="posture-sample-note">
                {sample ? (
                  <span className={sample.issue ? "is-issue" : "is-good"}>
                    {sample.issue ?? sample.message ?? "姿态检测正常"}
                  </span>
                ) : status?.baseline ? (
                  <span>
                    已锁定标准坐姿基线 · 眼宽参考 {(status.baseline.eyeDist * 100).toFixed(1)}%
                  </span>
                ) : (
                  <span>请以平时舒适、端正的坐姿面向屏幕，点击「坐直定标」记录基线。</span>
                )}
              </div>
            </div>
          )}

          {(error || status?.lastError) && (
            <div className="posture-error">
              {error || status?.lastError}
            </div>
          )}

          <div className="posture-modal__actions">
            {readyToRun && (
              <>
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={busy !== null}
                  onClick={() => void handleProbe()}
                >
                  <Icon name="camera" size={14} />
                  {busy === "probe" ? "采样中…" : "测试一帧骨架"}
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
