use crate::{environment::EnvironmentKind, sync};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const GITHUB_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/TZ-WYmail/LuminaDesk/releases/latest";
const MAX_RELEASE_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub install_kind: String, // "deb" | "appimage" | "dev"
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub sha256_url: Option<String>,
    pub release_notes: Option<String>,
    pub html_url: Option<String>,
    pub published_at: Option<String>,
    pub status_message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInstallResult {
    pub ok: bool,
    pub installed: bool,
    pub relaunched: bool,
    pub saved_path: String,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    assets: Vec<GhAsset>,
}

pub fn detect_install_kind() -> &'static str {
    if std::env::var_os("APPIMAGE").is_some_and(|v| !v.is_empty()) {
        return "appimage";
    }
    if let Ok(exe) = std::env::current_exe() {
        let p = exe.to_string_lossy();
        if p == "/usr/bin/luminadesk" || p == "/usr/local/bin/luminadesk" {
            return "deb";
        }
    }
    "dev"
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedSemVer {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Option<String>,
}

fn parse_semver(raw: &str) -> Option<ParsedSemVer> {
    let trimmed = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let (core, prerelease) = match trimmed.split_once('-') {
        Some((c, pre)) if !pre.is_empty() => (c, Some(pre.to_string())),
        _ => (trimmed, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(ParsedSemVer {
        major,
        minor,
        patch,
        prerelease,
    })
}

pub fn is_newer_version(candidate: &str, current: &str) -> bool {
    let Some(c_new) = parse_semver(candidate) else {
        return false;
    };
    let Some(c_cur) = parse_semver(current) else {
        return false;
    };
    match (c_new.major, c_new.minor, c_new.patch).cmp(&(c_cur.major, c_cur.minor, c_cur.patch)) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => match (&c_cur.prerelease, &c_new.prerelease) {
            // Stable release is newer than a prerelease of the same M.m.p
            (Some(_), None) => true,
            (Some(cur_pre), Some(new_pre)) => new_pre > cur_pre,
            _ => false,
        },
    }
}

pub fn is_trusted_release_url(url: &str) -> bool {
    let trimmed = url.trim();
    trimmed.starts_with("https://github.com/TZ-WYmail/LuminaDesk/")
        || trimmed.starts_with("https://objects.githubusercontent.com/")
        || trimmed.starts_with("https://release-assets.githubusercontent.com/")
}

pub fn parse_sha256sums_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    for line in sums_text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(file_col) = parts.next() else {
            continue;
        };
        let clean_name = file_col.trim_start_matches('*');
        let clean_base = Path::new(clean_name)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(clean_name);
        if clean_base == asset_name
            && hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

enum UpdateChannel {
    Production(String),
    StagingFixture(String),
    Disabled,
}

fn update_channel(
    environment: EnvironmentKind,
    production_override: Option<&str>,
    staging_fixture: Option<&str>,
) -> Result<UpdateChannel, String> {
    match environment {
        EnvironmentKind::Production => Ok(UpdateChannel::Production(
            production_override
                .filter(|url| !url.trim().is_empty())
                .unwrap_or(GITHUB_LATEST_RELEASE_API)
                .to_string(),
        )),
        EnvironmentKind::Development => Ok(UpdateChannel::Disabled),
        EnvironmentKind::Staging => {
            let Some(url) = staging_fixture.map(str::trim).filter(|url| !url.is_empty()) else {
                return Ok(UpdateChannel::Disabled);
            };
            let local_http = url.strip_prefix("http://127.0.0.1:")
                .and_then(|tail| tail.split_once('/'))
                .filter(|(port, path)| {
                    !port.is_empty()
                        && port.bytes().all(|byte| byte.is_ascii_digit())
                        && port.parse::<u16>().is_ok_and(|port| port > 0)
                        && !path.is_empty()
                        && path.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"/._-".contains(&byte))
                });
            if local_http.is_none() {
                return Err("验收更新测试源必须为 http://127.0.0.1:PORT/文件，不允许代理、重定向或远端地址".into());
            }
            Ok(UpdateChannel::StagingFixture(url.into()))
        }
    }
}

fn empty_update_info(message: String) -> AppUpdateInfo {
    AppUpdateInfo {
        current_version: env!("CARGO_PKG_VERSION").into(),
        latest_version: None,
        has_update: false,
        install_kind: detect_install_kind().into(),
        asset_name: None,
        asset_url: None,
        asset_size: None,
        sha256_url: None,
        release_notes: None,
        html_url: None,
        published_at: None,
        status_message: message,
    }
}

