import { Icon } from "./icons";
import { formatMinutes, sceneById } from "../lib/data";

export function RecoveryPrompt({
  recovery,
  onSave,
  onDiscard,
}: {
  recovery: RecoveryRecord;
  onSave: () => void;
  onDiscard: () => void;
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
            <h2>检测到未完成的专注</h2>
          </div>
        </div>

        <p className="recovery-copy">
          上次退出时，你已经专注了 <b>{formatMinutes(minutes)}</b>。是否合并保存并生成本轮复盘？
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
          记录来自本机快照；不会上传，也不会包含任何字符内容。
        </div>

        <div className="recovery-actions">
          <button type="button" className="primary-btn" onClick={onSave}>
            保存并查看复盘
            <Icon name="arrow-right" size={15} />
          </button>
          <button type="button" className="text-btn" onClick={onDiscard}>
            丢弃这段记录
          </button>
        </div>
      </section>
    </div>
  );
}
