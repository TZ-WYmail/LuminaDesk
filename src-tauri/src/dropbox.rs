use crate::sync::{check_sync_curl, proxy_curl, read_bounded_bytes, MAX_SYNC_BUNDLE_BYTES};
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DOWNLOAD_URL: &str = "https://content.dropboxapi.com/2/files/download";
const UPLOAD_URL: &str = "https://content.dropboxapi.com/2/files/upload";
const MAX_UPLOAD_REPLY_BYTES: usize = 1024 * 1024;

pub(crate) struct Reply {
    pub status: u16,
    pub headers: String,
    pub body: Vec<u8>,
}

pub(crate) trait DropboxFiles {
    fn download(&mut self) -> Result<Reply, String>;
    fn upload(&mut self, revision: Option<&str>, body: &[u8]) -> Result<Reply, String>;

    fn wait_before_retry(&self, _: usize) {}
}

pub(crate) struct CurlDropbox<'a> {
    token: &'a str,
    path: &'a str,
    data_dir: &'a Path,
}

impl<'a> CurlDropbox<'a> {
    pub fn new(token: &'a str, path: &'a str, data_dir: &'a Path) -> Self {
        Self { token, path, data_dir }
    }

    fn request(
        &self,
        mut curl: Command,
        label: &str,
        argument: Value,
        payload: Option<&[u8]>,
    ) -> Result<Reply, String> {
        let limit = if payload.is_some() { MAX_UPLOAD_REPLY_BYTES } else { MAX_SYNC_BUNDLE_BYTES };
        let response_file = TransferFile::new(self.data_dir, "response")?;
        let max_size = limit.to_string();
        curl.args(["-X", "POST", "--dump-header", "-", "--max-filesize", &max_size])
            .arg("--output")
            .arg(&response_file.0)
            .args(["--write-out", "\n%{http_code}", "--header", "@-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let upload = if let Some(payload) = payload {
            let file = TransferFile::new(self.data_dir, "upload")?;
            fs::write(&file.0, payload).map_err(|e| format!("写入 Dropbox 上传缓冲区失败: {e}"))?;
            curl.args(["--header", "Content-Type: application/octet-stream", "--data-binary"])
                .arg(format!("@{}", file.0.display()));
            Some(file)
        } else {
            None
        };
        if self.token.bytes().any(|byte| !byte.is_ascii_graphic()) {
            return Err("Dropbox 访问令牌格式无效，请重新授权".into());
        }
        // Keep the bearer token out of command-line process listings.
        let headers = format!(
            "Authorization: Bearer {}\nDropbox-API-Arg: {}\n",
            self.token,
            header_json(&argument),
        );
        let mut child = curl.spawn().map_err(|e| format!("启动 Dropbox {label}失败: {e}"))?;
        let sent = child.stdin.take().ok_or("无法写入 Dropbox 请求头")
            .and_then(|mut pipe| pipe.write_all(headers.as_bytes()).map_err(|_| "无法写入 Dropbox 请求头"));
        let output = child.wait_with_output().map_err(|e| format!("Dropbox {label}请求失败: {e}"))?;
        drop(upload);
        check_sync_curl(&output, label)?;
        sent?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let (headers, code) = stdout.rsplit_once('\n').ok_or("Dropbox 返回缺少 HTTP 状态码")?;
        let status = code.trim().parse().map_err(|_| "Dropbox HTTP 状态码无效")?;
        Ok(Reply {
            status,
            headers: headers.into(),
            body: read_bounded_bytes(&response_file.0, limit, "Dropbox 响应")?,
        })
    }
}

impl DropboxFiles for CurlDropbox<'_> {
    fn download(&mut self) -> Result<Reply, String> {
        self.request(proxy_curl(DOWNLOAD_URL, "25")?, "下载", json!({ "path": self.path }), None)
    }

    fn upload(&mut self, revision: Option<&str>, body: &[u8]) -> Result<Reply, String> {
        self.request(proxy_curl(UPLOAD_URL, "25")?, "上传", upload_argument(self.path, revision), Some(body))
    }

    fn wait_before_retry(&self, attempt: usize) {
        let jitter = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().subsec_nanos() % 75;
        std::thread::sleep(Duration::from_millis(120 * attempt as u64 + u64::from(jitter)));
    }
}

