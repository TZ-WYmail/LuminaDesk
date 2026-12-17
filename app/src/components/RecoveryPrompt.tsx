import { Icon } from "./icons";
import { formatMinutes, sceneById } from "../lib/data";

export function RecoveryPrompt({
  recovery,
  onSave,
  onDiscard,
  busy,
}: {
  recovery: RecoveryRecord;
  onSave: () => void;
  onDiscard: () => void;
  busy: boolean;
}) {
  const scene = sceneById(recovery.meta.scene as never);
  const minutes = Math.max(1, Math.round(recovery.summary.elapsedSec / 60));
  const started = new Date(recovery.startedAt);
  const clock = `${String(started.getHours()).padStart(2, "0")}:${String(
    started.getMinutes(),
  ).padStart(2, "0")}`;

  return (
    <div className="recovery-scrim">
      <section
        className="recovery-card glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="恢复未完成的专注记录"
      >
        <div className="recovery-head">
          <span className="recovery-icon">
            <Icon name="refresh" size={17} />
          </span>
          <div>
            <span className="eyebrow">UNFINISHED SESSION</span>
            <h2>{recovery.finishing ? "检测到待保存的专注" : "检测到未完成的专注"}</h2>
          </div>
        </div>

        <p className="recovery-copy">
          这段记录包含 <b>{formatMinutes(minutes)}</b> 专注。是否保存并生成本轮复盘？
        </p>

        <div className="recovery-metrics">
          <div>
            <span>开始时间</span>
            <b>{clock}</b>
          </div>
          <div>
            <span>场景</span>
            <b>{scene.name}</b>
          </div>
          <div>
            <span>有效输入</span>
            <b>{recovery.summary.netInput.toLocaleString("zh-CN")}</b>
            <em>字</em>
          </div>
          <div>
            <span>平均 KPM</span>
            <b>{recovery.summary.kpm}</b>
          </div>
        </div>

        <div className="recovery-note">
          <Icon name="shield" size={13} />
          本机快照不含键入的字符。保存后，只有启用了结束自动同步的统计记录会参与同步。
        </div>

        <div className="recovery-actions">
          <button type="button" className="primary-btn" onClick={onSave} disabled={busy}>
            {busy ? "处理中…" : "保存并查看复盘"}
            <Icon name="arrow-right" size={15} />
          </button>
          <button type="button" className="text-btn" onClick={onDiscard} disabled={busy}>
            丢弃这段记录
          </button>
        </div>
      </section>
    </div>
  );
}
