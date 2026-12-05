import { useEffect, useMemo, useState } from "react";
import { Icon } from "./icons";

type QaStatus = "pass" | "tune";

interface QaState {
  checks: Record<string, QaStatus>;
  notes: string;
}

const STORAGE_KEY = "luminadesk.qa-review";

const QA_ITEMS = [
  {
    id: "Q1",
    title: "桌面窗口与标题栏",
    desc: "窗口拖动、置顶、最小化、最大化、关闭正常；托盘显示/隐藏/退出可用；内容不越界。",
  },
  {
    id: "Q2",
    title: "总览信息层级",
    desc: "问候、3 项统计、专注日历、开始专注区在 1120×860 下清晰，无截断。",
  },
  {
    id: "Q3",
    title: "热力图与日详情",
    desc: "32 周色块可辨；点击日期可下钻；键盘/时段双视图切换正常。",
  },
  {
    id: "Q4",
    title: "专注计时与胶囊",
    desc: "开始后窗口收成透明胶囊；暂停/继续/结束、拖拽、贴边与悬停按钮可用。",
  },
  {
    id: "Q5",
    title: "提醒语气与打扰感",
    desc: "坐姿/掉频气泡不抢焦点、文案不冒犯；两个免扰按钮都有效。",
  },
  {
    id: "Q6",
    title: "AI 复盘卡",
    desc: "分析态→正文过渡自然；曲线、延时占位、休息按钮完整可见。",
  },
  {
    id: "Q7",
    title: "设置与外观",
    desc: "透明度/模糊/圆角/主色实时生效；设置内容不裁切、可滚动。",
  },
  {
    id: "Q8",
    title: "整体视觉与动效",
    desc: "字号、对比度、留白、动画节奏符合“安静、克制”的预期。",
  },
];

function readState(): QaState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { checks: {}, notes: "" };
    const parsed = JSON.parse(raw) as Partial<QaState>;
    return {
      checks: parsed.checks ?? {},
      notes: typeof parsed.notes === "string" ? parsed.notes : "",
    };
  } catch {
    return { checks: {}, notes: "" };
  }
}

const statusLabel = (status?: QaStatus) =>
  status === "pass" ? "通过" : status === "tune" ? "需调整" : "未审核";

export function QAReview({
  onClose,
  onToast,
}: {
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  const [state, setState] = useState<QaState>(readState);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  const passCount = useMemo(
    () => Object.values(state.checks).filter((status) => status === "pass").length,
    [state.checks],
  );
  const tuneCount = useMemo(
    () => Object.values(state.checks).filter((status) => status === "tune").length,
    [state.checks],
  );

  const setStatus = (id: string, status: QaStatus) => {
    setState((previous) => {
      const checks = { ...previous.checks };
      if (checks[id] === status) delete checks[id];
      else checks[id] = status;
      return { ...previous, checks };
    });
  };

  const copyReview = async () => {
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
      2,
      "0",
    )}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(
      2,
      "0",
    )}:${String(now.getMinutes()).padStart(2, "0")}`;
    const text = [
      "# 澄镜专注 · QA 审核单",
      "",
      `- 时间：${stamp}`,
      `- 窗口：${window.innerWidth}×${window.innerHeight} · 桌面评审版 0.1`,
      `- 通过：${passCount}/${QA_ITEMS.length}，需调整：${tuneCount}`,
      "",
      "## 检查结果",
      ...QA_ITEMS.map(
        (item) => `- ${item.id} ${item.title}：${statusLabel(state.checks[item.id])}`,
      ),
      "",
      "## 微调意见",
      state.notes.trim() || "（未填写）",
    ].join("\n");

    try {
      if (window.luminaDesktop?.copyText) {
        await window.luminaDesktop.copyText(text);
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("clipboard unavailable");
      }
      onToast("审核单已复制 · 可直接粘贴反馈");
    } catch {
      onToast("复制失败，请手动选择文字");
    }
  };

  return (
    <div className="qa-scrim" onMouseDown={onClose}>
      <section
        className="qa-panel"
        role="dialog"
        aria-modal="true"
        aria-label="QA 审核清单"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="qa-head">
          <div>
            <span className="eyebrow">QUALITY REVIEW</span>
            <h2>桌面评审 · 8 项检查</h2>
          </div>
          <div className="qa-progress">
            <b>{passCount}</b>
            <span>/ {QA_ITEMS.length} 通过</span>
            {tuneCount > 0 && <em>{tuneCount} 项待调</em>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭 QA 审核">
            <Icon name="close" size={16} />
          </button>
        </header>

        <p className="qa-intro">
          建议按 Q1 → Q8 顺序体验。点「需调整」标记问题，并在底部写清希望怎么改；
          完成后复制审核单发回，我会按编号逐项处理。
        </p>

        <div className="qa-list">
          {QA_ITEMS.map((item) => {
            const status = state.checks[item.id];
            return (
              <div
                key={item.id}
                className={`qa-item ${status === "pass" ? "is-pass" : ""} ${
                  status === "tune" ? "is-tune" : ""
                }`}
              >
                <span className="qa-id">{item.id}</span>
                <div className="qa-copy">
                  <b>{item.title}</b>
                  <p>{item.desc}</p>
                </div>
                <div className="qa-choice">
                  <button
                    type="button"
                    className={status === "pass" ? "is-pass" : ""}
                    onClick={() => setStatus(item.id, "pass")}
                    aria-pressed={status === "pass"}
                  >
                    通过
                  </button>
                  <button
                    type="button"
                    className={status === "tune" ? "is-tune" : ""}
                    onClick={() => setStatus(item.id, "tune")}
                    aria-pressed={status === "tune"}
                  >
                    需调整
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <label className="qa-notes">
          <span>微调意见（可注明编号，如 Q2：总览字号偏小）</span>
          <textarea
            value={state.notes}
            onChange={(event) =>
              setState((previous) => ({ ...previous, notes: event.target.value }))
            }
            placeholder="例如：Q4 胶囊拖到顶部时，吸附后的位置有点偏；Q8 希望动效再慢一点……"
            spellCheck={false}
          />
        </label>

        <footer className="qa-foot">
          <button
            type="button"
            className="ghost-btn"
            onClick={() =>
              setState((previous) => ({
                ...previous,
                checks: Object.fromEntries(
                  QA_ITEMS.map((item) => [item.id, "pass" as QaStatus]),
                ),
              }))
            }
          >
            全部通过
          </button>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setState({ checks: {}, notes: "" })}
          >
            清空记录
          </button>
          <button type="button" className="primary-btn" onClick={copyReview}>
            <Icon name="download" size={14} />
            复制审核单
          </button>
        </footer>
      </section>
    </div>
  );
}