fn upload_argument(path: &str, revision: Option<&str>) -> Value {
    let mode = match revision {
        Some(rev) => json!({ ".tag": "update", "update": rev }),
        None => json!("add"),
    };
    // https://github.com/dropbox/dropbox-api-spec/blob/main/files.stone
    // strict_conflict rejects deleted/recreated targets and identical-content
    // conflicts too; never allow Dropbox to create a renamed conflict copy.
    json!({
        "path": path, "mode": mode, "autorename": false, "mute": true, "strict_conflict": true
    })
}

fn header_json(argument: &Value) -> String {
    let serialized = argument.to_string();
    let mut ascii = String::with_capacity(serialized.len());
    for code in serialized.encode_utf16() {
        if code <= 0x7f {
            ascii.push(char::from_u32(u32::from(code)).unwrap());
        } else {
            use std::fmt::Write as _;
            let _ = write!(ascii, "\\u{code:04x}");
        }
    }
    ascii
}

pub(crate) fn downloaded_revision(reply: &Reply) -> Result<Option<String>, String> {
    match reply.status {
        200 => {
            // Only the last response's headers belong to the downloaded body.
            // An HTTP proxy can add a separate successful CONNECT block.
            let normalized = reply.headers.replace("\r\n", "\n");
            let block = normalized
                .rsplit("\n\n")
                .find(|block| block.starts_with("HTTP/"))
                .ok_or("Dropbox 下载响应缺少 HTTP 响应头")?;
            let mut results = block.lines().filter_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.eq_ignore_ascii_case("Dropbox-API-Result").then_some(value.trim())
            });
            let metadata: Value = serde_json::from_str(results.next().ok_or("Dropbox 下载响应缺少文件版本")?)
                .map_err(|_| "Dropbox 下载响应的版本元数据无效")?;
            if results.next().is_some() {
                return Err("Dropbox 下载响应有重复的版本元数据".into());
            }
            let revision = file_revision(&metadata).ok_or(
                "Dropbox 下载响应缺少有效的文件版本；未上传任何内容",
            )?;
            Ok(Some(revision.into()))
        }
        409 if error_matches(&reply.body, &["path", "not_found"]) => Ok(None),
        status => Err(http_error("下载", status)),
    }
}

pub(crate) enum UploadOutcome {
    Committed,
    RevisionConflict,
}

pub(crate) fn classify_upload(reply: &Reply) -> Result<UploadOutcome, String> {
    match reply.status {
        200 => {
            let metadata: Value = serde_json::from_slice(&reply.body)
                .map_err(|_| "Dropbox 未返回有效的上传确认，未继续重试")?;
            file_revision(&metadata).ok_or("Dropbox 未返回已写入的文件版本，未继续重试")?;
            Ok(UploadOutcome::Committed)
        }
        409 if error_matches(&reply.body, &["path", "conflict", "file"]) => Ok(UploadOutcome::RevisionConflict),
        status => Err(http_error("上传", status)),
    }
}

