import { useCallback, useEffect, useState } from "react";
import { Icon } from "./icons";
import { Toggle } from "./Toggle";

const DROPBOX_CONSOLE_URL = "https://www.dropbox.com/developers/apps";
const WEB_SYNC_STORAGE_KEY = "luminadesk.sync.preview";

const DEFAULT_PUBLIC_CONFIG: SyncConfigPublic = {
  environment: "preview",
  defaultRemotePath: "/luminadesk-sync.json",
  defaultLocalFolder: "~/Dropbox/LuminaDesk",
  enabled: false,
  mode: "dropbox_api",
  appKey: "",
  hasAccessToken: false,
  hasRefreshToken: false,
  remotePath: "/luminadesk-sync.json",
  localFolder: "~/Dropbox/LuminaDesk",
  autoSyncOnFinish: true,
  deviceId: "lumina-preview",
  lastSyncAt: null,
  lastSyncStatus: null,
};

function readPreviewConfig(): SyncConfigPublic {
  try {
    const raw = window.localStorage.getItem(WEB_SYNC_STORAGE_KEY);
    if (!raw) return DEFAULT_PUBLIC_CONFIG;
    return { ...DEFAULT_PUBLIC_CONFIG, ...(JSON.parse(raw) as Partial<SyncConfigPublic>) };
  } catch {
    return DEFAULT_PUBLIC_CONFIG;
  }
}

