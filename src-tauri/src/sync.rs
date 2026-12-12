use crate::store::{self, Session, TodoItem};
use gdk_pixbuf::gio::{prelude::ProxyResolverExt, Cancellable, ProxyResolver};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

const DROPBOX_TOKEN_URL: &str = "https://api.dropboxapi.com/oauth2/token";
const DROPBOX_DOWNLOAD_URL: &str = "https://content.dropboxapi.com/2/files/download";
const DROPBOX_UPLOAD_URL: &str = "https://content.dropboxapi.com/2/files/upload";
const MAX_SYNC_BUNDLE_BYTES: usize = 32 * 1024 * 1024;
static PROXY_RESOLVE_LOCK: Mutex<()> = Mutex::new(());

pub fn warm_proxy_resolver() {
    let _guard = PROXY_RESOLVE_LOCK.lock();
    let _ = ProxyResolver::default();
}

fn default_mode() -> String {
    "dropbox_api".into()
}

fn default_remote_path() -> String {
    "/luminadesk-sync.json".into()
}

fn default_local_folder() -> String {
    "~/Dropbox/LuminaDesk".into()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_mode")]
    pub mode: String, // "dropbox_api" | "dropbox_folder"
    #[serde(default)]
    pub app_key: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub token_expires_at: i64,
    #[serde(default = "default_remote_path")]
    pub remote_path: String,
    #[serde(default = "default_local_folder")]
    pub local_folder: String,
    #[serde(default = "default_true")]
    pub auto_sync_on_finish: bool,
    #[serde(default)]
    pub device_id: String,
    #[serde(default)]
    pub last_sync_at: Option<i64>,
    #[serde(default)]
    pub last_sync_status: Option<String>,
}

impl Default for SyncConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: default_mode(),
            app_key: String::new(),
            access_token: String::new(),
            refresh_token: String::new(),
            token_expires_at: 0,
            remote_path: default_remote_path(),
            local_folder: default_local_folder(),
            auto_sync_on_finish: true,
            device_id: format!("lumina-{}-{:x}", std::env::consts::OS, store::now_millis() & 0xffff_ffff),
            last_sync_at: None,
            last_sync_status: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigPublic {
    pub enabled: bool,
    pub mode: String,
    pub app_key: String,
    pub has_access_token: bool,
    pub has_refresh_token: bool,
    pub remote_path: String,
    pub local_folder: String,
    pub auto_sync_on_finish: bool,
    pub device_id: String,
    pub last_sync_at: Option<i64>,
    pub last_sync_status: Option<String>,
}

