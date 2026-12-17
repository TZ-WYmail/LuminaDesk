use crate::dropbox::{self, CurlDropbox, DropboxFiles, UploadOutcome};
use crate::environment::EnvironmentKind;
use crate::folder_sync::{self, Mode as FolderMode};
use crate::store::{self, Session, TodoItem};
use gdk_pixbuf::gio::{prelude::ProxyResolverExt, Cancellable, ProxyResolver};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

const DROPBOX_TOKEN_URL: &str = "https://api.dropboxapi.com/oauth2/token";
pub(crate) const MAX_SYNC_BUNDLE_BYTES: usize = 32 * 1024 * 1024;
static PROXY_RESOLVE_LOCK: Mutex<()> = Mutex::new(());

pub fn warm_proxy_resolver() {
    let _guard = PROXY_RESOLVE_LOCK.lock();
    let _ = ProxyResolver::default();
}

fn default_mode() -> String {
    "dropbox_api".into()
}

fn default_local_folder(environment: EnvironmentKind) -> String {
    format!("~/Dropbox/{}", environment.dropbox_folder_name())
}

const ISOLATED_ENVIRONMENTS: [EnvironmentKind; 2] =
    [EnvironmentKind::Development, EnvironmentKind::Staging];

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfig {
    // The desktop App ID is authoritative, never a disk or IPC field.
    #[serde(skip)]
    environment: EnvironmentKind,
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
    #[serde(default)]
    pub remote_path: String,
    #[serde(default)]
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

impl SyncConfig {
    fn defaults(environment: EnvironmentKind) -> Self {
        Self {
            environment,
            enabled: false,
            mode: default_mode(),
            app_key: String::new(),
            access_token: String::new(),
            refresh_token: String::new(),
            token_expires_at: 0,
            remote_path: environment.dropbox_file().into(),
            local_folder: default_local_folder(environment),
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
    pub environment: &'static str,
    pub default_remote_path: &'static str,
    pub default_local_folder: String,
    pub target_issue: Option<String>,
    pub folder_v2_seed_present: Option<bool>,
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
        let (target_issue, folder_v2_seed_present) = if cfg.mode == "dropbox_folder" {
            match validate_folder(&cfg.local_folder, cfg.environment) {
                Ok(root) => (None, Some(folder_sync::seed_present(&root))),
                Err(error) => (Some(error), None),
            }
        } else {
            (cfg.validate_target().err(), None)
        };
        Self {
            environment: cfg.environment.name(),
            default_remote_path: cfg.environment.dropbox_file(),
            default_local_folder: default_local_folder(cfg.environment),
            enabled: cfg.enabled && target_issue.is_none(),
            target_issue,
            folder_v2_seed_present,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    environment: Option<String>,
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
    pub fn load(data_dir: &Path, environment: EnvironmentKind) -> Self {
        let path = config_file_path(data_dir);
        let mut config = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<SyncConfig>(&s).ok())
            .unwrap_or_else(|| SyncConfig::defaults(environment));
        config.environment = environment;
        let missing_saved_target = if config.mode == "dropbox_folder" {
            config.local_folder.trim().is_empty()
        } else {
            config.remote_path.trim().is_empty()
        };
        if config.device_id.trim().is_empty() {
            config.device_id = SyncConfig::defaults(environment).device_id;
        }
        if let Ok(path) = validate_remote(&config.remote_path, environment) {
            config.remote_path = path;
        }
        if config.local_folder.trim().is_empty() {
            config.local_folder = default_local_folder(environment);
        }
        // Preserve the old configured destination for inspection, but never
        // use it or silently switch an already enabled job to a new location.
        if config.validate_target().is_err() || (missing_saved_target && environment != EnvironmentKind::Production) {
            config.enabled = false;
        }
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

    pub fn apply_patch(
        &mut self,
        data_dir: &Path,
        patch: SyncConfigPatch,
    ) -> Result<SyncConfigPublic, String> {
        let mut next = self.config.clone();
        let mut reset_pkce = false;
        if let Some(enabled) = patch.enabled {
            next.enabled = enabled;
        }
        if let Some(mode) = patch.mode {
            if mode != "dropbox_api" && mode != "dropbox_folder" {
                return Err("不支持的 Dropbox 同步方式".into());
            }
            reset_pkce |= mode != next.mode;
            next.mode = mode;
        }
        if let Some(app_key) = patch.app_key {
            let app_key = app_key.trim();
            reset_pkce |= app_key != next.app_key;
            next.app_key = app_key.into();
        }
        if let Some(token) = patch.access_token {
            let trimmed = token.trim();
            if !trimmed.is_empty() {
                next.access_token = trimmed.to_string();
                next.token_expires_at = 0;
                reset_pkce = true;
            }
        }
        if patch.clear_auth.unwrap_or(false) {
            reset_pkce = true;
            next.access_token.clear();
            next.refresh_token.clear();
            next.token_expires_at = 0;
        }
        if let Some(remote_path) = patch.remote_path {
            next.remote_path = validate_remote(&remote_path, next.environment)?;
        }
        if let Some(local_folder) = patch.local_folder {
            let trimmed = local_folder.trim();
            let cleaned = if trimmed.is_empty() {
                default_local_folder(next.environment)
            } else {
                trimmed.to_string()
            };
            validate_folder(&cleaned, next.environment)?;
            next.local_folder = cleaned;
        }
        if let Some(auto) = patch.auto_sync_on_finish {
            next.auto_sync_on_finish = auto;
        }
        if next.enabled {
            next.validate_target()?;
        }
        let json = serde_json::to_vec_pretty(&next).map_err(|error| error.to_string())?;
        fs::write(config_file_path(data_dir), json)
            .map_err(|error| format!("无法保存 Dropbox 同步设置: {error}"))?;
        self.config = next;
        if reset_pkce {
            self.pending_pkce = None;
        }
        Ok(SyncConfigPublic::from(&self.config))
    }

    pub fn start_pkce(&mut self, app_key: &str) -> Result<PkceStartResult, String> {
        validate_remote(&self.config.remote_path, self.config.environment)?;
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
        validate_remote(&self.config.remote_path, self.config.environment)?;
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
        next.validate_target()?;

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
        self.environment == original.environment
            && self.enabled == original.enabled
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

    fn validate_target(&self) -> Result<(), String> {
        if self.mode == "dropbox_folder" {
            validate_folder(&self.local_folder, self.environment).map(drop)
        } else {
            validate_remote(&self.remote_path, self.environment).map(drop)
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
        self.validate_target()?;
        check_current()?;
        if self.mode == "dropbox_folder" {
            self.sync_via_local_folder(conn, FolderMode::Sync, &check_current)
        } else {
            self.sync_via_dropbox_api(data_dir, conn, &check_current)
        }
    }

    pub(crate) fn migrate_local_folder(
        &self,
        conn: &mut Connection,
        expected_folder: &str,
        check_current: impl Fn() -> Result<(), String>,
    ) -> Result<SyncResult, String> {
        if self.mode != "dropbox_folder" || self.local_folder != expected_folder {
            return Err("同步目录已更改，请重新确认迁移目标".into());
        }
        self.sync_via_local_folder(conn, FolderMode::Migrate, &check_current)
    }

    fn sync_via_local_folder(
        &self,
        conn: &mut Connection,
        mode: FolderMode,
        check_current: &impl Fn() -> Result<(), String>,
    ) -> Result<SyncResult, String> {
        let folder = validate_folder(&self.local_folder, self.environment)?;
        folder_sync::sync(&folder, conn, self.environment, mode, check_current)
    }

    fn sync_via_dropbox_api(
        &mut self,
        data_dir: &Path,
        conn: &mut Connection,
        check_current: &impl Fn() -> Result<(), String>,
    ) -> Result<SyncResult, String> {
        let remote_path = validate_remote(&self.remote_path, self.environment)?;
        check_current()?;
        let token = self.ensure_valid_token()?;
        let mut endpoint = CurlDropbox::new(&token, &remote_path, data_dir);
        sync_dropbox_revisions(conn, &self.device_id, self.environment, &mut endpoint, check_current)
    }
}

const MAX_DROPBOX_UPLOAD_ATTEMPTS: usize = 3;

fn sync_dropbox_revisions(
    conn: &mut Connection,
    device_id: &str,
    environment: EnvironmentKind,
    endpoint: &mut impl DropboxFiles,
    check_current: &impl Fn() -> Result<(), String>,
) -> Result<SyncResult, String> {
    let mut pulled_sessions = 0;
    let mut pulled_todos = 0;
    let mut saw_remote_file = false;
    for attempt in 1..=MAX_DROPBOX_UPLOAD_ATTEMPTS {
        check_current()?;
        let reply = endpoint.download()?;
        let revision = dropbox::downloaded_revision(&reply)?;
        check_current()?;
        if revision.is_some() {
            saw_remote_file = true;
            let bundle = parse_bundle(&reply.body, environment)?;
            let (sessions, todos) = store::merge_sync_data(conn, &bundle.sessions, &bundle.todos)?;
            pulled_sessions += sessions;
            pulled_todos += todos;
        } else if saw_remote_file {
            return Err("Dropbox 同步文件在同步过程中被删除，未重新创建；请核对目标后重试".into());
        }

        // Rebuild from a fresh, consistent local snapshot on every attempt.
        // A user may have saved a newer local change while the request ran.
        let snapshot = conn.transaction().map_err(|error| error.to_string())?;
        let (merged_bundle, payload) = build_clean_export_bundle(device_id, &snapshot, environment)?;
        snapshot.commit().map_err(|error| error.to_string())?;
        if payload.len() > MAX_SYNC_BUNDLE_BYTES {
            return Err("Dropbox 本地同步包超过 32 MB，未上传任何内容".into());
        }

        check_current()?;
        match dropbox::classify_upload(&endpoint.upload(revision.as_deref(), &payload)?)? {
            UploadOutcome::Committed => {
                let active_todos = merged_bundle.todos.iter().filter(|todo| !todo.deleted).count();
                let total_sessions = merged_bundle.sessions.len();
                let retry_note = if attempt > 1 { " 已处理其他设备的并发更新。" } else { "" };
                let message = format!(
                    "Dropbox 同步成功。合并 {pulled_sessions} 条专注变更、{pulled_todos} 条待办变更；云端现在有 {total_sessions} 段记录、{active_todos} 项待办。录像仅保存在本机。{retry_note}"
                );
                return Ok(SyncResult {
                    ok: true,
                    synced_at: merged_bundle.synced_at,
                    pulled_sessions,
                    pulled_todos,
                    total_sessions,
                    total_todos: active_todos,
                    payload_bytes: payload.len(),
                    message,
                });
            }
            UploadOutcome::RevisionConflict if attempt == MAX_DROPBOX_UPLOAD_ATTEMPTS => {
                return Err("Dropbox 同步文件仍在被其他设备更新，已停止重试；本地记录仍保留，可稍后再同步".into());
            }
            UploadOutcome::RevisionConflict => endpoint.wait_before_retry(attempt),
        }
    }
    unreachable!("an upload must commit or hit its retry limit")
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

pub(crate) fn check_sync_curl(output: &std::process::Output, stage: &str) -> Result<(), String> {
    if output.status.success() {
        Ok(())
    } else if output.status.code() == Some(28) {
        Err(format!("Dropbox {stage}超时，请检查网络后重试"))
    } else if output.status.code() == Some(63) {
        Err(format!("Dropbox {stage}文件响应超过允许的体积上限"))
    } else {
        let detail = String::from_utf8_lossy(&output.stderr);
        Err(format!("Dropbox {stage}失败: {}", detail.trim()))
    }
}

pub(crate) fn read_bounded_bytes(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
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

pub fn build_clean_export_bundle(
    device_id: &str,
    conn: &Connection,
    environment: EnvironmentKind,
) -> Result<(SyncBundle, Vec<u8>), String> {
    let mut sessions = store::list_sessions(conn)?;
    for session in &mut sessions {
        // Strictly exclude any video file paths or video payloads from sync
        session.timelapse_path = None;
    }
    let todos = store::list_todos(conn, true)?;
    let synced_at = store::now_millis();
    let bundle = SyncBundle {
        // Official bundles retain the legacy format so older versions can
        // still sync with this version.
        environment: (environment != EnvironmentKind::Production).then(|| environment.name().into()),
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

pub(crate) fn parse_bundle(bytes: &[u8], environment: EnvironmentKind) -> Result<SyncBundle, String> {
    let bundle: SyncBundle = serde_json::from_slice(bytes)
        .map_err(|error| format!("同步文件格式错误: {error}"))?;
    let bundle_environment = bundle.environment.as_deref().unwrap_or("production");
    if bundle_environment != environment.name() {
        return Err(format!("同步文件属于 {bundle_environment} 环境，已停止合并和写入"));
    }
    Ok(bundle)
}

fn validate_remote(raw: &str, environment: EnvironmentKind) -> Result<String, String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(environment.dropbox_file().into());
    }
    let components: Vec<_> = raw.split('/').filter(|part| !part.is_empty()).collect();
    if raw.contains(['\\', '\r', '\n', '\0']) || components.iter().any(|part| matches!(*part, "." | "..")) {
        return Err("Dropbox 远端路径不允许重定向或上级目录".into());
    }
    let path = if components.is_empty() {
        "/luminadesk-sync.json".into()
    } else {
        let path = format!("/{}", components.join("/"));
        if path.to_ascii_lowercase().ends_with(".json") {
            path
        } else {
            format!("{path}/luminadesk-sync.json")
        }
    };
    if environment != EnvironmentKind::Production {
        if path.eq_ignore_ascii_case(environment.dropbox_file()) {
            return Ok(environment.dropbox_file().into());
        }
        return Err(format!("{} 仅允许使用独立的 Dropbox 路径 {}", environment.name(), environment.dropbox_file()));
    }
    if ISOLATED_ENVIRONMENTS.iter().any(|env| path.eq_ignore_ascii_case(env.dropbox_file())) {
        return Err("正式版不能使用开发或验收专用的 Dropbox 路径".into());
    }
    Ok(path)
}

fn canonical_folder(path: &Path) -> Result<PathBuf, String> {
    match fs::canonicalize(path) {
        Ok(canonical) => Ok(canonical),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            // A broken symlink is an alias, not a directory to create.
            if fs::symlink_metadata(path).is_ok() {
                return Err("本地 Dropbox 目录指向不存在的位置".into());
            }
            let parent = path.parent().ok_or("无法确定本地 Dropbox 目录")?;
            let name = path.file_name().ok_or("Dropbox 目录无效")?;
            Ok(canonical_folder(parent)?.join(name))
        }
        Err(error) => Err(format!("无法解析本地 Dropbox 目录: {error}")),
    }
}

fn validate_folder(raw: &str, environment: EnvironmentKind) -> Result<PathBuf, String> {
    let mut path = expand_tilde(raw);
    if !path.is_absolute() {
        if environment != EnvironmentKind::Production {
            return Err("开发和验收版需要绝对路径或 ~/ 开头的专用 Dropbox 目录".into());
        }
        path = std::env::current_dir().map_err(|e| e.to_string())?.join(path);
    }
    if path.components().any(|part| part == Component::ParentDir) {
        if environment != EnvironmentKind::Production {
            return Err("开发和验收版的 Dropbox 目录不能包含上级目录 (..)".into());
        }
        // Preserve existing production aliases when they already resolve.
        path = fs::canonicalize(&path).map_err(|e| format!("无法解析本地 Dropbox 目录: {e}"))?;
    }
    let canonical = canonical_folder(&path)?;
    let is_named = |candidate: &Path, env: EnvironmentKind| {
        candidate.file_name().and_then(|part| part.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case(env.dropbox_folder_name()))
    };
    if environment != EnvironmentKind::Production {
        if !is_named(&path, environment) || !is_named(&canonical, environment) {
            return Err(format!("{} 仅允许使用名为 {} 的独立 Dropbox 目录", environment.name(), environment.dropbox_folder_name()));
        }
    } else if ISOLATED_ENVIRONMENTS.iter().any(|env| {
        [path.as_path(), canonical.as_path()].into_iter().any(|candidate| {
            candidate.ancestors().any(|ancestor| is_named(ancestor, *env))
        })
    }) {
        return Err("正式版不能使用开发或验收专用的 Dropbox 目录".into());
    }
    Ok(canonical)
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

    struct TempRoot(PathBuf);

    impl TempRoot {
        fn new() -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
            let path = std::env::temp_dir().join(format!("lumina-sync-isolation-{}-{nonce}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn patch(json: serde_json::Value) -> SyncConfigPatch {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn environment_defaults_and_remote_aliases_are_isolated() {
        use EnvironmentKind::*;
        let root = TempRoot::new();
        for (env, remote, folder) in [
            (Production, "/luminadesk-sync.json", "~/Dropbox/LuminaDesk"),
            (Development, "/luminadesk-sync-dev.json", "~/Dropbox/LuminaDesk-Dev"),
            (Staging, "/luminadesk-sync-staging.json", "~/Dropbox/LuminaDesk-Staging"),
        ] {
            let manager = SyncManager::load(&root.0, env);
            assert_eq!(manager.config.remote_path, remote);
            assert_eq!(manager.config.local_folder, folder);
            assert!(!manager.config.enabled);
        }
        assert_eq!(validate_remote(" /WORK/data ", Production).unwrap(), "/WORK/data/luminadesk-sync.json");
        assert_eq!(
            validate_remote(" //LUMINADESK-SYNC-Staging.JSON/ ", Staging).unwrap(),
            Staging.dropbox_file()
        );
        for target in [
            "/luminadesk-sync.json", "/LUMINADESK-SYNC.JSON", "/luminadesk-sync-dev.json",
            "/staging/../luminadesk-sync-staging.json", "ns:123/luminadesk-sync-staging.json",
            "luminadesk-sync-staging.json%2f..", r"\luminadesk-sync-staging.json",
        ] {
            assert!(validate_remote(target, Staging).is_err(), "{target}");
        }
        assert!(validate_remote("//LUMINADESK-SYNC-DEV.JSON", Production).is_err());
    }

    #[test]
    fn legacy_test_target_is_paused_and_must_be_explicitly_replaced() {
        use EnvironmentKind::*;
        let root = TempRoot::new();
        let path = config_file_path(&root.0);
        let old = r#"{"enabled":true,"remotePath":"/luminadesk-sync.json","environment":"production"}"#;
        fs::write(&path, old).unwrap();
        let prod = SyncManager::load(&root.0, Production);
        assert!(prod.config.enabled);
        assert_eq!(prod.config.remote_path, Production.dropbox_file());

        let mut staging = SyncManager::load(&root.0, Staging);
        let public = SyncConfigPublic::from(&staging.config);
        assert!(!public.enabled);
        assert_eq!(public.environment, "staging");
        assert_eq!(public.remote_path, Production.dropbox_file());
        assert!(public.target_issue.is_some());
        assert!(staging.apply_patch(&root.0, patch(serde_json::json!({"enabled":true}))).is_err());
        assert!(staging.start_pkce("synthetic-test-key").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), old);

        let mut conn = store::open_store(&root.0.join("staging.sqlite")).unwrap();
        let result = staging.config.sync_now(&root.0, &mut conn, || panic!("unsafe API target reached the sync worker"));
        assert!(result.is_err());
        let reset = staging.apply_patch(&root.0, patch(serde_json::json!({
            "enabled":false, "remotePath":Staging.dropbox_file()
        }))).unwrap();
        assert!(!reset.enabled);
        assert!(reset.target_issue.is_none());
        assert_eq!(reset.remote_path, Staging.dropbox_file());
    }

    #[test]
    fn local_folder_sync_rejects_production_alias_and_legacy_bundle_without_merging() {
        use EnvironmentKind::*;
        let root = TempRoot::new();
        let prod = root.0.join("LuminaDesk");
        let staging = root.0.join("LuminaDesk-Staging");
        fs::create_dir(&prod).unwrap();
        std::os::unix::fs::symlink(&prod, &staging).unwrap();
        assert!(validate_folder(staging.to_str().unwrap(), Staging).is_err());
        fs::remove_file(&staging).unwrap();
        assert!(validate_folder(root.0.join("x/../LuminaDesk-Staging").to_str().unwrap(), Staging).is_err());
        assert!(validate_folder(staging.to_str().unwrap(), Production).is_err());

        let mut db = store::open_store(&root.0.join("qa.sqlite")).unwrap();
        let mut config = SyncConfig::defaults(Staging);
        config.mode = "dropbox_folder".into();
        config.local_folder = staging.to_string_lossy().into();
        let production_config_json = serde_json::to_vec(&config).unwrap();
        assert!(!String::from_utf8_lossy(&production_config_json).contains(r#""environment""#));
        let result = config.migrate_local_folder(&mut db, &config.local_folder, || Ok(())).unwrap();
        assert!(result.ok);
        let file = staging.join("luminadesk-sync.json");
        assert!(!file.exists());
        assert!(!prod.join("luminadesk-sync.json").exists());

        let (_, legacy_production) = build_clean_export_bundle("prod-fixture", &db, Production).unwrap();
        assert!(!String::from_utf8_lossy(&legacy_production).contains(r#""environment""#));
        fs::write(&file, &legacy_production).unwrap();
        let next = config.sync_now(&root.0, &mut db, || Ok(())).unwrap();
        assert!(next.message.contains("未导入"));
        assert_eq!(fs::read(&file).unwrap(), legacy_production);
    }


    const FILE_CONFLICT: &[u8] = br#"{"error":{".tag":"path","reason":{".tag":"conflict","conflict":{".tag":"file"}},"upload_session_id":"fixture"}}"#;
    const NOT_FOUND: &[u8] = br#"{"error":{".tag":"path","path":{".tag":"not_found"}}}"#;

    fn reply(status: u16, body: &[u8]) -> dropbox::Reply {
        dropbox::Reply { status, headers: String::new(), body: body.to_vec() }
    }

    fn versioned(rev: &str, body: &[u8]) -> dropbox::Reply {
        dropbox::Reply {
            status: 200,
            headers: format!("HTTP/2 200\r\ndropbox-api-result: {{\"rev\":\"{rev}\"}}\r\n\r\n"),
            body: body.to_vec(),
        }
    }

    fn todo(id: &str, title: &str, updated_at: i64, deleted: bool) -> TodoItem {
        TodoItem {
            id: id.into(), title: title.into(), note: String::new(), date_key: "2025-12-09".into(),
            start_min: None, end_min: None, scene: "writing".into(), done: false, completed_at: None,
            created_at: 1, updated_at, deleted,
        }
    }

    fn session(id: &str) -> Session {
        Session {
            id: id.into(), date_key: "2025-12-09".into(), start: "09:00".into(),
            started_at: Some(1_765_242_000_000), minutes: 20, planned: 25, scene: "writing".into(),
            net_input: 40, delete_rate: 0.0, kpm: 20, cpm: 1, posture: 0, tag: "fixture".into(),
            curve: vec![], timelapse_path: None, timelapse_frames: 0, timelapse_interval: 30,
            orbit_distance: 0.0, updated_at: 50,
        }
    }

    #[derive(Default)]
    struct SharedRemote {
        latest: Option<(String, Vec<u8>)>,
        next_version: u64,
    }

    struct CompetingClient {
        remote: std::rc::Rc<std::cell::RefCell<SharedRemote>>,
        reads: Vec<Option<String>>,
        writes: Vec<Option<String>>,
        on_first_upload: Option<Box<dyn FnOnce()>>,
    }

    impl CompetingClient {
        fn new(remote: &std::rc::Rc<std::cell::RefCell<SharedRemote>>) -> Self {
            Self { remote: remote.clone(), reads: vec![], writes: vec![], on_first_upload: None }
        }
    }

    impl DropboxFiles for CompetingClient {
        fn download(&mut self) -> Result<dropbox::Reply, String> {
            let current = self.remote.borrow();
            self.reads.push(current.latest.as_ref().map(|(revision, _)| revision.clone()));
            Ok(match &current.latest {
                Some((revision, body)) => versioned(revision, body),
                None => reply(409, NOT_FOUND),
            })
        }

        fn upload(&mut self, revision: Option<&str>, body: &[u8]) -> Result<dropbox::Reply, String> {
            self.writes.push(revision.map(str::to_string));
            if let Some(interleave) = self.on_first_upload.take() {
                interleave();
            }
            let mut current = self.remote.borrow_mut();
            if current.latest.as_ref().map(|(current_rev, _)| current_rev.as_str()) != revision {
                return Ok(reply(409, FILE_CONFLICT));
            }
            current.next_version += 1;
            let new_rev = format!("{:09x}", current.next_version);
            current.latest = Some((new_rev.clone(), body.into()));
            Ok(reply(200, serde_json::json!({ "rev":new_rev }).to_string().as_bytes()))
        }
    }

    #[test]
    fn competing_updates_and_first_creates_merge_without_losing_records_or_resurrecting_deleted_todo() {
        use std::{cell::RefCell, rc::Rc};
        for file_exists in [false, true] {
            let dir = TempRoot::new();
            let a_path = dir.0.join("device-a.sqlite");
            let mut a = store::open_store(&a_path).unwrap();
            let mut b = store::open_store(&dir.0.join("device-b.sqlite")).unwrap();
            store::save_session(&a, &session("session-a")).unwrap();
            store::save_session(&b, &session("session-b")).unwrap();
            store::upsert_todo(&a, &todo("remove-me", "原待办", 100, false)).unwrap();
            store::upsert_todo(&b, &todo("remove-me", "删除的待办", 100, true)).unwrap();
            store::upsert_todo(&a, &todo("edit", "A 初始修改", 200, false)).unwrap();
            store::upsert_todo(&b, &todo("edit", "B 较旧修改", 150, false)).unwrap();

            let remote = Rc::new(RefCell::new(SharedRemote::default()));
            if file_exists {
                let seed = store::open_store(&dir.0.join("source.sqlite")).unwrap();
                store::save_session(&seed, &session("baseline")).unwrap();
                let (_, body) = build_clean_export_bundle("initial", &seed, EnvironmentKind::Production).unwrap();
                remote.borrow_mut().next_version = 1;
                remote.borrow_mut().latest = Some(("000000001".into(), body));
            }
            let first_revision = remote.borrow().latest.as_ref().map(|(rev, _)| rev.clone());
            let mut device_a = CompetingClient::new(&remote);
            let mut device_b = CompetingClient::new(&remote);
            let b_expected = first_revision.clone();
            device_a.on_first_upload = Some(Box::new(move || {
                // A has fetched and built its payload. Let B win the race
                // using the same initial revision, then make a newer local edit on A.
                sync_dropbox_revisions(&mut b, "b", EnvironmentKind::Production, &mut device_b, &|| Ok(())).unwrap();
                assert_eq!(device_b.reads, vec![b_expected.clone()]);
                assert_eq!(device_b.writes, vec![b_expected]);
                let local = Connection::open(a_path).unwrap();
                store::upsert_todo(&local, &todo("edit", "A 并发的新修改", 900, false)).unwrap();
            }));
            let result = sync_dropbox_revisions(&mut a, "a", EnvironmentKind::Production, &mut device_a, &|| Ok(())).unwrap();
            assert!(result.ok);
            let next_revision = format!("{:09x}", if file_exists { 2 } else { 1 });
            assert_eq!(device_a.reads, vec![first_revision.clone(), Some(next_revision.clone())]);
            assert_eq!(device_a.writes, vec![first_revision, Some(next_revision)]);
            let current = remote.borrow();
            let final_bundle = parse_bundle(&current.latest.as_ref().unwrap().1, EnvironmentKind::Production).unwrap();
            assert_eq!(final_bundle.sessions.len(), if file_exists { 3 } else { 2 });
            assert!(final_bundle.sessions.iter().any(|item| item.id == "session-a"));
            assert!(final_bundle.sessions.iter().any(|item| item.id == "session-b"));
            assert!(final_bundle.todos.iter().find(|item| item.id == "remove-me").unwrap().deleted);
            assert_eq!(final_bundle.todos.iter().find(|item| item.id == "edit").unwrap().title, "A 并发的新修改");
            assert_eq!(store::list_todos(&a, false).unwrap()[0].updated_at, 900);
        }
    }

    #[derive(Default)]
    struct ScriptedClient {
        downloads: std::collections::VecDeque<dropbox::Reply>,
        uploads: std::collections::VecDeque<Result<dropbox::Reply, String>>,
        written: Vec<Option<String>>,
    }

    impl DropboxFiles for ScriptedClient {
        fn download(&mut self) -> Result<dropbox::Reply, String> {
            Ok(self.downloads.pop_front().expect("unexpected Dropbox download call"))
        }

        fn upload(&mut self, revision: Option<&str>, _body: &[u8]) -> Result<dropbox::Reply, String> {
            self.written.push(revision.map(str::to_string));
            self.uploads.pop_front().expect("unexpected Dropbox upload call")
        }
    }

    #[test]
    fn only_exact_missing_download_is_eligible_for_create() {
        let dir = TempRoot::new();
        let mut conn = store::open_store(&dir.0.join("local.sqlite")).unwrap();
        for response in [
            reply(401, b""),
            reply(403, b""),
            reply(404, b""),
            reply(429, b""),
            reply(409, br#"{"error_summary":"path/not_found/","error":{".tag":"path","path":{".tag":"not_file"}}}"#),
            reply(409, br#"{"error_summary":"path/not_found/"}"#),
            reply(200, b"{}"),
            versioned("too-short", b"{}"),
            versioned("000000001", b"invalid bundle"),
        ] {
            let mut endpoint = ScriptedClient { downloads: [response].into(), ..Default::default() };
            assert!(sync_dropbox_revisions(&mut conn, "local", EnvironmentKind::Production, &mut endpoint, &|| Ok(())).is_err());
            assert!(endpoint.written.is_empty());
        }
    }

    #[test]
    fn retries_are_bounded_and_not_used_for_other_upload_failures_or_a_deleted_remote() {
        let dir = TempRoot::new();
        let mut conn = store::open_store(&dir.0.join("local.sqlite")).unwrap();
        store::save_session(&conn, &session("kept-local")).unwrap();
        let (_, baseline) = build_clean_export_bundle("initial", &conn, EnvironmentKind::Production).unwrap();
        let mut endpoint = ScriptedClient {
            downloads: (1..=3).map(|version| versioned(&format!("{version:09x}"), &baseline)).collect(),
            uploads: (0..3).map(|_| Ok(reply(409, FILE_CONFLICT))).collect(),
            ..Default::default()
        };
        let err = sync_dropbox_revisions(&mut conn, "a", EnvironmentKind::Production, &mut endpoint, &|| Ok(())).unwrap_err();
        assert!(err.contains("已停止重试"));
        assert_eq!(endpoint.written.len(), MAX_DROPBOX_UPLOAD_ATTEMPTS);
        assert_eq!(store::list_sessions(&conn).unwrap().len(), 1);

        for failed in [
            Ok(reply(409, br#"{"error":{".tag":"path","reason":{".tag":"conflict","conflict":"folder"}}}"#)),
            Ok(reply(409, br#"{"error":{".tag":"path","reason":{".tag":"no_write_permission"}}}"#)),
            Ok(reply(403, b"")),
            Ok(reply(429, b"")),
            Ok(reply(200, b"invalid confirmation")),
            Err("synthetic timeout after request".into()),
        ] {
            let mut endpoint = ScriptedClient {
                downloads: [versioned("000000001", &baseline)].into(),
                uploads: [failed].into(),
                ..Default::default()
            };
            assert!(sync_dropbox_revisions(&mut conn, "a", EnvironmentKind::Production, &mut endpoint, &|| Ok(())).is_err());
            assert_eq!(endpoint.written.len(), 1);
        }
        let mut endpoint = ScriptedClient {
            downloads: [versioned("000000001", &baseline), reply(409, NOT_FOUND)].into(),
            uploads: [Ok(reply(409, FILE_CONFLICT))].into(),
            ..Default::default()
        };
        assert!(sync_dropbox_revisions(&mut conn, "a", EnvironmentKind::Production, &mut endpoint, &|| Ok(())).unwrap_err().contains("未重新创建"));
        assert_eq!(endpoint.written, vec![Some("000000001".into())]);
    }

    #[test]
    fn starts_dropbox_pkce_with_a_fresh_verifier() {
        let mut manager = SyncManager::load(Path::new("/dev/null"), EnvironmentKind::Production);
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

        let mut sync_a = SyncManager::load(&db_a_dir, EnvironmentKind::Production);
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
        ).unwrap();
        let before = SyncConfigPublic::from(&sync_a.config);
        assert_eq!(before.folder_v2_seed_present, Some(false));
        assert!(sync_a.config.migrate_local_folder(&mut conn_a, "stale-folder", || Ok(())).is_err());
        assert!(!shared_dropbox.exists());
        let res_a1 = sync_a.config.migrate_local_folder(&mut conn_a, &sync_a.config.local_folder, || Ok(())).unwrap();
        assert_eq!(SyncConfigPublic::from(&sync_a.config).folder_v2_seed_present, Some(true));
        assert!(res_a1.ok);

        // Ensure synced file on disk contains ZERO reference to video.mp4
        let seed = fs::read_dir(shared_dropbox.join("LuminaDesk-Sync-V2")).unwrap()
            .filter_map(Result::ok)
            .find(|entry| entry.file_name().to_string_lossy().starts_with("seed-")).unwrap();
        let raw_json = fs::read_to_string(seed.path()).unwrap();
        assert!(!raw_json.contains("video.mp4"));

        let mut sync_b = SyncManager::load(&db_b_dir, EnvironmentKind::Production);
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
        ).unwrap();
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