fn file_revision(metadata: &Value) -> Option<&str> {
    metadata["rev"].as_str().filter(|revision| {
        (9..=128).contains(&revision.len())
            && revision.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn error_matches(body: &[u8], tags: &[&str]) -> bool {
    let Ok(value) = serde_json::from_slice::<Value>(body) else { return false };
    let mut current = &value["error"];
    for (index, tag) in tags.iter().enumerate() {
        if current.get(".tag").and_then(Value::as_str).or_else(|| current.as_str()) != Some(tag) {
            return false;
        }
        if index + 1 != tags.len() {
            // UploadWriteFailed wraps WriteError in reason. LookupError is
            // a tagged union directly under path; nested conflict is a union.
            current = if index == 0 && tags.len() == 3 {
                current.get("reason").unwrap_or(&Value::Null)
            } else {
                current.get(tag).unwrap_or(&Value::Null)
            };
        }
    }
    true
}

fn http_error(operation: &str, status: u16) -> String {
    match status {
        401 => "Dropbox 令牌已失效 (401)，请重新授权".into(),
        403 => format!("Dropbox {operation}被拒绝 (403)，请检查权限或配额"),
        409 => format!("Dropbox {operation}失败 (409)，未确认是文件版本冲突；请检查目标路径"),
        429 => "Dropbox 请求过于频繁 (429)，请稍后重试".into(),
        _ => format!("Dropbox {operation}失败 (HTTP {status})"),
    }
}

struct TransferFile(PathBuf);

impl TransferFile {
    fn new(dir: &Path, kind: &str) -> Result<Self, String> {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let path = dir.join(format!(".dropbox-{kind}-{}-{nonce}.tmp", std::process::id()));
        OpenOptions::new().create_new(true).write(true).mode(0o600).open(&path)
            .map_err(|error| format!("创建 Dropbox 临时文件失败: {error}"))?;
        Ok(Self(path))
    }
}

impl Drop for TransferFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read};
    use std::net::TcpListener;

    fn fixture_request(
        expected_method: &str,
        expected_arg: Value,
        expected_body: &[u8],
        response: String,
        api: &CurlDropbox<'_>,
        payload: Option<&[u8]>,
    ) -> Reply {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = format!("http://{}/files-fixture", listener.local_addr().unwrap());
        let request_method = expected_method.to_owned();
        let request_body = expected_body.to_vec();
        let worker = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(4);
            let mut stream = loop {
                match listener.accept() {
                    Ok((stream, _)) => break stream,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock
                        && std::time::Instant::now() < deadline =>
                        std::thread::sleep(Duration::from_millis(5)),
                    Err(error) => panic!("loopback fixture received no request: {error}"),
                }
            };
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            stream.set_write_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with(&request_method));
            let mut auth_seen = false;
            let mut arg_seen = false;
            let mut length = 0;
            loop {
                line.clear();
                assert_ne!(reader.read_line(&mut line).unwrap(), 0);
                if line == "\r\n" { break; }
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("Authorization") {
                        auth_seen = value.trim() == "Bearer synthetic-fixture-token";
                    } else if name.eq_ignore_ascii_case("Dropbox-API-Arg") {
                        assert!(value.is_ascii());
                        assert_eq!(serde_json::from_str::<Value>(value).unwrap(), expected_arg);
                        arg_seen = true;
                    } else if name.eq_ignore_ascii_case("Content-Length") {
                        length = value.trim().parse::<usize>().unwrap();
                    }
                }
            }
            assert!(auth_seen && arg_seen);
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            assert_eq!(body, request_body);
            stream.write_all(response.as_bytes()).unwrap();
        });
        let mut curl = Command::new("curl");
        curl.args(["-q", "-sS", "--noproxy", "*", "--proto", "=http", "--max-time", "4", &url]);
        let reply = api.request(curl, "fixture", match payload {
            Some(_) => upload_argument(api.path, Some("000000001")),
            None => json!({ "path": api.path }),
        }, payload);
        worker.join().unwrap();
        reply.unwrap()
    }

    #[test]
    fn curl_uses_response_metadata_and_sends_strict_conditional_upload_headers() {
        let dir = std::env::temp_dir().join(format!("lumina-dropbox-wire-{}-{}", std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&dir).unwrap();
        let api = CurlDropbox::new("synthetic-fixture-token", "/验收 🧪.json", &dir);
        let body = br#"{"sessions":[]}"#;
        let http = format!(
            "HTTP/1.1 200 OK\r\nDropbox-API-Result: {{\"rev\":\"000000001\"}}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(), std::str::from_utf8(body).unwrap()
        );
        let download = fixture_request(
            "POST /files-fixture ", json!({"path":api.path}), b"", http, &api, None,
        );
        assert_eq!(downloaded_revision(&download).unwrap().as_deref(), Some("000000001"));
        assert_eq!(download.body, body);

        let meta = r#"{"rev":"000000002"}"#;
        let confirm = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{meta}", meta.len()
        );
        let upload = fixture_request(
            "POST /files-fixture ",
            json!({"path":api.path,"mode":{".tag":"update","update":"000000001"},"autorename":false,"mute":true,"strict_conflict":true}),
            body, confirm, &api, Some(body),
        );
        assert!(matches!(classify_upload(&upload).unwrap(), UploadOutcome::Committed));
        let create = upload_argument(api.path, None);
        assert_eq!(create["mode"], "add");
        assert_eq!(create["strict_conflict"], true);
        assert_eq!(create["autorename"], false);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn selects_final_response_and_rejects_ambiguous_revision_headers() {
        let mut response = Reply {
            status: 200, body: vec![],
            headers: "HTTP/1.1 200 Connection established\r\nDropbox-API-Result: {\"rev\":\"000000001\"}\r\n\r\nHTTP/2 200\r\ndropbox-api-result: {\"rev\":\"000000002\"}\r\n\r\n".into(),
        };
        assert_eq!(downloaded_revision(&response).unwrap().as_deref(), Some("000000002"));
        response.headers = response.headers.replace("000000002\"}\r\n\r\n",
            "000000002\"}\r\nDropbox-API-Result: {\"rev\":\"000000003\"}\r\n\r\n");
        assert!(downloaded_revision(&response).is_err());
    }
}