function formatSyncTime(ts?: number | null): string {
  if (!ts) return "尚未同步";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function DropboxSyncModal({
  onClose,
  onSynced,
  onToast,
}: {
  onClose: () => void;
  onSynced?: () => void;
  onToast: (message: string) => void;
}) {
  const api = window.luminaDesktop;
  const hasNativeSync = Boolean(api?.getSyncConfig);

  const [cfg, setCfg] = useState<SyncConfigPublic>(() =>
    hasNativeSync
      ? { ...DEFAULT_PUBLIC_CONFIG, defaultRemotePath: "", defaultLocalFolder: "", remotePath: "", localFolder: "" }
      : readPreviewConfig(),
  );
  const [appKeyInput, setAppKeyInput] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [pkceInfo, setPkceInfo] = useState<PkceStartResult | null>(null);
  const [manualToken, setManualToken] = useState("");
  const [showAdvancedToken, setShowAdvancedToken] = useState(false);
  const [remotePathInput, setRemotePathInput] = useState(() => cfg.remotePath);
  const [localFolderInput, setLocalFolderInput] = useState(() => cfg.localFolder);
  const [busy, setBusy] = useState(false);
  const [confirmedFolder, setConfirmedFolder] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);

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

  const syncFromConfig = useCallback((next: SyncConfigPublic) => {
    setCfg(next);
    setAppKeyInput(next.appKey || "");
    setRemotePathInput(next.remotePath || next.defaultRemotePath);
    setLocalFolderInput(next.localFolder || next.defaultLocalFolder);
    if (!hasNativeSync) {
      window.localStorage.setItem(WEB_SYNC_STORAGE_KEY, JSON.stringify(next));
    }
  }, [hasNativeSync]);

  useEffect(() => {
    if (!api?.getSyncConfig) {
      syncFromConfig(readPreviewConfig());
      return;
    }
    let alive = true;
    api
      .getSyncConfig()
      .then((loaded) => {
        if (alive && loaded) syncFromConfig(loaded);
      })
      .catch(() => undefined);
    const unsub = api.onSyncUpdated?.((updated) => {
      if (alive) syncFromConfig(updated);
    });
    return () => {
      alive = false;
      unsub?.();
    };
  }, [api, syncFromConfig]);

  const applyPatch = async (patch: SyncConfigPatch) => {
    if (api?.updateSyncConfig) {
      const updated = await api.updateSyncConfig(patch);
      syncFromConfig(updated);
      return updated;
    }
    const next: SyncConfigPublic = {
      ...cfg,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(patch.appKey !== undefined ? { appKey: patch.appKey } : {}),
      ...(patch.remotePath !== undefined ? { remotePath: patch.remotePath } : {}),
      ...(patch.localFolder !== undefined ? { localFolder: patch.localFolder } : {}),
      ...(patch.autoSyncOnFinish !== undefined
        ? { autoSyncOnFinish: patch.autoSyncOnFinish }
        : {}),
      ...(patch.accessToken ? { hasAccessToken: true, enabled: true } : {}),
      ...(patch.clearAuth ? { hasAccessToken: false, hasRefreshToken: false } : {}),
    };
    syncFromConfig(next);
    return next;
  };

  const submitPatch = (patch: SyncConfigPatch) => {
    void applyPatch(patch).then(() => setStatusBanner(null)).catch((err) => {
      setStatusBanner({ tone: "err", text: String(err) });
    });
  };

  const targetPatch = (): SyncConfigPatch => cfg.mode === "dropbox_api"
    ? { remotePath: remotePathInput.trim() || cfg.defaultRemotePath }
    : { localFolder: localFolderInput.trim() || cfg.defaultLocalFolder };

  const openExternal = async (url: string) => {
    if (api?.openExternalUrl) {
      await api.openExternalUrl(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleStartPkce = async () => {
    const trimmedKey = appKeyInput.trim();
    if (!trimmedKey) {
      setStatusBanner({
        tone: "err",
        text: "请先在第 1 步填入你在 Dropbox App Console 创建的 App key。",
      });
      return;
    }
    setBusy(true);
    setStatusBanner(null);
    try {
      await applyPatch({ appKey: trimmedKey, mode: "dropbox_api" });
      if (api?.startDropboxAuth) {
        const res = await api.startDropboxAuth(trimmedKey, false);
        setPkceInfo(res);
        try {
          await openExternal(res.authUrl);
          setStatusBanner({
            tone: "info",
            text: "已在浏览器打开 Dropbox 授权页，请点击 Allow 并将授权码粘贴到第 2 步。",
          });
        } catch {
          setStatusBanner({
            tone: "err",
            text: "无法打开默认浏览器。请点击「复制授权链接」，再手动用浏览器打开。",
          });
        }
      } else {
        const fakeUrl = `https://www.dropbox.com/oauth2/authorize?client_id=${encodeURIComponent(
          trimmedKey,
        )}&response_type=code&token_access_type=offline`;
        setPkceInfo({ authUrl: fakeUrl, verifier: "preview-verifier" });
        await openExternal(fakeUrl);
        setStatusBanner({
          tone: "info",
          text: "已生成 OAuth2 PKCE 授权链接，请在浏览器点击 Allow 后复制授权码。",
        });
      }
    } catch (err) {
      setStatusBanner({
        tone: "err",
        text: typeof err === "string" ? err : "启动 Dropbox PKCE 授权失败",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFinishPkce = async () => {
    const code = authCode.trim();
    if (!code) {
      setStatusBanner({ tone: "err", text: "请粘贴从浏览器获取的 Dropbox 授权码。" });
      return;
    }
    setBusy(true);
    setStatusBanner({ tone: "info", text: "正在连接 Dropbox 并验证授权码…" });
    try {
      const updated = api?.finishDropboxAuth
        ? await api.finishDropboxAuth(code, pkceInfo?.verifier)
        : await applyPatch({ accessToken: code, enabled: true });
      syncFromConfig(updated);
      setAuthCode("");
      setPkceInfo(null);
      setStatusBanner({
        tone: "ok",
        text: updated.hasRefreshToken
          ? "Dropbox 账号绑定成功。已获取长期离线凭证，可以点击「立即同步」。"
          : "Dropbox 账号绑定成功。可以点击「立即同步」。",
      });
      onToast("Dropbox 授权绑定成功");
    } catch (err) {
      setStatusBanner({
        tone: "err",
        text: typeof err === "string" ? err : "换取 Dropbox 令牌失败，请检查授权码是否过期",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManualToken = async () => {
    const trimmed = manualToken.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await applyPatch({
        mode: "dropbox_api",
        accessToken: trimmed,
        enabled: true,
      });
      setManualToken("");
      setStatusBanner({
        tone: "ok",
        text: "已保存手动 Access Token，可立即测试同步。",
      });
      onToast("已保存 Dropbox Access Token");
    } catch (err) {
      setStatusBanner({
        tone: "err",
        text: typeof err === "string" ? err : "保存 Access Token 失败，请重试",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    setStatusBanner({ tone: "info", text: "正在同步学习数据，等待完成时可以继续使用应用。" });
    try {
      await applyPatch({
        appKey: appKeyInput.trim(),
        ...targetPatch(),
      });
      if (api?.syncNow) {
        const res = await api.syncNow();
        setStatusBanner({
          tone: "ok",
          text: res.message,
        });
        onToast("Dropbox 学习数据同步完成");
        onSynced?.();
      } else {
        const nowTs = Date.now();
        const next: SyncConfigPublic = {
          ...cfg,
          enabled: true,
          lastSyncAt: nowTs,
          lastSyncStatus: "预览模式：已校验脱敏导出包（不含任何延时摄影视频）",
        };
        syncFromConfig(next);
        setStatusBanner({
          tone: "ok",
          text: "预览校验通过：学习记录、频率曲线与待办已打包（自动排除全部视频文件）。",
        });
        onToast("同步校验完成（预览模式）");
      }
    } catch (err) {
      setStatusBanner({
        tone: "err",
        text: typeof err === "string" ? err : "同步失败，请检查网络或 Dropbox 权限配置",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFolderMigration = async () => {
    const folder = cfg.localFolder;
    if (busy || !api?.migrateDropboxFolder || cfg.mode !== "dropbox_folder"
      || !folder || confirmedFolder !== folder || localFolderInput.trim() !== folder) return;
    setBusy(true);
    try {
      const result = await api.migrateDropboxFolder(folder);
      setStatusBanner({ tone: "ok", text: result.message });
      setConfirmedFolder(null);
      onToast(result.message);
      onSynced?.();
    } catch (err) {
      setStatusBanner({ tone: "err", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const isConnected =
    cfg.mode === "dropbox_folder"
      ? Boolean(localFolderInput.trim())
      : cfg.hasRefreshToken || cfg.hasAccessToken;

  const environmentLabel = {
    preview: hasNativeSync ? "读取中" : "网页预览",
    production: "正式",
    development: "开发",
    staging: "验收",
  }[cfg.environment];

  return (
    <div className="overlay-scrim overlay-scrim--top" onMouseDown={onClose}>
      <div
        className="sync-modal glass-strong"
        role="dialog"
        aria-modal="true"
        aria-label="Dropbox 学习数据同步向导"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="sync-modal__head">
          <div>
            <span className="eyebrow">数据同步 · {environmentLabel}环境</span>
            <h2>
              <Icon name="cloud" size={20} />
              Dropbox 学习数据同步
            </h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭同步设置">
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className="sync-modal__scroll">
          <div className="sync-exclude-banner">
            <span className="sync-exclude-banner__icon">
              <Icon name="shield" size={15} />
            </span>
            <div>
              <b>轻量纯数据双向合并 · 严格排除延时摄影视频</b>
              <p>
                同步范围仅含专注统计、输入频率曲线与待办日程（单文件 JSON，通常 &lt; 200 KB），
                <b>绝不上传</b>任何本地延时摄影 <code>.mp4</code> 视频或路径，也不销毁其他设备已有的本地视频关联。
              </p>
            </div>
          </div>

          {cfg.targetIssue && (
            <div className="sync-status-box sync-status-box--err" role="status">
              <div>
                <b>已暂停同步：{cfg.targetIssue}</b>
                <span>改用专用目标不会移动或导入旧数据。</span>
                <button type="button" className="ghost-btn" disabled={busy}
                  onClick={() => submitPatch(cfg.mode === "dropbox_api"
                    ? { remotePath: cfg.defaultRemotePath, enabled: false }
                    : { localFolder: cfg.defaultLocalFolder, enabled: false })}>
                  使用当前环境默认目标
                </button>
              </div>
            </div>
          )}

          <div className="sync-mode-tabs" role="tablist" aria-label="Dropbox 同步方式">
            <button
              type="button"
              role="tab"
              aria-selected={cfg.mode === "dropbox_api"}
              className={cfg.mode === "dropbox_api" ? "is-active" : ""}
              onClick={() => submitPatch({ mode: "dropbox_api" })}
            >
              <b>Dropbox 云端直连（推荐）</b>
              <span>Super-Productivity 同款 OAuth2 PKCE · 免装客户端</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={cfg.mode === "dropbox_folder"}
              className={cfg.mode === "dropbox_folder" ? "is-active" : ""}
              onClick={() => submitPatch({ mode: "dropbox_folder" })}
            >
              <b>本地 Dropbox 同步目录</b>
              <span>适合已安装 Dropbox 桌面客户端 · 零配置授权</span>
            </button>
          </div>

          {cfg.mode === "dropbox_api" ? (
            <div className="sync-steps">
              <section className="sync-step">
                <div className="sync-step__badge">STEP 1</div>
                <div className="sync-step__body">
                  <div className="sync-step__title-row">
                    <h3>创建专属 Dropbox App 并填入 App Key</h3>
                    <button
                      type="button"
                      className="sync-link-btn"
                      onClick={() => {
                        void openExternal(DROPBOX_CONSOLE_URL).catch(() =>
                          setStatusBanner({ tone: "err", text: "无法打开 Dropbox App Console。" }),
                        );
                      }}
                    >
                      <Icon name="link" size={12} />
                      打开 Dropbox App Console
                    </button>
                  </div>
                  <ol className="sync-guide-list">
                    <li>
                      在控制台点击 <b>Create app</b> → 选择 <b>Scoped access</b> → 选择{" "}
                      <b>App folder</b>（仅访问应用独立目录，保护网盘隐私）并命名（如{" "}
                      <code>LuminaDesk-Sync</code>）。
                    </li>
                    <li>
                      打开顶部 <b>Permissions</b> 标签页，勾选{" "}
                      <code>files.content.read</code> 与 <code>files.content.write</code>
                      ，点击底部 <b>Submit</b> 生效！
                    </li>
                    <li>
                      切回 <b>Settings</b> 标签页，复制 <b>App key</b> 粘贴到下方：
                    </li>
                  </ol>
                  <div className="sync-input-row">
                    <input
                      type="text"
                      className="sync-input"
                      placeholder="粘贴 Dropbox App key（例如：a1b2c3d4e5f6g7h）"
                      value={appKeyInput}
                      onChange={(e) => setAppKeyInput(e.target.value)}
                      onBlur={() => {
                        if (appKeyInput.trim() !== cfg.appKey) {
                          submitPatch({ appKey: appKeyInput.trim() });
                        }
                      }}
                    />
                  </div>
                </div>
              </section>

              <section className="sync-step">
                <div className="sync-step__badge">STEP 2</div>
                <div className="sync-step__body">
                  <div className="sync-step__title-row">
                    <h3>浏览器 PKCE 授权绑定</h3>
                    {(cfg.hasRefreshToken || cfg.hasAccessToken) && (
                      <span className="sync-auth-pill is-connected">
                        <Icon name="check" size={11} />
                        {cfg.hasRefreshToken ? "已绑定长期离线 Refresh Token" : "已配置 Access Token"}
                      </span>
                    )}
                  </div>
                  <p className="sync-step__desc">
                    采用与 Super-Productivity 相同的无密钥 PKCE 流程：无需填写 Redirect URI，浏览器点{" "}
                    <b>Allow</b> 后将显示的授权码粘贴回来即可自动永久续期。
                  </p>
                  <div className="sync-auth-actions">
                    <button
                      type="button"
                      className="ghost-btn"
                      disabled={busy}
                      onClick={() => void handleStartPkce()}
                    >
                      <Icon name="link" size={14} />
                      1. 打开浏览器获取授权码
                    </button>
                    {pkceInfo && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={async () => {
                          const copied = await api?.copyText?.(pkceInfo.authUrl);
                          onToast(copied ? "授权链接已复制到剪贴板" : "无法复制授权链接");
                        }}
                      >
                        复制授权链接
                      </button>
                    )}
                    {(cfg.hasRefreshToken || cfg.hasAccessToken) && (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          submitPatch({ clearAuth: true, enabled: false });
                          onToast("已清除本地 Dropbox 授权凭证");
                        }}
                      >
                        解除绑定
                      </button>
                    )}
                  </div>

                  <div className="sync-input-row">
                    <input
                      type="text"
                      className="sync-input"
                      placeholder="粘贴浏览器显示的 Dropbox 授权码 (Access Code)"
                      value={authCode}
                      onChange={(e) => setAuthCode(e.target.value)}
                    />
                    <button
                      type="button"
                      className="primary-btn sync-inline-primary"
                      disabled={busy || !authCode.trim()}
                      onClick={() => void handleFinishPkce()}
                    >
                      2. 完成绑定
                    </button>
                  </div>

                  <div className="sync-advanced">
                    <button
                      type="button"
                      className="sync-advanced__toggle"
                      onClick={() => setShowAdvancedToken((v) => !v)}
                    >
                      <Icon name="chevron-right" size={12} />
                      高级选项：直接粘贴 Generated Access Token
                    </button>
                    {showAdvancedToken && (
                      <div className="sync-input-row" style={{ marginTop: 6 }}>
                        <input
                          type="password"
                          className="sync-input"
                          placeholder="sl.B...（Dropbox 控制台生成的临时访问令牌）"
                          value={manualToken}
                          onChange={(e) => setManualToken(e.target.value)}
                        />
                        <button
                          type="button"
                          className="ghost-btn"
                          disabled={busy || !manualToken.trim()}
                          onClick={() => void handleSaveManualToken()}
                        >
                          保存令牌
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <section className="sync-step">
                <div className="sync-step__badge">STEP 3</div>
                <div className="sync-step__body">
                  <h3>远端文件路径与自动同步策略</h3>
                  <div className="sync-input-row">
                    <input
                      type="text"
                      className="sync-input"
                      value={remotePathInput}
                      onChange={(e) => setRemotePathInput(e.target.value)}
                      onBlur={() =>
                        submitPatch({
                          remotePath: remotePathInput.trim() || cfg.defaultRemotePath,
                        })
                      }
                      placeholder={cfg.defaultRemotePath}
                      readOnly={cfg.environment === "development" || cfg.environment === "staging"}
                    />
                  </div>
                </div>
              </section>
            </div>
          ) : (
            <div className="sync-steps">
              <section className="sync-step">
                <div className="sync-step__badge">FOLDER</div>
                <div className="sync-step__body">
                  <h3>指定本地 Dropbox 同步文件夹</h3>
                  <p className="sync-step__desc">
                    新版只写入 <code>LuminaDesk-Sync-V2</code> 中的独立快照（不含视频）。
                    首次启用须在一台设备迁移；其他新版设备等待 Dropbox 下载后，直接点击「立即同步」。旧文件不会被覆盖或删除。
                  </p>
                  <div className="sync-input-row">
                    <input
                      type="text"
                      className="sync-input"
                      value={localFolderInput}
                      onChange={(e) => {
                        setLocalFolderInput(e.target.value);
                        setConfirmedFolder(null);
                      }}
                      onBlur={() =>
                        submitPatch({
                          localFolder: localFolderInput.trim() || cfg.defaultLocalFolder,
                        })
                      }
                      placeholder={cfg.defaultLocalFolder}
                    />
                  </div>
                  {api?.migrateDropboxFolder && cfg.folderV2SeedPresent === false && (
                    <>
                      <label className="sync-step__desc">
                        <input
                          type="checkbox"
                          checked={Boolean(cfg.localFolder && confirmedFolder === cfg.localFolder)}
                          onChange={(event) => setConfirmedFolder(event.target.checked ? cfg.localFolder : null)}
                        />
                        我已停止旧设备对这个目录的同步，并选择本机作为首台迁移设备。
                      </label>
                      <button
                        type="button"
                        className="ghost-btn"
                        disabled={busy || Boolean(cfg.targetIssue) || !cfg.localFolder
                          || confirmedFolder !== cfg.localFolder || localFolderInput.trim() !== cfg.localFolder}
                        onClick={() => void handleFolderMigration()}
                      >
                        启用 V2 并迁移旧文件
                      </button>
                    </>
                  )}
                </div>
              </section>
            </div>
          )}

          <div className="sync-toggles">
            <div className="settings-toggle-row">
              <div>
                <b>启用 Dropbox 数据同步</b>
                <span>开启后支持在主界面顶部一键同步与自动后台合并</span>
              </div>
              <Toggle
                checked={cfg.enabled}
                onChange={(enabled) => submitPatch({ enabled })}
                label="启用 Dropbox 数据同步"
              />
            </div>
            <div className="settings-toggle-row">
              <div>
                <b>每轮专注完成后自动同步</b>
                <span>专注结算写入本地 SQLite 后，后台静默合并上传最新学习数据</span>
              </div>
              <Toggle
                checked={cfg.autoSyncOnFinish}
                onChange={(autoSyncOnFinish) => submitPatch({ autoSyncOnFinish })}
                label="每轮专注完成后自动同步"
              />
            </div>
          </div>

          {(statusBanner || cfg.lastSyncStatus) && (
            <div
              className={`sync-status-box sync-status-box--${
                statusBanner?.tone ?? "info"
              }`}
            >
              <Icon
                name={statusBanner?.tone === "err" ? "wifi-off" : "check"}
                size={14}
              />
              <div>
                <b>{statusBanner ? statusBanner.text : cfg.lastSyncStatus}</b>
                <span>最近同步：{formatSyncTime(cfg.lastSyncAt)}</span>
              </div>
            </div>
          )}
        </div>

        <footer className="sync-modal__foot">
          <div className="sync-foot-meta">
            <span>设备标识：{cfg.deviceId}</span>
            <span>上次同步：{formatSyncTime(cfg.lastSyncAt)}</span>
          </div>
          <div className="sync-foot-actions">
            <button type="button" className="ghost-btn" onClick={onClose}>
              关闭
            </button>
            <button
              type="button"
              className="primary-btn"
              disabled={busy || !isConnected}
              onClick={() => void handleSyncNow()}
            >
              <Icon name="refresh" size={14} />
              {busy ? "正在双向合并同步…" : "立即同步学习数据"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
