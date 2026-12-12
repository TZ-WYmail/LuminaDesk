import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function TimelapseModal({
  sessionId,
  title,
  fallbackFrames = 0,
  fallbackInterval = 30,
  isSample = false,
  onClose,
  onDeleted,
  onToast,
}: {
  sessionId?: string;
  title?: string;
  fallbackFrames?: number;
  fallbackInterval?: number;
  isSample?: boolean;
  onClose: () => void;
  onDeleted?: (sessionId: string) => void;
  onToast?: (msg: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [loading, setLoading] = useState(Boolean(sessionId && !isSample));
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<TimelapseVideoPayload | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const [confirmDelete, setConfirmDelete] = useState(false);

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

  useEffect(() => {
    if (!sessionId || isSample) {
      setLoading(false);
      return;
    }
    const api = window.luminaDesktop;
    if (!api?.getTimelapseVideo) {
      setLoading(false);
      setError("当前运行在浏览器预览模式，桌面端将调用本地 FFmpeg 合成 MP4 进行回放。");
      return;
    }
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .getTimelapseVideo(sessionId)
      .then((res) => {
        if (!alive) return;
        setPayload(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(typeof err === "string" ? err : err?.message || "无法读取延时摄影视频");
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [isSample, sessionId]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed, payload]);

  const handleExport = () => {
    if (!payload?.videoDataUrl) return;
    const anchor = document.createElement("a");
    anchor.href = payload.videoDataUrl;
    anchor.download = `luminadesk-timelapse-${payload.sessionId}.mp4`;
    anchor.click();
    onToast?.("延时摄影 MP4 已导出");
  };

  const handleDelete = async () => {
    if (!sessionId || !window.luminaDesktop?.deleteTimelapseVideo) return;
    try {
      await window.luminaDesktop.deleteTimelapseVideo(sessionId);
      onToast?.("已删除本地延时摄影视频");
      onDeleted?.(sessionId);
      onClose();
    } catch (err) {
      onToast?.(typeof err === "string" ? err : "删除视频失败");
    }
  };

  const frames = payload?.frames ?? fallbackFrames;
  const interval = payload?.intervalSec ?? fallbackInterval;

  return (
    <div className="overlay-scrim overlay-scrim--top" onMouseDown={onClose}>
      <div
        className="timelapse-modal glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="桌面延时摄影回放"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="timelapse-modal__head">
          <div>
            <span className="eyebrow">DESKTOP TIMELAPSE</span>
            <h2>{title || "专注桌面延时回放"}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭延时摄影">
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="timelapse-player-wrap">
          {loading ? (
            <div className="timelapse-placeholder">
              <Icon name="camera" size={26} />
              <b>正在加载本地延时成片…</b>
              <span>读取本机合成的 H.264 MP4 流</span>
            </div>
          ) : payload ? (
            <video
              ref={videoRef}
              className="timelapse-video"
              src={payload.videoDataUrl}
              poster={payload.posterDataUrl ?? undefined}
              controls
              autoPlay
              loop
              playsInline
            />
          ) : (
            <div className="timelapse-placeholder timelapse-placeholder--demo">
              <div className="timelapse-demo-canvas">
                <span className="lapse-screen lapse-screen--one" />
                <span className="lapse-screen lapse-screen--two" />
                <span className="lapse-glow" />
              </div>
              <b>{isSample ? "延时摄影回放预览（示例数据）" : "暂无可播放的本地成片"}</b>
              <span>
                {error ||
                  "在桌面端开启「桌面延时摄影」完成专注后，系统将定时捕捉桌面并自动合成为 24fps MP4 视频。"}
              </span>
            </div>
          )}
        </div>

        <div className="timelapse-meta-bar">
          <div className="timelapse-chips">
            <span>
              <Icon name="camera" size={12} />
              {frames} 帧 · {interval}s / 帧
            </span>
            {payload && (
              <>
                <span>{payload.durationSec.toFixed(1)}s · 24 FPS</span>
                <span>{formatBytes(payload.sizeBytes)}</span>
              </>
            )}
            <span className="timelapse-local-badge">
              <Icon name="shield" size={11} />
              仅存本机 · 不参与云同步
            </span>
          </div>

          <div className="timelapse-speeds" role="group" aria-label="倍速切换">
            {[0.5, 1, 2, 4].map((rate) => (
              <button
                key={rate}
                type="button"
                className={speed === rate ? "is-active" : ""}
                onClick={() => setSpeed(rate)}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        <footer className="timelapse-modal__foot">
          <div className="timelapse-modal__left-actions">
            {window.luminaDesktop?.openTimelapseFolder && (
              <button
                type="button"
                className="ghost-btn"
                onClick={() => void window.luminaDesktop?.openTimelapseFolder?.()}
              >
                <Icon name="folder" size={14} />
                打开视频目录
              </button>
            )}
            {payload && (
              <button type="button" className="ghost-btn" onClick={handleExport}>
                <Icon name="download" size={14} />
                导出 MP4
              </button>
            )}
          </div>

          <div className="timelapse-modal__right-actions">
            {payload && sessionId && window.luminaDesktop?.deleteTimelapseVideo && (
              confirmDelete ? (
                <button
                  type="button"
                  className="ghost-btn ghost-btn--danger"
                  onClick={() => void handleDelete()}
                >
                  <Icon name="trash" size={14} />
                  确认永久删除
                </button>
              ) : (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Icon name="trash" size={14} />
                  删除此视频
                </button>
              )
            )}
            <button type="button" className="primary-btn timelapse-done-btn" onClick={onClose}>
              完成
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