fn check_staging_fixture(url: &str) -> Result<AppUpdateInfo, String> {
    // Never reuse the desktop proxy resolver, and never follow redirects.
    let output = Command::new("curl")
        .args(["-q", "-sS", "--noproxy", "*", "--proto", "=http", "--connect-timeout", "2",
            "--max-time", "5", "--max-filesize", "1048576", "-w", "\n%{http_code}", url])
        .output()
        .map_err(|error| format!("无法向本机验收源发起检查: {error}"))?;
    let raw = String::from_utf8_lossy(&output.stdout);
    let (body, status) = raw.rsplit_once('\n').unwrap_or(("", ""));
    if !output.status.success() || status.trim() != "200" {
        return Err("验收更新测试源未返回 HTTP 200".into());
    }
    let release: GhRelease = serde_json::from_str(body)
        .map_err(|error| format!("无法解析验收版本元数据: {error}"))?;
    let latest = release.tag_name.trim().trim_start_matches('v');
    if parse_semver(latest).is_none() {
        return Err("验收更新测试源返回了无效版本号".into());
    }
    let mut info = empty_update_info(format!("验收源版本 v{latest}（仅验证元数据，不安装）"));
    info.latest_version = Some(latest.into());
    info.published_at = release.published_at;
    // No install links, notes, or updater actions from an unsigned fixture.
    Ok(info)
}

fn check_selected_channel(channel: UpdateChannel) -> Result<AppUpdateInfo, String> {
    let api_url = match channel {
        UpdateChannel::Disabled => return Ok(empty_update_info(
            "开发或验收环境未配置本机测试源，不检查正式版更新".into(),
        )),
        UpdateChannel::StagingFixture(url) => return check_staging_fixture(&url),
        UpdateChannel::Production(url) => url,
    };
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let install_kind = detect_install_kind().to_string();

    let output = sync::proxy_curl(&api_url, "15")?
        .args([
            "-L",
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            "User-Agent: LuminaDesk-Updater",
            "-w",
            "\n%{http_code}",
        ])
        .output()
        .map_err(|e| format!("检查更新失败（无法调用 curl）: {e}"))?;

    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        return Err(format!("连接 GitHub Releases 失败: {}", detail.trim()));
    }

    let full = String::from_utf8_lossy(&output.stdout);
    let (body_raw, code_raw) = full.rsplit_once('\n').unwrap_or((full.as_ref(), "200"));
    let http_code: u16 = code_raw.trim().parse().unwrap_or(0);

    if http_code == 404 {
        return Ok(AppUpdateInfo {
            current_version,
            latest_version: None,
            has_update: false,
            install_kind,
            asset_name: None,
            asset_url: None,
            asset_size: None,
            sha256_url: None,
            release_notes: None,
            html_url: Some("https://github.com/TZ-WYmail/LuminaDesk/releases".into()),
            published_at: None,
            status_message: "仓库暂未公开正式 Release（可先用本地一键更新脚本或推送 v* 标签发布）".into(),
        });
    }
    if !(200..300).contains(&http_code) {
        return Err(format!("GitHub Releases API 返回状态码 HTTP {http_code}"));
    }

    let release: GhRelease = serde_json::from_str(body_raw)
        .map_err(|e| format!("解析 Release 元数据失败: {e}"))?;
    let latest_version = release
        .tag_name
        .trim()
        .strip_prefix('v')
        .unwrap_or(release.tag_name.trim())
        .to_string();
    let has_update = is_newer_version(&latest_version, &current_version);

    let prefer_ext = if install_kind == "appimage" {
        ".AppImage"
    } else {
        ".deb"
    };
    let chosen_asset = release
        .assets
        .iter()
        .find(|a| a.name.ends_with(prefer_ext) && is_trusted_release_url(&a.browser_download_url))
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.ends_with(".deb") && is_trusted_release_url(&a.browser_download_url))
        });

    let sha256_asset = release
        .assets
        .iter()
        .find(|a| a.name == "SHA256SUMS" && is_trusted_release_url(&a.browser_download_url));

    let status_message = if has_update {
        if chosen_asset.is_none() {
            format!("发现新版本 v{latest_version}，但未找到匹配的系统安装包，可打开发行页查看")
        } else if sha256_asset.is_none() {
            format!("发现新版本 v{latest_version}（缺少 SHA256SUMS 校验文件，建议前往发行页核对下载）")
        } else {
            format!("发现新版本 v{latest_version}（当前 v{current_version}）")
        }
    } else {
        format!("当前已是最新版本 v{current_version}")
    };

    Ok(AppUpdateInfo {
        current_version,
        latest_version: Some(latest_version),
        has_update,
        install_kind,
        asset_name: chosen_asset.map(|a| a.name.clone()),
        asset_url: chosen_asset.map(|a| a.browser_download_url.clone()),
        asset_size: chosen_asset.map(|a| a.size),
        sha256_url: sha256_asset.map(|a| a.browser_download_url.clone()),
        release_notes: release.body,
        html_url: Some(release.html_url),
        published_at: release.published_at,
        status_message,
    })
}

