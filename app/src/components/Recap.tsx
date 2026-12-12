import { useEffect, useState } from "react";
import type { KpmGameSkin, RecapData } from "../types";
import { formatMinutes, sceneById } from "../lib/data";
import { resolveOrbitStatus } from "../lib/kpmGame";
import { Icon } from "./icons";
import { AreaChart } from "./Sparkline";
import { FocusScene } from "./FocusScene";
import { TimelapseModal } from "./TimelapseModal";

export function Recap({
  recap,
  production,
  breakMin,
  kpmGameSkin = "orbit",
  onRest,
  onClose,
  onToast,
}: {
  recap: RecapData;
  production: boolean;
  breakMin: number;
  kpmGameSkin?: KpmGameSkin;
  onRest: () => void;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  const [aiReady, setAiReady] = useState(false);
  const [timelapseOpen, setTimelapseOpen] = useState(false);
  const scene = sceneById(recap.scene);

  useEffect(() => {
    setAiReady(false);
    const timer = window.setTimeout(() => setAiReady(true), 1500);
    return () => window.clearTimeout(timer);
  }, [recap.id]);

  const lapseLabel = `00:${String(Math.max(1, Math.round(recap.timelapseSeconds))).padStart(
    2,
    "0",
  )}`;
  const orbitSummary =
    (recap.orbitDistance ?? 0) > 0
      ? resolveOrbitStatus({
          distance: recap.orbitDistance ?? 0,
          kpm: recap.kpm,
          deleteRate: recap.deleteRate,
          scene: recap.scene,
          skin: kpmGameSkin,
        })
      : null;

  return (
    <div className="recap-stage">
      <FocusScene />
      <div className="focus-dim focus-dim--recap" />
      <div
        className="recap-card glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="本轮专注复盘"
      >
        <header className="recap-head">
          <div>
            <span className="eyebrow">SESSION DEBRIEF</span>
            <span className="recap-head__date">
              {recap.dateLabel} · {scene.en}
            </span>
          </div>
          <div className="recap-head__right">
            {recap.isSample && <span className="sample-pill">示例数据</span>}
            <button className="icon-btn" onClick={onClose} aria-label="关闭复盘">
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>

        <div className="recap-scroll">
          <div className="recap-hero">
            <span className="recap-tag">
              <Icon name="sparkles" size={13} />
              {recap.tag}
            </span>
            <p>{recap.tagNote}</p>
            <h2>
              <b>{recap.minutes}</b>
              <span> 分钟</span>
              <i>·</i>
              <span>{scene.name}</span>
            </h2>
            {orbitSummary && (
              <div className="recap-orbit-chip">
                <Icon name="sparkles" size={12} />
                <span>
                  Lv.{orbitSummary.level} {orbitSummary.craftName} · 推进{" "}
                  <b>{orbitSummary.distance.toFixed(1)}</b> {orbitSummary.unitLabel} · 抵达{" "}
                  {orbitSummary.waypoint.name}
                </span>
              </div>
            )}
          </div>

          <div
            className={`recap-metrics ${
              recap.postureScore > 0 ? "recap-metrics--four" : ""
            }`}
          >
            <div>
              <span>有效输入净值</span>
              <b>{recap.netInput.toLocaleString("zh-CN")}</b>
              <em>字</em>
            </div>
            <div>
              <span>删除修正率</span>
              <b>{(recap.deleteRate * 100).toFixed(1)}</b>
              <em>%</em>
            </div>
            <div>
              <span>{production ? "平均 KPM" : "坐姿达标"}</span>
              <b>{production ? recap.kpm : recap.postureScore}</b>
              <em>{production ? "键/分" : "%"}</em>
            </div>
            {production && recap.postureScore > 0 && (
              <div>
                <span>坐姿达标</span>
                <b>{recap.postureScore}</b>
                <em>%</em>
              </div>
            )}
          </div>

          <div className="recap-chart">
            <div className="recap-chart__head">
              <div>
                <span>输入节奏</span>
                <small>每段切片 · 脱敏统计</small>
              </div>
              <span className="recap-chart__marker">{recap.markerLabel}</span>
            </div>
            <AreaChart data={recap.curve} markerIndex={recap.markerIndex} />
            <div className="recap-chart__axis">
              <span>0 min</span>
              <span>平均 {recap.kpm} KPM</span>
              <span>{formatMinutes(recap.minutes)}</span>
            </div>
          </div>

          {(recap.hasTimelapse || recap.timelapseFrames > 0 || !production) && (
            <div className="lapse-card">
              <div className="lapse-visual">
                <div className="lapse-scene">
                  <span className="lapse-screen lapse-screen--one" />
                  <span className="lapse-screen lapse-screen--two" />
                  <span className="lapse-glow" />
                </div>
                <span className="lapse-badge">TIMELAPSE</span>
                <span className="lapse-time">{lapseLabel}</span>
                <button
                  type="button"
                  className="lapse-play"
                  onClick={() => setTimelapseOpen(true)}
                  aria-label="播放延时摄影"
                >
                  <Icon name="play" size={15} />
                </button>
              </div>
              <div className="lapse-copy">
                <b>本段桌面延时摄影</b>
                <span>
                  {recap.timelapseFrames} 帧 · {recap.timelapseInterval ?? 30}s / 帧 · 已本地合成（不同步云端）
                </span>
              </div>
              <button
                type="button"
                className="lapse-more"
                onClick={() => setTimelapseOpen(true)}
                aria-label="全屏查看延时摄影"
                title="打开延时摄影播放器"
              >
                <Icon name="expand" size={15} />
              </button>
            </div>
          )}

          <div className={`ai-block ${aiReady ? "is-ready" : "is-thinking"}`}>
            <div className="ai-head">
              <span className="ai-head__mark">
                <Icon name="sparkles" size={14} />
              </span>
              <b>{production ? "节奏简报" : "AI 节奏诊断"}</b>
              {aiReady ? (
                <span className="ai-model">
                  <i />
                  {production ? "本地规则 · 不联网" : "BYOK · 脱敏 JSON"}
                </span>
              ) : (
                <span className="ai-model ai-model--thinking">
                  <i />
                  正在阅读你的节奏…
                </span>
              )}
            </div>
            {aiReady ? (
              <>
                <p className="ai-diagnosis">{recap.diagnosis}</p>
                <div className="ai-tips">
                  <div className="ai-tip">
                    <span className="ai-tip__icon">
                      <Icon name="posture" size={13} />
                    </span>
                    <p>
                      <b>体态</b>
                      {recap.postureNote}
                    </p>
                  </div>
                  <div className="ai-tip">
                    <span className="ai-tip__icon">
                      <Icon name="arrow-right" size={13} />
                    </span>
                    <p>
                      <b>下一轮</b>
                      {recap.suggestion}
                    </p>
                  </div>
                </div>
              </>
            ) : (
              <div className="ai-skeleton" aria-hidden="true">
                <span style={{ width: "92%" }} />
                <span style={{ width: "86%" }} />
                <span style={{ width: "64%" }} />
              </div>
            )}
          </div>
        </div>

        <footer className="recap-foot">
          <button
            type="button"
            className="primary-btn"
            onClick={onRest}
            disabled={!aiReady}
          >
            <Icon name="coffee" size={16} />
            开始 {breakMin} 分钟休息
            <Icon name="arrow-right" size={15} />
          </button>
          <button type="button" className="text-btn" onClick={onClose}>
            结束今日学习
          </button>
        </footer>
      </div>

      {timelapseOpen && (
        <TimelapseModal
          sessionId={recap.sessionId}
          title={`${recap.dateLabel} · ${scene.name} 延时回放`}
          fallbackFrames={recap.timelapseFrames}
          fallbackInterval={recap.timelapseInterval ?? 30}
          isSample={Boolean(recap.isSample || !production)}
          onClose={() => setTimelapseOpen(false)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
