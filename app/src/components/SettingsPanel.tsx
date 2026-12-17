import { appVersion } from "../lib/buildInfo";
import { useEffect, useRef, useState } from "react";
import type { AccentId, Settings } from "../types";
import { ACCENTS, applyThemeVars } from "../lib/data";
import { Icon } from "./icons";
import { Toggle } from "./Toggle";

export function SettingsPanel({
  settings,
  adaptiveTheme,
  production,
  nativeEnvironment = null,
  initialUpdateInfo = null,
  onUpdateInfoChange,
  onChange,
  onRefreshTheme,
  onOpenSync,
  onOpenPostureCalib,
  onClose,
  onExport,
  onReset,
  onToast,
}: {
  settings: Settings;
  adaptiveTheme?: AdaptiveTheme | null;
  production: boolean;
  nativeEnvironment?: NativeAppEnvironment | null;
  initialUpdateInfo?: AppUpdateInfo | null;
  onUpdateInfoChange?: (info: AppUpdateInfo | null) => void;
  onChange: (patch: Partial<Settings>) => void;
  onRefreshTheme?: () => void;
  onOpenSync?: () => void;
  onOpenPostureCalib?: () => void;
  onClose: () => void;
  onExport: () => void;
  onReset: () => void;
  onToast: (message: string) => void;
}) {
  const [tlConfig, setTlConfig] = useState<TimelapseConfig>({
    enabled: settings.timelapse,
    intervalSec: 30,
    blacklist: ["1Password", "Bitwarden", "KeePass", "密码", "银行"],
    maxStorageMb: 2048,
  });
  const [tlStatus, setTlStatus] = useState<TimelapseStatus | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(
    initialUpdateInfo,
  );
  const [updateBusy, setUpdateBusy] = useState<"check" | "install" | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [draftAppearance, setDraftAppearance] = useState({
    glassAlpha: settings.glassAlpha,
    blur: settings.blur,
    radius: settings.radius,
  });
  const previewRafRef = useRef<number | null>(null);
  const commitTimerRef = useRef<number | null>(null);
  const draftRef = useRef(draftAppearance);

  useEffect(() => {
    const next = {
      glassAlpha: settings.glassAlpha,
      blur: settings.blur,
      radius: settings.radius,
    };
    draftRef.current = next;
    setDraftAppearance(next);
  }, [settings.blur, settings.glassAlpha, settings.radius]);

  useEffect(() => {
    return () => {
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
      }
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
    };
  }, []);

  const previewAppearance = (
    patch: Partial<{ glassAlpha: number; blur: number; radius: number }>,
  ) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraftAppearance(next);
    if (previewRafRef.current !== null) {
      window.cancelAnimationFrame(previewRafRef.current);
    }
    previewRafRef.current = window.requestAnimationFrame(() => {
      previewRafRef.current = null;
      applyThemeVars({ ...settings, ...draftRef.current }, adaptiveTheme);
    });
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
    }
    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = null;
      onChange(draftRef.current);
    }, 120);
  };

  const commitAppearance = () => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    onChange(draftRef.current);
  };

  useEffect(() => {
    if (initialUpdateInfo) setUpdateInfo(initialUpdateInfo);
  }, [initialUpdateInfo]);

  useEffect(() => {
    const api = window.luminaDesktop;
    if (!api?.getTimelapseConfig) return;
    let alive = true;
    api
      .getTimelapseConfig()
      .then((cfg) => {
        if (alive && cfg) setTlConfig(cfg);
      })
      .catch(() => undefined);
    api
      .getTimelapseStatus?.()
      .then((st) => {
        if (alive && st) setTlStatus(st);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const updateTimelapse = (patch: Partial<TimelapseConfig>) => {
    const next = { ...tlConfig, ...patch };
    setTlConfig(next);
    if (patch.enabled !== undefined) {
      onChange({ timelapse: patch.enabled });
    }
    void window.luminaDesktop?.setTimelapseConfig?.(next);
  };

  const handleCheckUpdate = async () => {
    const api = window.luminaDesktop;
    if (!api?.checkAppUpdate) return;
    setUpdateBusy("check");
    setUpdateError(null);
    try {
      const info = await api.checkAppUpdate();
      setUpdateInfo(info);
      onUpdateInfoChange?.(info);
      window.localStorage.setItem(
        "luminadesk.lastUpdateCheckAt",
        String(Date.now()),
      );
      onToast(info.statusMessage);
    } catch (err) {
      setUpdateError(String(err));
    } finally {
      setUpdateBusy(null);
    }
  };

  const handleInstallUpdate = async () => {
    const api = window.luminaDesktop;
    if (
      nativeEnvironment !== "production" ||
      !api?.installAppUpdate ||
      !updateInfo?.assetName ||
      !updateInfo?.assetUrl ||
      !updateInfo?.sha256Url
    ) {
      return;
    }
    setUpdateBusy("install");
    setUpdateError(null);
    try {
      const res = await api.installAppUpdate({
        assetName: updateInfo.assetName,
        assetUrl: updateInfo.assetUrl,
        sha256Url: updateInfo.sha256Url,
      });
      onToast(res.message);
    } catch (err) {
      setUpdateError(String(err));
    } finally {
      setUpdateBusy(null);
    }
  };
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
            <div className="settings-toggle-row">
              <div>
                <b>桌面色调自适应</b>
                <span>根据桌面壁纸亮度与主色调自动调节玻璃底色与浓度</span>
              </div>
              <Toggle
                checked={settings.autoAdapt}
                onChange={(autoAdapt) => onChange({ autoAdapt })}
                label="桌面色调自适应"
              />
            </div>
            {adaptiveTheme && (
              <div className="adaptive-status">
                <i
                  className="adaptive-status__swatch"
                  style={{
                    background: `rgb(${adaptiveTheme.dominantRgb.join(",")})`,
                  }}
                />
                <span>
                  {adaptiveTheme.tone === "light" ? "浅色磨砂" : "深色琉璃"} ·
                  亮度 {Math.round(adaptiveTheme.meanLuma * 100)}% ·{" "}
                  {adaptiveTheme.sourceLabel}
                </span>
                {onRefreshTheme && (
                  <button
                    type="button"
                    className="adaptive-status__btn"
                    onClick={onRefreshTheme}
                  >
                    重新采样
                  </button>
                )}
              </div>
            )}
            <label className="slider-row">
              <span>
                玻璃浓度 / 清晰度
                <b>{Math.round(draftAppearance.glassAlpha * 100)}%</b>
              </span>
              <input
                type="range"
                min="8"
                max="36"
                step="1"
                value={Math.round(draftAppearance.glassAlpha * 100)}
                onChange={(event) =>
                  previewAppearance({
                    glassAlpha: Number(event.target.value) / 100,
                  })
                }
                onPointerUp={commitAppearance}
                onKeyUp={commitAppearance}
                onBlur={commitAppearance}
              />
            </label>
            <label className="slider-row">
              <span>
                高斯模糊
                <b>{draftAppearance.blur}px</b>
              </span>
              <input
                type="range"
                min="0"
                max="40"
                step="1"
                value={draftAppearance.blur}
                onChange={(event) =>
                  previewAppearance({ blur: Number(event.target.value) })
                }
                onPointerUp={commitAppearance}
                onKeyUp={commitAppearance}
                onBlur={commitAppearance}
              />
            </label>
            <label className="slider-row">
              <span>
                窗口圆角
                <b>{draftAppearance.radius}px</b>
              </span>
              <input
                type="range"
                min="16"
                max="40"
                step="1"
                value={draftAppearance.radius}
                onChange={(event) =>
                  previewAppearance({ radius: Number(event.target.value) })
                }
                onPointerUp={commitAppearance}
                onKeyUp={commitAppearance}
                onBlur={commitAppearance}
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
                    <i
                      style={{
                        background:
                          key === "auto"
                            ? adaptiveTheme?.accentHex ??
                              "conic-gradient(from 160deg, #9fe8f2, #a6b8ff, #f3ce93, #9fe8f2)"
                            : ACCENTS[key].hex,
                      }}
                    />
                  </button>
                ))}
              </div>
            </div>
            <p className="settings-note">
              亮色或高纹理桌面将自动提高磨砂浓度并切换深色高对比文字。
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
                <b>专注时收起为桌面浮条</b>
                <span>保留右侧置顶计时器与置底数据面板</span>
              </div>
              <Toggle
                checked={settings.compactFocus}
                onChange={(compactFocus) => onChange({ compactFocus })}
                label="专注时收起为桌面浮条"
              />
            </div>
            {window.luminaDesktop?.resetWidgetLayout && (
              <div className="settings-toggle-row">
                <div>
                  <b>桌面组件位置</b>
                  <span>恢复右侧置顶计时器与置底数据的默认停靠</span>
                </div>
                <button
                  type="button"
                  className="ghost-btn settings-inline-btn"
                  onClick={() => {
                    window.luminaDesktop?.resetWidgetLayout?.();
                    onToast("已恢复桌面右侧默认位置");
                  }}
                >
                  重置位置
                </button>
              </div>
            )}
          </section>

          <section className="settings-section">
            <div className="settings-section__title">
              <span>计时玩法与休息伴学</span>
              <small>V1.6</small>
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>计时表盘视觉</b>
                <span>点击计时数字也能快速轮换</span>
              </div>
              <div className="seg-tabs">
                {(
                  [
                    ["classic", "读秒"],
                    ["fuzzy", "模糊"],
                    ["liquid", "液面"],
                  ] as const
                ).map(([modeId, label]) => (
                  <button
                    key={modeId}
                    type="button"
                    className={
                      (settings.timerDisplayMode ?? "classic") === modeId
                        ? "is-active"
                        : ""
                    }
                    onClick={() => onChange({ timerDisplayMode: modeId })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>心流航线伴学游戏</b>
                <span>由输入节律驱动，思考停顿不扣分</span>
              </div>
              <Toggle
                checked={settings.kpmGameEnabled ?? true}
                onChange={(kpmGameEnabled) => onChange({ kpmGameEnabled })}
                label="心流航线伴学游戏"
              />
            </div>
            {(settings.kpmGameEnabled ?? true) && (
              <div className="settings-toggle-row">
                <div>
                  <b>伴学画布世界</b>
                  <span>在主页图鉴、置底数据卡和专注浮层切换体验</span>
                </div>
                <div className="seg-tabs">
                  <button
                    type="button"
                    className={
                      (settings.kpmGameSkin ?? "orbit") === "orbit"
                        ? "is-active"
                        : ""
                    }
                    onClick={() => onChange({ kpmGameSkin: "orbit" })}
                  >
                    星穹航线
                  </button>
                  <button
                    type="button"
                    className={
                      settings.kpmGameSkin === "terrarium" ? "is-active" : ""
                    }
                    onClick={() => onChange({ kpmGameSkin: "terrarium" })}
                  >
                    桌隅苔藓
                  </button>
                  <button
                    type="button"
                    className={
                      settings.kpmGameSkin === "abyss" ? "is-active" : ""
                    }
                    onClick={() => onChange({ kpmGameSkin: "abyss" })}
                  >
                    深海微潜
                  </button>
                </div>
              </div>
            )}
            <div className="settings-toggle-row">
              <div>
                <b>休息换步轻提示音</b>
                <span>做眼操或闭眼呼吸时温柔提示下一节</span>
              </div>
              <Toggle
                checked={settings.restAudioCue ?? true}
                onChange={(restAudioCue) => onChange({ restAudioCue })}
                label="休息换步轻提示音"
              />
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>坐姿估计与模型校准</b>
                <span>纯 Rust + ONNX Runtime 端侧推理 · 帧不落盘</span>
              </div>
              {onOpenPostureCalib ? (
                <button
                  type="button"
                  className="ghost-btn settings-inline-btn"
                  onClick={() => {
                    onClose();
                    onOpenPostureCalib();
                  }}
                >
                  <Icon name="posture" size={13} />
                  坐姿校准
                </button>
              ) : (
                <Toggle
                  checked={settings.posture}
                  onChange={(posture) => onChange({ posture })}
                  label="实时坐姿守护"
                />
              )}
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section__title">
              <span>延时摄影与云端同步</span>
              <small>V1.5</small>
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>专注桌面延时摄影</b>
                <span>
                  定时捕捉桌面并本地合成 24fps MP4 ·{" "}
                  {tlStatus
                    ? `已存 ${tlStatus.clipCount} 段 (${(
                        tlStatus.storageBytes /
                        (1024 * 1024)
                      ).toFixed(1)} MB)`
                    : "成片后自动删帧"}
                </span>
              </div>
              <Toggle
                checked={tlConfig.enabled}
                onChange={(enabled) => updateTimelapse({ enabled })}
                label="专注桌面延时摄影"
              />
            </div>
            {tlStatus?.statusNote && (
              <p className="settings-note settings-status-note">
                延时摄影状态：{tlStatus.statusNote}
              </p>
            )}
            <div className="settings-toggle-row">
              <div>
                <b>捕捉采样间隔</b>
                <span>间隔越短画面越连贯，推荐 30 秒 / 帧</span>
              </div>
              <div className="seg-tabs">
                {[15, 30, 60].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={tlConfig.intervalSec === sec ? "is-active" : ""}
                    onClick={() => updateTimelapse({ intervalSec: sec })}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>
            <div className="settings-actions">
              {onOpenSync && (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => {
                    onClose();
                    onOpenSync();
                  }}
                >
                  <Icon name="cloud" size={14} />
                  配置 Dropbox 同步（不含视频）
                </button>
              )}
              {window.luminaDesktop?.openTimelapseFolder && (
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => void window.luminaDesktop?.openTimelapseFolder?.()}
                >
                  <Icon name="folder" size={14} />
                  延时视频目录
                </button>
              )}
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
                onClick={() =>
                  onToast(
                    production
                      ? "隐私规则：仅计数键鼠频次，无字符明文、无网络上报"
                      : "隐私说明已打开（原型演示）",
                  )
                }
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
                LuminaDesk {appVersion} · {production ? "MVP" : "桌面评审版"}
                {updateInfo?.installKind ? ` · ${updateInfo.installKind}` : ""}
              </span>
            </div>
            <button type="button" className="text-btn" onClick={onReset}>
              恢复默认外观
            </button>
          </section>

          {window.luminaDesktop?.checkAppUpdate && (
            <section className="settings-section update-box">
              <div className="settings-section__title">
                <span>{nativeEnvironment === "production" ? "自动检查与升级" : "当前环境更新"}</span>
                <small>{nativeEnvironment === "production" ? "SHA256SUMS + pkexec" : "独立构建"}</small>
              </div>
              {nativeEnvironment === "production" && <div className="settings-toggle-row">
                <div>
                  <b>启动时自动检查更新</b>
                  <span>后台静默核对 GitHub Releases（每 6 小时最多一次）</span>
                </div>
                <Toggle
                  checked={settings.autoCheckUpdates ?? true}
                  onChange={(autoCheckUpdates) => onChange({ autoCheckUpdates })}
                  label="启动时自动检查更新"
                />
              </div>}
              <p className="update-box__msg">
                {updateInfo?.statusMessage ?? (nativeEnvironment === "production"
                  ? `当前版本 v${appVersion} · 将从 GitHub Releases 核对正式版与 SHA256SUMS。`
                  : `当前版本 v${appVersion} · 非正式环境不会自动更新或安装正式包。`)}
              </p>
              {updateInfo && (
                <div className="update-meta-row">
                  <span>
                    运行模式：
                    {updateInfo.installKind === "deb"
                      ? ".deb 系统安装"
                      : updateInfo.installKind === "appimage"
                        ? "AppImage 便携版"
                        : "开发构建"}
                  </span>
                  {updateInfo.assetSize ? (
                    <span>
                      {(updateInfo.assetSize / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  ) : null}
                </div>
              )}
              {updateInfo?.hasUpdate && updateInfo.releaseNotes && (
                <pre className="update-notes">{updateInfo.releaseNotes.trim()}</pre>
              )}
              {updateError && <p className="update-box__err">{updateError}</p>}
              <div className="settings-actions">
                <button
                  type="button"
                  className="ghost-btn"
                  disabled={updateBusy !== null}
                  onClick={() => void handleCheckUpdate()}
                >
                  <Icon name="refresh" size={14} />
                  {updateBusy === "check" ? "正在检查…" : "检查更新"}
                </button>
                {nativeEnvironment === "production" && updateInfo?.hasUpdate &&
                  updateInfo.assetName &&
                  updateInfo.assetUrl &&
                  updateInfo.sha256Url && (
                    <button
                      type="button"
                      className="ghost-btn update-install-btn"
                      disabled={updateBusy !== null}
                      onClick={() => void handleInstallUpdate()}
                    >
                      <Icon name="download" size={14} />
                      {updateBusy === "install"
                        ? "下载校验并升级中…"
                        : `升级至 v${updateInfo.latestVersion}`}
                    </button>
                  )}
                {updateInfo?.htmlUrl && (
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() =>
                      void window.luminaDesktop?.openExternalUrl?.(
                        updateInfo.htmlUrl!,
                      )
                    }
                  >
                    <Icon name="link" size={14} />
                    发行页
                  </button>
                )}
              </div>
            </section>
          )}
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
