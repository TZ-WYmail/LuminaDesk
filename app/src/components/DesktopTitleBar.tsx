import { appLabel, appVersion } from "../lib/buildInfo";
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { BrandMark, Icon } from "./icons";

export function DesktopTitleBar({
  production,
  qaOpen,
  isFocusing,
  currentView,
  onToggleFocusDashboard,
  onOpenQa,
}: {
  production: boolean;
  qaOpen: boolean;
  isFocusing?: boolean;
  currentView?: string;
  onToggleFocusDashboard?: () => void;
  onOpenQa: () => void;
}) {
  const api = window.luminaDesktop;
  const [pinned, setPinned] = useState(false);
  const [dragging, setDragging] = useState(false);
  if (!api) return null;

  const supportsWidget = Boolean(api.supportsDesktopWidget);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    api.dragStart(event.screenX, event.screenY);
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragging) return;
    api.dragMove(event.screenX, event.screenY);
  };

  const finishDrag = () => {
    if (!dragging) return;
    api.dragEnd();
    setDragging(false);
  };

  return (
    <header
      className={`app-titlebar ${dragging ? "is-dragging" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest("button")) api.toggleMaximize();
      }}
    >
      <div className="app-titlebar__brand">
        <BrandMark size={18} />
        <span>澄镜专注</span>
        <small>LUMINA DESK</small>
      </div>
      <div className="app-titlebar__center">
        <i />
        {production ? `LUMINA DESK ${appVersion} · MVP` : "桌面评审版"}
        {appLabel && <span className="build-label">{appLabel}</span>}
      </div>
      <div className="app-titlebar__actions">
        {isFocusing && onToggleFocusDashboard && (
          <button
            type="button"
            className="titlebar-collapse"
            onClick={onToggleFocusDashboard}
            title={
              currentView === "focus"
                ? "切换到主界面查看热力图、今日频率与待办"
                : "切换回沉浸专注视图"
            }
          >
            <Icon name="layout" size={13} />
            {currentView === "focus" ? "主界面" : "沉浸页"}
          </button>
        )}
        {!production && (
          <button
            type="button"
            className={`titlebar-qa ${qaOpen ? "is-active" : ""}`}
            onClick={onOpenQa}
            title="打开 QA 审核清单（F2）"
          >
            <Icon name="check" size={12} />
            QA 审核
          </button>
        )}
        {supportsWidget && (
          <button
            type="button"
            className="titlebar-collapse"
            title="收起完整界面，保留桌面小组件 (Esc)"
            onClick={() => api.hideMain?.()}
          >
            <Icon name="chevron-down" size={13} />
            收起桌面
          </button>
        )}
        <button
          type="button"
          className={`titlebar-btn ${pinned ? "is-active" : ""}`}
          title={pinned ? "取消窗口置顶" : "窗口置顶"}
          aria-pressed={pinned}
          onClick={async () => setPinned(await api.togglePin())}
        >
          <Icon name="pin" size={13} />
        </button>
        <button
          type="button"
          className="titlebar-btn"
          title={supportsWidget ? "收起至桌面小组件" : "最小化"}
          onClick={() => api.minimize()}
        >
          <Icon name="minus" size={13} />
        </button>
        <button
          type="button"
          className="titlebar-btn"
          title="最大化 / 还原"
          onClick={() => api.toggleMaximize()}
        >
          <Icon name="expand" size={12} />
        </button>
        <button
          type="button"
          className="titlebar-btn titlebar-btn--close"
          title={supportsWidget ? "退出程序（彻底关闭）" : "关闭"}
          onClick={() => api.close()}
        >
          <Icon name="close" size={13} />
        </button>
      </div>
    </header>
  );
}
