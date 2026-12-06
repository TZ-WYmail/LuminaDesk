import type { AccentId, Settings } from "../types";
import { ACCENTS } from "../lib/data";
import { Icon } from "./icons";
import { Toggle } from "./Toggle";

export function SettingsPanel({
  settings,
  production,
  onChange,
  onClose,
  onExport,
  onReset,
  onToast,
}: {
  settings: Settings;
  production: boolean;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
  onExport: () => void;
  onReset: () => void;
  onToast: (message: string) => void;
}) {
  return (
    <div className="overlay-scrim overlay-scrim--drawer" onMouseDown={onClose}>
      <aside
        className="settings-panel glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="外观与隐私设置"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="settings-head">
          <div>
            <span className="eyebrow">MAKE IT YOURS</span>
            <h2>外观与隐私</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭设置">
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="settings-scroll">
          <section className="settings-section">
            <div className="settings-section__title">
              <span>玻璃质感</span>
              <small>实时预览</small>
            </div>
            <label className="slider-row">
              <span>
                背景不透明度
                <b>{Math.round(settings.glassAlpha * 100)}%</b>
              </span>
              <input
                type="range"
                min="8"
                max="36"
                step="1"
                value={Math.round(settings.glassAlpha * 100)}
                onChange={(event) =>
                  onChange({ glassAlpha: Number(event.target.value) / 100 })
                }
              />
            </label>
            <label className="slider-row">
              <span>
                高斯模糊
                <b>{settings.blur}px</b>
              </span>
              <input
                type="range"
                min="0"
                max="40"
                step="1"
                value={settings.blur}
                onChange={(event) => onChange({ blur: Number(event.target.value) })}
              />
            </label>
            <label className="slider-row">
              <span>
                窗口圆角
                <b>{settings.radius}px</b>
              </span>
              <input
                type="range"
                min="16"
                max="40"
                step="1"
                value={settings.radius}
                onChange={(event) => onChange({ radius: Number(event.target.value) })}
              />
            </label>
            <div className="accent-row">
              <span>主色调</span>
              <div className="accent-swatches">
                {(Object.keys(ACCENTS) as AccentId[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`accent-swatch ${
                      settings.accent === key ? "is-active" : ""
                    }`}
                    onClick={() => onChange({ accent: key })}
                    title={ACCENTS[key].name}
                    aria-label={ACCENTS[key].name}
                    aria-pressed={settings.accent === key}
                  >
                    <i style={{ background: ACCENTS[key].hex }} />
                  </button>
                ))}
              </div>
            </div>
            <p className="settings-note">
              背景过亮时自动切换深色文字与暗调基底。
            </p>
          </section>

          <section className="settings-section">
            <div className="settings-section__title">
              <span>桌面行为</span>
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>贴边自动吸附</b>
                <span>拖到屏幕边缘时收成发光细条</span>
              </div>
              <Toggle
                checked={settings.autoSnap}
                onChange={(autoSnap) => onChange({ autoSnap })}
                label="贴边自动吸附"
              />
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>低电量自动降级</b>
                <span>暂停坐姿推理与毛玻璃动画</span>
              </div>
              <Toggle
                checked={settings.lowPower}
                onChange={(lowPower) => onChange({ lowPower })}
                label="低电量自动降级"
              />
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>专注时收起为悬浮胶囊</b>
                <span>窗口缩至 520×240 并置顶，可拖拽</span>
              </div>
              <Toggle
                checked={settings.compactFocus}
                onChange={(compactFocus) => onChange({ compactFocus })}
                label="专注时收起为悬浮胶囊"
              />
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section__title">
              <span>隐私与数据</span>
              <span className="settings-badge">
                <Icon name="shield" size={11} />
                本地优先
              </span>
            </div>
            <div className="privacy-list">
              <div>
                <Icon name="eye" size={14} />
                <span>截屏黑名单</span>
                <b>8 个应用</b>
              </div>
              <div>
                <Icon name="camera" size={14} />
                <span>摄像头画面</span>
                <b>仅内存 · 不落盘</b>
              </div>
              <div>
                <Icon name="keyboard" size={14} />
                <span>键盘事件</span>
                <b>仅计数 · 无明文</b>
              </div>
              <div>
                <Icon name="database" size={14} />
                <span>数据存储</span>
                <b>{production ? "本机 SQLite" : "本机存储 · 原型"}</b>
              </div>
            </div>
            <div className="settings-actions">
              <button type="button" className="ghost-btn" onClick={onExport}>
                <Icon name="download" size={14} />
                导出数据备份
              </button>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => onToast("隐私说明已打开（原型演示）")}
              >
                <Icon name="shield" size={14} />
                隐私说明
              </button>
            </div>
          </section>

          <section className="settings-section settings-section--about">
            <div>
              <BrandLine />
              <span>
                {production ? "LuminaDesk 1.1 · MVP" : "LuminaDesk 0.1 · 桌面评审版"}
              </span>
            </div>
            <button type="button" className="text-btn" onClick={onReset}>
              恢复默认外观
            </button>
          </section>
        </div>
      </aside>
    </div>
  );
}

function BrandLine() {
  return (
    <span className="settings-brand">
      <i />
      澄镜专注
    </span>
  );
}