pub fn check_for_update(environment: EnvironmentKind) -> Result<AppUpdateInfo, String> {
    let production_override = std::env::var("LUMINA_UPDATE_URL").ok();
    let staging_fixture = std::env::var("LUMINA_STAGING_UPDATE_URL").ok();
    check_selected_channel(update_channel(environment, production_override.as_deref(), staging_fixture.as_deref())?)
}


fn spawn_delayed_relaunch(executable: &Path) {
    // Run in a detached process group and wait long enough for quit_application() to exit
    // cleanly and release the tauri-plugin-single-instance socket before starting the new binary.
    let mut cmd = Command::new("sh");
    cmd.args(["-c", "sleep 1.2; exec \"$1\"", "luminadesk-relaunch"])
        .arg(executable)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0);
    let _ = cmd.spawn();
}

fn cleanup_stale_update_files(updates_dir: &Path, keep_name: &str) {
    let Ok(entries) = fs::read_dir(updates_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name != keep_name
            && (name.ends_with(".deb") || name.ends_with(".AppImage") || name.ends_with(".part"))
        {
            let _ = fs::remove_file(path);
        }
    }
}

pub fn download_and_install_update(
    environment: EnvironmentKind,
    data_dir: &Path,
    asset_name: &str,
    asset_url: &str,
    sha256_url: &str,
) -> Result<AppUpdateInstallResult, String> {
    if environment != EnvironmentKind::Production {
        return Err("开发和验收环境不允许应用内安装更新，请使用独立构建产物".into());
    }
    if asset_name.contains(['/', '\\']) || asset_name.is_empty() {
        return Err("更新文件名无效".into());
    }
    if !is_trusted_release_url(asset_url) || !is_trusted_release_url(sha256_url) {
        return Err("拒绝从非官方 GitHub Releases 地址下载更新".into());
    }

    let sums_out = sync::proxy_curl(sha256_url, "20")?
        .args(["-fL", "--max-filesize", "1048576"])
        .output()
        .map_err(|e| format!("获取 SHA256SUMS 失败: {e}"))?;
    if !sums_out.status.success() {
        return Err("下载 SHA256SUMS 校验文件失败".into());
    }
    let sums_text = String::from_utf8_lossy(&sums_out.stdout);
    let expected_hash = parse_sha256sums_for_asset(&sums_text, asset_name)
        .ok_or_else(|| format!("SHA256SUMS 中未找到 {asset_name} 的摘要记录"))?;

    let updates_dir = data_dir.join("updates");
    fs::create_dir_all(&updates_dir).map_err(|e| format!("创建更新目录失败: {e}"))?;
    let part_path = updates_dir.join(format!("{asset_name}.part"));
    let final_path = updates_dir.join(asset_name);

    let dl_status = sync::proxy_curl(asset_url, "180")?
        .args([
            "-fL",
            "--max-filesize",
            &MAX_RELEASE_BYTES.to_string(),
            "-o",
        ])
        .arg(&part_path)
        .status()
        .map_err(|e| format!("下载更新包失败: {e}"))?;

    if !dl_status.success() {
        let _ = fs::remove_file(&part_path);
        return Err("更新包下载失败或超出大小限制".into());
    }

    let bytes = fs::read(&part_path).map_err(|e| {
        let _ = fs::remove_file(&part_path);
        format!("读取下载更新包失败: {e}")
    })?;
    let actual_hash = sha256_hex(&bytes);
    if actual_hash != expected_hash {
        let _ = fs::remove_file(&part_path);
        return Err(format!(
            "SHA256 校验未通过（期望 {expected_hash}，实际 {actual_hash}）"
        ));
    }
    drop(bytes);

    fs::rename(&part_path, &final_path).map_err(|e| format!("保存更新包失败: {e}"))?;
    cleanup_stale_update_files(&updates_dir, asset_name);
    let saved_str = final_path.to_string_lossy().to_string();

    let kind = detect_install_kind();
    if kind == "appimage" && asset_name.ends_with(".AppImage") {
        if let Some(appimage_target) = std::env::var_os("APPIMAGE").filter(|v| !v.is_empty()) {
            let target = PathBuf::from(&appimage_target);
            if let Some(parent) = target.parent() {
                let staged = parent.join(".LuminaDesk.AppImage.new");
                fs::copy(&final_path, &staged)
                    .map_err(|e| format!("复制新 AppImage 失败: {e}"))?;
                fs::set_permissions(&staged, fs::Permissions::from_mode(0o755))
                    .map_err(|e| format!("设置 AppImage 可执行权限失败: {e}"))?;
                fs::rename(&staged, &target)
                    .map_err(|e| format!("替换 AppImage 失败: {e}"))?;
                spawn_delayed_relaunch(&target);
                return Ok(AppUpdateInstallResult {
                    ok: true,
                    installed: true,
                    relaunched: true,
                    saved_path: saved_str,
                    message: "已完成 SHA256 校验并替换 AppImage，正在重启应用".into(),
                });
            }
        }
    }

    if kind == "deb" && asset_name.ends_with(".deb") {
        let pkexec_ok = Command::new("pkexec")
            .arg("dpkg")
            .arg("-i")
            .arg(&final_path)
            .status();
        match pkexec_ok {
            Ok(status) if status.success() => {
                spawn_delayed_relaunch(Path::new("/usr/bin/luminadesk"));
                return Ok(AppUpdateInstallResult {
                    ok: true,
                    installed: true,
                    relaunched: true,
                    saved_path: saved_str,
                    message: "已通过 SHA256 校验并完成 .deb 升级，正在重启".into(),
                });
            }
            Ok(status) => {
                return Err(format!(
                    "系统安装包授权未完成 (code {:?})；已校验的安装包保存在 {saved_str}，可手动执行 sudo dpkg -i 安装",
                    status.code()
                ));
            }
            Err(_) => {
                return Ok(AppUpdateInstallResult {
                    ok: true,
                    installed: false,
                    relaunched: false,
                    saved_path: saved_str.clone(),
                    message: format!("已完成下载与 SHA256 校验，请执行 sudo dpkg -i {saved_str}"),
                });
            }
        }
    }

    Ok(AppUpdateInstallResult {
        ok: true,
        installed: false,
        relaunched: false,
        saved_path: saved_str.clone(),
        message: format!("已完成 SHA256 校验，更新包已下载至 {saved_str}"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_production_can_use_the_formal_channel_and_install() {
        use EnvironmentKind::*;
        match update_channel(Production, None, None).unwrap() {
            UpdateChannel::Production(url) => assert_eq!(url, GITHUB_LATEST_RELEASE_API),
            _ => panic!("production must keep its existing default"),
        }
        assert!(matches!(
            update_channel(Production, Some("https://test.invalid/fixture"), None).unwrap(),
            UpdateChannel::Production(url) if url == "https://test.invalid/fixture"
        ));
        for environment in [Development, Staging] {
            let channel = update_channel(environment, Some(GITHUB_LATEST_RELEASE_API), None).unwrap();
            assert!(matches!(channel, UpdateChannel::Disabled));
            let info = check_selected_channel(channel).unwrap();
            assert!(!info.has_update && info.asset_url.is_none() && info.html_url.is_none());
            let error = download_and_install_update(
                environment, Path::new("/dev/null"), "LuminaDesk.AppImage",
                "https://github.com/TZ-WYmail/LuminaDesk/releases/download/test/LuminaDesk.AppImage",
                "https://github.com/TZ-WYmail/LuminaDesk/releases/download/test/SHA256SUMS",
            ).unwrap_err();
            assert!(error.contains("不允许应用内安装"));
        }
        for invalid in [
            GITHUB_LATEST_RELEASE_API,
            "http://localhost:4321/fixture.json",
            "http://127.0.0.1:4321@example.invalid/fixture.json",
            "http://127.0.0.1:99999/fixture.json",
            "http://127.0.0.1:4321/fixture.json?unsafe=1",
        ] {
            assert!(update_channel(Staging, None, Some(invalid)).is_err(), "{invalid}");
        }
    }

    fn serve_fixture(response: String) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        use std::time::{Duration, Instant};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/fixture.json", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let server = std::thread::spawn(move || {
            let start = Instant::now();
            loop {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                        let mut request = [0u8; 4096];
                        let size = stream.read(&mut request).unwrap();
                        assert!(String::from_utf8_lossy(&request[..size]).starts_with("GET /fixture.json "));
                        stream.write_all(response.as_bytes()).unwrap();
                        return;
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock
                        && start.elapsed() < Duration::from_secs(5) =>
                        std::thread::sleep(Duration::from_millis(5)),
                    Err(error) => panic!("test fixture was not reached: {error}"),
                }
            }
        });
        (endpoint, server)
    }

    #[test]
    fn staging_uses_only_loopback_fixture_and_does_not_return_install_assets() {
        let body = r#"{"tag_name":"v99.0.0","html_url":"https://example.invalid","assets":[{"name":"LuminaDesk.AppImage","browser_download_url":"https://github.com/TZ-WYmail/LuminaDesk/releases/download/test/LuminaDesk.AppImage","size":10}]}"#;
        let (endpoint, server) = serve_fixture(format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()
        ));
        let channel = update_channel(EnvironmentKind::Staging, Some(GITHUB_LATEST_RELEASE_API), Some(&endpoint)).unwrap();
        let info = check_selected_channel(channel).unwrap();
        server.join().unwrap();
        assert_eq!(info.latest_version.as_deref(), Some("99.0.0"));
        assert!(!info.has_update);
        assert!(info.asset_url.is_none() && info.sha256_url.is_none() && info.html_url.is_none());

        let (endpoint, server) = serve_fixture(
            "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/not-a-fixture\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()
        );
        let channel = update_channel(EnvironmentKind::Staging, None, Some(&endpoint)).unwrap();
        assert!(check_selected_channel(channel).unwrap_err().contains("未返回 HTTP 200"));
        server.join().unwrap();
    }

    #[test]
    fn compares_semver_and_prereleases_accurately() {
        assert!(is_newer_version("1.6.0", "1.5.0"));
        assert!(is_newer_version("v2.0.0", "1.9.9"));
        assert!(is_newer_version("1.6.0", "1.6.0-beta.1"));
        assert!(!is_newer_version("1.6.0-beta.1", "1.6.0"));
        assert!(!is_newer_version("v1.5.0", "1.5.0"));
        assert!(!is_newer_version("1.4.9", "1.5.0"));
    }

    #[test]
    fn parses_sha256sums_and_rejects_untrusted_urls() {
        let sums = "\
1111111111111111111111111111111111111111111111111111111111111111  LuminaDesk_1.6.0_amd64.deb
2222222222222222222222222222222222222222222222222222222222222222 *LuminaDesk_1.6.0_amd64.AppImage
";
        assert_eq!(
            parse_sha256sums_for_asset(sums, "LuminaDesk_1.6.0_amd64.deb").as_deref(),
            Some("1111111111111111111111111111111111111111111111111111111111111111")
        );
        assert_eq!(
            parse_sha256sums_for_asset(sums, "LuminaDesk_1.6.0_amd64.AppImage").as_deref(),
            Some("2222222222222222222222222222222222222222222222222222222222222222")
        );
        assert_eq!(parse_sha256sums_for_asset(sums, "missing.deb"), None);

        assert!(is_trusted_release_url(
            "https://github.com/TZ-WYmail/LuminaDesk/releases/download/v1.6.0/LuminaDesk_1.6.0_amd64.deb"
        ));
        assert!(is_trusted_release_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        ));
        assert!(!is_trusted_release_url("https://evil.example.com/payload.deb"));
        assert!(!is_trusted_release_url("http://github.com/TZ-WYmail/LuminaDesk/x"));
    }

    #[test]
    fn cleans_stale_installers_while_keeping_latest_file() {
        let dir = std::env::temp_dir().join(format!("lumina-updater-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("LuminaDesk_1.5.0_amd64.deb"), b"old").unwrap();
        fs::write(dir.join("LuminaDesk_1.6.2_amd64.deb.part"), b"part").unwrap();
        fs::write(dir.join("LuminaDesk_1.6.2_amd64.deb"), b"new").unwrap();
        cleanup_stale_update_files(&dir, "LuminaDesk_1.6.2_amd64.deb");
        assert!(!dir.join("LuminaDesk_1.5.0_amd64.deb").exists());
        assert!(!dir.join("LuminaDesk_1.6.2_amd64.deb.part").exists());
        assert!(dir.join("LuminaDesk_1.6.2_amd64.deb").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