impl From<&SyncConfig> for SyncConfigPublic {
    fn from(cfg: &SyncConfig) -> Self {
        Self {
            enabled: cfg.enabled,
            mode: cfg.mode.clone(),
            app_key: cfg.app_key.clone(),
            has_access_token: !cfg.access_token.trim().is_empty(),
            has_refresh_token: !cfg.refresh_token.trim().is_empty(),
            remote_path: cfg.remote_path.clone(),
            local_folder: cfg.local_folder.clone(),
            auto_sync_on_finish: cfg.auto_sync_on_finish,
            device_id: cfg.device_id.clone(),
            last_sync_at: cfg.last_sync_at,
            last_sync_status: cfg.last_sync_status.clone(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigPatch {
    pub enabled: Option<bool>,
    pub mode: Option<String>,
    pub app_key: Option<String>,
    pub access_token: Option<String>,
    pub clear_auth: Option<bool>,
    pub remote_path: Option<String>,
    pub local_folder: Option<String>,
    pub auto_sync_on_finish: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PkceStartResult {
    pub auth_url: String,
    pub verifier: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBundle {
    pub app: String,
    pub schema_version: u32,
    pub synced_at: i64,
    pub device_id: String,
    pub excludes_video_data: bool,
    #[serde(default)]
    pub sessions: Vec<Session>,
    #[serde(default)]
    pub todos: Vec<TodoItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub ok: bool,
    pub synced_at: i64,
    pub pulled_sessions: usize,
    pub pulled_todos: usize,
    pub total_sessions: usize,
    pub total_todos: usize,
    pub payload_bytes: usize,
    pub message: String,
}

pub struct PkceExchange {
    credentials: (String, String), // (app key, verifier)
    code: String,
}

pub struct DropboxTokens {
    access_token: String,
    refresh_token: String,
    expires_in: i64,
}

impl PkceExchange {
    pub fn request_tokens(&self) -> Result<DropboxTokens, String> {
        let body = format!(
            "code={}&grant_type=authorization_code&client_id={}&code_verifier={}",
            url_encode(&self.code),
            url_encode(&self.credentials.0),
            url_encode(&self.credentials.1),
        );
        let output = dropbox_curl(DROPBOX_TOKEN_URL, "20")?
            .args([
                "-X",
                "POST",
                "-H",
                "Content-Type: application/x-www-form-urlencoded",
                "--data-raw",
                &body,
            ])
            .output()
            .map_err(|e| format!("无法调用 curl: {e}"))?;

        if output.status.code() == Some(28) {
            return Err("连接 Dropbox 授权服务超时，请确认系统代理可用后重试。".into());
        }
        if !output.status.success() {
            return Err(format!(
                "Dropbox 换取令牌失败: {}",
                String::from_utf8_lossy(&output.stderr)
            ));
        }

        let json: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| "Dropbox 返回了无效的响应格式".to_string())?;
        if let Some(err_desc) = json.get("error_description").and_then(|v| v.as_str()) {
            return Err(format!("Dropbox 授权错误: {err_desc}"));
        }
        let access_token = json
            .get("access_token")
            .and_then(|v| v.as_str())
            .filter(|token| !token.is_empty())
            .ok_or_else(|| "未返回 access_token，请检查授权码是否过期".to_string())?;
        let refresh_token = json
            .get("refresh_token")
            .and_then(|v| v.as_str())
            .unwrap_or_default();
        let expires_in = json
            .get("expires_in")
            .and_then(|v| v.as_i64())
            .unwrap_or(14_000)
            .max(0);

        Ok(DropboxTokens {
            access_token: access_token.to_string(),
            refresh_token: refresh_token.to_string(),
            expires_in,
        })
    }
}

pub struct SyncManager {
    pub config: SyncConfig,
    pending_pkce: Option<(String, String)>, // (app_key, verifier)
}

impl SyncManager {
    pub fn load(data_dir: &Path) -> Self {
        let path = config_file_path(data_dir);
        let mut config = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<SyncConfig>(&s).ok())
            .unwrap_or_default();
        if config.device_id.trim().is_empty() {
            config.device_id = SyncConfig::default().device_id;
        }
        config.remote_path = normalize_dropbox_path(&config.remote_path);
        Self {
            config,
            pending_pkce: None,
        }
    }

    pub fn save(&self, data_dir: &Path) {
        if let Ok(json) = serde_json::to_string_pretty(&self.config) {
            let _ = fs::create_dir_all(data_dir);
            let _ = fs::write(config_file_path(data_dir), json);
        }
    }

    pub fn apply_patch(&mut self, data_dir: &Path, patch: SyncConfigPatch) -> SyncConfigPublic {
        if let Some(enabled) = patch.enabled {
            self.config.enabled = enabled;
        }
        if let Some(mode) = patch.mode {
            if mode == "dropbox_api" || mode == "dropbox_folder" {
                if mode != self.config.mode {
                    self.pending_pkce = None;
                }
                self.config.mode = mode;
            }
        }
        if let Some(app_key) = patch.app_key {
            let app_key = app_key.trim();
            if app_key != self.config.app_key {
                self.pending_pkce = None;
                self.config.app_key = app_key.to_string();
            }
        }
        if let Some(token) = patch.access_token {
            let trimmed = token.trim();
            if !trimmed.is_empty() {
                self.config.access_token = trimmed.to_string();
                self.config.token_expires_at = 0;
                self.pending_pkce = None;
            }
        }
        if patch.clear_auth.unwrap_or(false) {
            self.pending_pkce = None;
            self.config.access_token.clear();
            self.config.refresh_token.clear();
            self.config.token_expires_at = 0;
        }
        if let Some(remote_path) = patch.remote_path {
            self.config.remote_path = normalize_dropbox_path(&remote_path);
        }
        if let Some(local_folder) = patch.local_folder {
            let trimmed = local_folder.trim();
            if !trimmed.is_empty() {
                self.config.local_folder = trimmed.to_string();
            }
        }
        if let Some(auto) = patch.auto_sync_on_finish {
            self.config.auto_sync_on_finish = auto;
        }
        self.save(data_dir);
        SyncConfigPublic::from(&self.config)
    }

    pub fn start_pkce(&mut self, app_key: &str) -> Result<PkceStartResult, String> {
        let clean_key = app_key.trim();
        if clean_key.is_empty() {
            return Err("请先填写 Dropbox App Key".into());
        }
        let verifier = generate_code_verifier()?;
        let challenge = pkce_s256_challenge(&verifier);
        let auth_url = format!(
            "https://www.dropbox.com/oauth2/authorize?client_id={}&response_type=code&token_access_type=offline&code_challenge={}&code_challenge_method=S256",
            url_encode(clean_key),
            url_encode(&challenge),
        );
        self.config.app_key = clean_key.to_string();
        self.pending_pkce = Some((clean_key.to_string(), verifier.clone()));
        Ok(PkceStartResult { auth_url, verifier })
    }

    pub fn prepare_pkce_exchange(
        &self,
        code: &str,
        explicit_verifier: Option<&str>,
    ) -> Result<PkceExchange, String> {
        let code = code.trim();
        if code.is_empty() {
            return Err("请输入从 Dropbox 页面复制的授权码".into());
        }
        let credentials = self
            .pending_pkce
            .as_ref()
            .filter(|(_, verifier)| {
                explicit_verifier
                    .map(|provided| provided.trim() == verifier)
                    .unwrap_or(true)
            })
            .ok_or_else(|| "请先点击「打开浏览器获取授权码」以生成新的授权链接".to_string())?;

        Ok(PkceExchange {
            credentials: credentials.clone(),
            code: code.to_string(),
        })
    }

    pub fn complete_pkce_exchange(
        &mut self,
        data_dir: &Path,
        exchange: PkceExchange,
        tokens: DropboxTokens,
    ) -> Result<SyncConfigPublic, String> {
        if self.pending_pkce.as_ref() != Some(&exchange.credentials) {
            return Err("Dropbox 授权设置已更改，请重新获取授权码".into());
        }

        let mut next = self.config.clone();
        next.app_key = exchange.credentials.0;
        next.access_token = tokens.access_token;
        next.refresh_token = tokens.refresh_token;
        next.token_expires_at = store::now_millis()
            .saturating_add(tokens.expires_in.saturating_mul(1000));
        next.enabled = true;
        next.mode = "dropbox_api".into();

        let json = serde_json::to_vec_pretty(&next).map_err(|error| error.to_string())?;
        fs::write(config_file_path(data_dir), json)
            .map_err(|error| format!("无法保存 Dropbox 授权凭证: {error}"))?;
        self.config = next;
        self.pending_pkce = None;
        Ok(SyncConfigPublic::from(&self.config))
    }

    pub fn record_sync_result(
        &mut self,
        data_dir: &Path,
        working: &SyncConfig,
        result: &Result<SyncResult, String>,
    ) {
        if working.mode == "dropbox_api" {
            self.config.access_token.clone_from(&working.access_token);
            self.config.token_expires_at = working.token_expires_at;
        }
        match result {
            Ok(completed) => {
                self.config.last_sync_at = Some(completed.synced_at);
                self.config.last_sync_status = Some(completed.message.clone());
            }
            Err(error) => self.config.last_sync_status = Some(format!("同步失败：{error}")),
        }
        self.save(data_dir);
    }
}

impl SyncConfig {
    pub fn matches_sync_target(&self, original: &Self) -> bool {
        self.enabled == original.enabled
            && self.mode == original.mode
            && if self.mode == "dropbox_folder" {
                self.local_folder == original.local_folder
            } else {
                self.remote_path == original.remote_path
                    && self.app_key == original.app_key
                    && self.access_token == original.access_token
                    && self.refresh_token == original.refresh_token
                    && self.token_expires_at == original.token_expires_at
            }
    }

    fn ensure_valid_token(&mut self) -> Result<String, String> {
        let now = store::now_millis();
        let needs_refresh = !self.refresh_token.is_empty()
            && !self.app_key.is_empty()
            && (self.access_token.is_empty()
                || (self.token_expires_at > 0 && now >= self.token_expires_at - 60_000));

        if needs_refresh {
            let body = format!(
                "grant_type=refresh_token&refresh_token={}&client_id={}",
                url_encode(&self.refresh_token),
                url_encode(&self.app_key),
            );
            let output = dropbox_curl(DROPBOX_TOKEN_URL, "20")?
                .args([
                    "-X",
                    "POST",
                    "-H",
                    "Content-Type: application/x-www-form-urlencoded",
                    "--data-raw",
                    &body,
                ])
                .output()
                .map_err(|e| format!("刷新令牌失败: {e}"))?;
            check_sync_curl(&output, "刷新令牌")?;
            let json: serde_json::Value = serde_json::from_slice(&output.stdout)
                .map_err(|_| "Dropbox 令牌刷新响应解析失败".to_string())?;
            if let Some(err) = json.get("error_description").and_then(|v| v.as_str()) {
                return Err(format!("Dropbox 刷新令牌失败: {err}"));
            }
            let token = json.get("access_token")
                .and_then(|value| value.as_str())
                .filter(|token| !token.is_empty())
                .ok_or_else(|| "Dropbox 未返回新令牌，请重新授权".to_string())?;
            let expires_in = json.get("expires_in").and_then(|value| value.as_i64()).unwrap_or(14_000);
            self.access_token = token.to_string();
            self.token_expires_at = store::now_millis()
                .saturating_add(expires_in.max(0).saturating_mul(1000));
        }

        if self.access_token.trim().is_empty() {
            return Err("尚未完成 Dropbox 授权或未填写访问令牌".into());
        }
        Ok(self.access_token.clone())
    }

    pub fn sync_now(
        &mut self,
        data_dir: &Path,
        conn: &mut Connection,
        check_current: impl Fn() -> Result<(), String>,
    ) -> Result<SyncResult, String> {
        check_current()?;
        if self.mode == "dropbox_folder" {
            self.sync_via_local_folder(conn, &check_current)
        } else {
            self.sync_via_dropbox_api(data_dir, conn, &check_current)
        }
    }

    fn sync_via_local_folder(
        &self,
        conn: &mut Connection,
        check_current: &impl Fn() -> Result<(), String>,
    ) -> Result<SyncResult, String> {
        let folder = expand_tilde(&self.local_folder);
        fs::create_dir_all(&folder)
            .map_err(|e| format!("无法访问本地同步目录 {}: {e}", folder.display()))?;
        let file_path = folder.join("luminadesk-sync.json");

        let remote_bundle: Option<SyncBundle> = if file_path.exists() {
            let text = read_bounded_string(&file_path, MAX_SYNC_BUNDLE_BYTES, "同步文件")?;
            Some(
                serde_json::from_str::<SyncBundle>(&text)
                    .map_err(|e| format!("同步文件 JSON 格式损坏: {e}"))?,
            )
        } else {
            None
        };

        check_current()?;
        let (pulled_sessions, pulled_todos) = if let Some(bundle) = &remote_bundle {
            store::merge_sync_data(conn, &bundle.sessions, &bundle.todos)?
        } else {
            (0, 0)
        };

        let (merged_bundle, payload) = build_clean_export_bundle(&self.device_id, conn)?;
        check_current()?;
        let tmp_path = folder.join(".luminadesk-sync.json.tmp");
        fs::write(&tmp_path, &payload).map_err(|e| format!("写入同步文件失败: {e}"))?;
        fs::rename(&tmp_path, &file_path).map_err(|e| format!("原子更新同步文件失败: {e}"))?;

        let active_todos = merged_bundle.todos.iter().filter(|t| !t.deleted).count();
        let message = format!(
            "已同步至本地目录 · 合并 +{} 段学习 / +{} 项待办（已排除视频）",
            pulled_sessions, pulled_todos
        );
        Ok(SyncResult {
            ok: true,
            synced_at: merged_bundle.synced_at,
            pulled_sessions,
            pulled_todos,
            total_sessions: merged_bundle.sessions.len(),
            total_todos: active_todos,
            payload_bytes: payload.len(),
            message,
        })
    }

    fn sync_via_dropbox_api(
        &mut self,
        data_dir: &Path,
        conn: &mut Connection,
        check_current: &impl Fn() -> Result<(), String>,
    ) -> Result<SyncResult, String> {
        let token = self.ensure_valid_token()?;
        check_current()?;
        let remote_path = normalize_dropbox_path(&self.remote_path);

        // 1. Download remote bundle if it already exists
        let dl_arg = serde_json::json!({ "path": remote_path }).to_string();
        let tmp_dl = data_dir.join(".dropbox-download.tmp");
        let _ = fs::remove_file(&tmp_dl);

        let max_dl_str = MAX_SYNC_BUNDLE_BYTES.to_string();
        let dl_out = dropbox_curl(DROPBOX_DOWNLOAD_URL, "25")?
            .args([
                "--max-filesize",
                &max_dl_str,
                "-o",
                tmp_dl.to_str().unwrap_or("/tmp/lumina-dbx-dl.tmp"),
                "-w",
                "%{http_code}",
                "-X",
                "POST",
                "-H",
                &format!("Authorization: Bearer {token}"),
                "-H",
                &format!("Dropbox-API-Arg: {dl_arg}"),
            ])
            .output()
            .map_err(|e| format!("网络请求调用失败: {e}"))?;

        let status_code = String::from_utf8_lossy(&dl_out.stdout).trim().to_string();
        let body_bytes = if tmp_dl.exists() {
            let res = read_bounded_bytes(&tmp_dl, MAX_SYNC_BUNDLE_BYTES, "远端同步文件");
            let _ = fs::remove_file(&tmp_dl);
            res?
        } else {
            Vec::new()
        };
        check_sync_curl(&dl_out, "下载")?;

        let remote_bundle: Option<SyncBundle> = if status_code == "200" {
            Some(
                serde_json::from_slice::<SyncBundle>(&body_bytes)
                    .map_err(|e| format!("远端同步文件格式错误: {e}"))?,
            )
        } else if status_code == "409" {
            // 409 path/not_found on initial sync is expected
            let err_str = String::from_utf8_lossy(&body_bytes);
            if err_str.contains("not_found") {
                None
            } else {
                return Err(format!("Dropbox 下载冲突 (409): {err_str}"));
            }
        } else if status_code == "401" {
            return Err("Dropbox 令牌已失效 (401)，请重新授权".into());
        } else {
            return Err(format!(
                "Dropbox 下载失败 (HTTP {status_code}): {}",
                String::from_utf8_lossy(&body_bytes)
            ));
        };

        // 2. Merge remote into local SQLite
        check_current()?;
        let (pulled_sessions, pulled_todos) = if let Some(bundle) = &remote_bundle {
            store::merge_sync_data(conn, &bundle.sessions, &bundle.todos)?
        } else {
            (0, 0)
        };

        // 3. Build clean export bundle (video paths strictly stripped!) and upload
        let (merged_bundle, payload) = build_clean_export_bundle(&self.device_id, conn)?;
        check_current()?;
        let mut upload = dropbox_curl(DROPBOX_UPLOAD_URL, "25")?;
        let tmp_up = data_dir.join(".dropbox-upload.tmp");
        fs::write(&tmp_up, &payload).map_err(|e| e.to_string())?;

        let up_arg = serde_json::json!({
            "path": remote_path,
            "mode": "overwrite",
            "autorename": false,
            "mute": true
        })
        .to_string();

        let up_out = upload
            .args([
                "-w",
                "\n%{http_code}",
                "-X",
                "POST",
                "-H",
                &format!("Authorization: Bearer {token}"),
                "-H",
                &format!("Dropbox-API-Arg: {up_arg}"),
                "-H",
                "Content-Type: application/octet-stream",
                "--data-binary",
                &format!("@{}", tmp_up.display()),
            ])
            .output()
            .map_err(|e| format!("Dropbox 上传请求失败: {e}"));
        let _ = fs::remove_file(&tmp_up);
        let up_out = up_out?;
        check_sync_curl(&up_out, "上传")?;

        let up_text = String::from_utf8_lossy(&up_out.stdout);
        let mut lines: Vec<&str> = up_text.lines().collect();
        let up_code = lines.pop().unwrap_or_default().trim();
        if up_code != "200" {
            return Err(format!(
                "Dropbox 上传失败 (HTTP {up_code}): {}",
                lines.join(" ")
            ));
        }

        let active_todos = merged_bundle.todos.iter().filter(|t| !t.deleted).count();
        let download_summary = if pulled_sessions == 0 && pulled_todos == 0 {
            "本次没有需要从云端合并到本机的变更。".to_string()
        } else {
            format!("本次从云端合并到本机的变更涉及 {pulled_sessions} 段专注记录和 {pulled_todos} 项待办。")
        };
        let total_sessions = merged_bundle.sessions.len();
        let message = format!(
            "Dropbox 同步成功。{download_summary}已上传合并后的同步文件，其中有 {total_sessions} 段专注记录和 {active_todos} 项未删除待办。录像保存在本机。"
        );
        Ok(SyncResult {
            ok: true,
            synced_at: merged_bundle.synced_at,
            pulled_sessions,
            pulled_todos,
            total_sessions,
            total_todos: active_todos,
            payload_bytes: payload.len(),
            message,
        })
    }
}

fn dropbox_curl(url: &str, max_time: &str) -> Result<Command, String> {
    proxy_curl(url, max_time)
}

pub(crate) fn proxy_curl(url: &str, max_time: &str) -> Result<Command, String> {
    let mut curl = Command::new("curl");
    curl.args(["-q", "-sS", "--connect-timeout", "8", "--max-time", max_time, url]);

    // Desktop launchers do not usually inherit proxy variables from the user's shell.
    // Let curl handle explicit HTTPS proxies and NO_PROXY; otherwise use the desktop resolver.
    let explicit_proxy = ["https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]
        .iter()
        .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()));
    if !explicit_proxy {
        let routes = {
            let _guard = PROXY_RESOLVE_LOCK
                .lock()
                .map_err(|_| "代理状态锁异常".to_string())?;
            ProxyResolver::default()
                .lookup(url, None::<&Cancellable>)
                .map_err(|error| format!("无法读取 Dropbox 的系统代理设置: {error}"))?
        };
        for route in routes {
            let route = route.as_str();
            if route == "direct://" {
                break;
            }
            if let Some(address) = route.strip_prefix("socks://") {
                curl.env("https_proxy", format!("socks5h://{address}"));
                break;
            }
            if ["http://", "https://", "socks4://", "socks4a://", "socks5://", "socks5h://"]
                .iter()
                .any(|scheme| route.starts_with(scheme))
            {
                curl.env("https_proxy", route);
                break;
            }
        }
    }
    Ok(curl)
}

fn check_sync_curl(output: &std::process::Output, stage: &str) -> Result<(), String> {
    if output.status.success() {
        Ok(())
    } else if output.status.code() == Some(28) {
        Err(format!("Dropbox {stage}超时，请检查网络后重试"))
    } else if output.status.code() == Some(63) {
        Err(format!("Dropbox {stage}文件超过体积上限（32 MB）"))
    } else {
        let detail = String::from_utf8_lossy(&output.stderr);
        Err(format!("Dropbox {stage}失败: {}", detail.trim()))
    }
}

fn read_bounded_bytes(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let file = fs::File::open(path).map_err(|e| format!("读取{label}失败: {e}"))?;
    if let Ok(meta) = file.metadata() {
        if meta.len() > max_bytes as u64 {
            return Err(format!("{label}体积超过上限（最大 {} MB）", max_bytes / (1024 * 1024)));
        }
    }
    let mut buf = Vec::new();
    file.take((max_bytes as u64).saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取{label}失败: {e}"))?;
    if buf.len() > max_bytes {
        return Err(format!("{label}体积超过上限（最大 {} MB）", max_bytes / (1024 * 1024)));
    }
    Ok(buf)
}

fn read_bounded_string(path: &Path, max_bytes: usize, label: &str) -> Result<String, String> {
    let bytes = read_bounded_bytes(path, max_bytes, label)?;
    String::from_utf8(bytes).map_err(|e| format!("{label}不是有效的 UTF-8 文本: {e}"))
}

pub fn build_clean_export_bundle(
    device_id: &str,
    conn: &Connection,
) -> Result<(SyncBundle, Vec<u8>), String> {
    let mut sessions = store::list_sessions(conn)?;
    for session in &mut sessions {
        // Strictly exclude any video file paths or video payloads from sync
        session.timelapse_path = None;
    }
    let todos = store::list_todos(conn, true)?;
    let synced_at = store::now_millis();
    let bundle = SyncBundle {
        app: "LuminaDesk".into(),
        schema_version: 2,
        synced_at,
        device_id: device_id.to_string(),
        excludes_video_data: true,
        sessions,
        todos,
    };
    let payload = serde_json::to_vec_pretty(&bundle).map_err(|e| e.to_string())?;
    Ok((bundle, payload))
}

fn config_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("sync-config.json")
}

fn normalize_dropbox_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return default_remote_path();
    }
    let with_slash = if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{trimmed}")
    };
    if with_slash.ends_with(".json") {
        with_slash
    } else {
        format!("{}/luminadesk-sync.json", with_slash.trim_end_matches('/'))
    }
}

fn expand_tilde(path_str: &str) -> PathBuf {
    let trimmed = path_str.trim();
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home).join(rest);
        }
    } else if trimmed == "~" {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home);
        }
    }
    PathBuf::from(trimmed)
}

fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 8);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn generate_code_verifier() -> Result<String, String> {
    const CHARSET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut bytes = [0u8; 64];
    fs::File::open("/dev/urandom")
        .and_then(|mut source| source.read_exact(&mut bytes))
        .map_err(|error| format!("无法生成 Dropbox 授权所需的随机数据: {error}"))?;

    Ok(bytes
        .into_iter()
        .map(|byte| CHARSET[usize::from(byte & 63)] as char)
        .collect())
}

pub fn pkce_s256_challenge(verifier: &str) -> String {
    let digest = sha256(verifier.as_bytes());
    base64url_nopad(&digest)
}

fn base64url_nopad(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = Vec::with_capacity((input.len() * 4 + 2) / 3);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize]);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize]);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize]);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize]);
        }
    }
    String::from_utf8(out).unwrap_or_default()
}

// Compact pure-Rust FIPS 180-4 SHA-256 for RFC 7636 PKCE S256
fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64) * 8;
    let mut msg = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_dropbox_pkce_with_a_fresh_verifier() {
        let mut manager = SyncManager::load(Path::new("/dev/null"));
        let first = manager.start_pkce("example-key").unwrap();
        let second = manager.start_pkce("example-key").unwrap();

        assert_ne!(first.verifier, second.verifier);
        assert_eq!(second.verifier.len(), 64);
        assert!(second.verifier.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')));
        assert!(second.auth_url.starts_with("https://www.dropbox.com/oauth2/authorize?client_id=example-key&"));
        assert!(second.auth_url.contains(&format!(
            "&code_challenge={}&code_challenge_method=S256",
            pkce_s256_challenge(&second.verifier)
        )));
        assert_eq!(manager.pending_pkce, Some(("example-key".into(), second.verifier)));
    }

    #[test]
    fn rfc7636_pkce_s256_test_vector() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            pkce_s256_challenge(verifier),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn local_dropbox_folder_two_way_sync_excludes_videos() {
        let root = std::env::temp_dir().join(format!("lumina-sync-test-{}", store::now_millis()));
        let db_a_dir = root.join("device-a");
        let db_b_dir = root.join("device-b");
        let shared_dropbox = root.join("Dropbox").join("LuminaDesk");
        fs::create_dir_all(&db_a_dir).unwrap();
        fs::create_dir_all(&db_b_dir).unwrap();

        let mut conn_a = store::open_store(&db_a_dir.join("a.sqlite")).unwrap();
        let mut conn_b = store::open_store(&db_b_dir.join("b.sqlite")).unwrap();

        let local_mp4 = db_a_dir.join("video.mp4");
        fs::write(&local_mp4, b"fakevideo").unwrap();

        store::save_session(
            &conn_a,
            &Session {
                id: "sess-a".into(),
                date_key: "2026-12-09".into(),
                start: "10:00".into(),
                started_at: Some(1765245600000),
                minutes: 30,
                planned: 25,
                scene: "writing".into(),
                net_input: 680,
                delete_rate: 0.04,
                kpm: 120,
                cpm: 20,
                posture: 0,
                tag: "稳定输出型".into(),
                curve: vec![100.0, 120.0, 140.0],
                timelapse_path: Some(local_mp4.to_string_lossy().to_string()),
                timelapse_frames: 60,
                timelapse_interval: 30,
                orbit_distance: 0.0,
                updated_at: 5000,
            },
        )
        .unwrap();

        store::upsert_todo(
            &conn_b,
            &TodoItem {
                id: "todo-b".into(),
                title: "整理错题本".into(),
                note: "".into(),
                date_key: "2026-12-09".into(),
                start_min: Some(840),
                end_min: Some(900),
                scene: "paper".into(),
                done: false,
                completed_at: None,
                created_at: 4000,
                updated_at: 6000,
                deleted: false,
            },
        )
        .unwrap();

        let mut sync_a = SyncManager::load(&db_a_dir);
        sync_a.apply_patch(
            &db_a_dir,
            SyncConfigPatch {
                enabled: Some(true),
                mode: Some("dropbox_folder".into()),
                local_folder: Some(shared_dropbox.to_string_lossy().to_string()),
                app_key: None,
                access_token: None,
                clear_auth: None,
                remote_path: None,
                auto_sync_on_finish: Some(true),
            },
        );
        let res_a1 = sync_a.config.sync_now(&db_a_dir, &mut conn_a, || Ok(())).unwrap();
        assert!(res_a1.ok);

        // Ensure synced file on disk contains ZERO reference to video.mp4
        let raw_json = fs::read_to_string(shared_dropbox.join("luminadesk-sync.json")).unwrap();
        assert!(!raw_json.contains("video.mp4"));

        let mut sync_b = SyncManager::load(&db_b_dir);
        sync_b.apply_patch(
            &db_b_dir,
            SyncConfigPatch {
                enabled: Some(true),
                mode: Some("dropbox_folder".into()),
                local_folder: Some(shared_dropbox.to_string_lossy().to_string()),
                app_key: None,
                access_token: None,
                clear_auth: None,
                remote_path: None,
                auto_sync_on_finish: Some(true),
            },
        );
        let res_b = sync_b.config.sync_now(&db_b_dir, &mut conn_b, || Ok(())).unwrap();
        assert_eq!(res_b.pulled_sessions, 1);

        // Device A syncs again and pulls Device B's todo while keeping its local timelapse_path
        let res_a2 = sync_a.config.sync_now(&db_a_dir, &mut conn_a, || Ok(())).unwrap();
        assert_eq!(res_a2.pulled_todos, 1);
        let a_sessions = store::list_sessions(&conn_a).unwrap();
        assert_eq!(
            a_sessions[0].timelapse_path.as_deref(),
            local_mp4.to_str(),
            "Device A keeps local video while Device B receives study data only"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn read_bounded_bytes_rejects_oversized_files() {
        let path = std::env::temp_dir().join(format!("lumina-bounded-test-{}.json", store::now_millis()));
        fs::write(&path, vec![b'a'; 128]).unwrap();
        assert_eq!(read_bounded_bytes(&path, 128, "测试文件").unwrap().len(), 128);
        let err = read_bounded_bytes(&path, 64, "测试文件").unwrap_err();
        assert!(err.contains("超过上限"));
        let _ = fs::remove_file(&path);
    }
}
