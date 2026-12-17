//! Immutable snapshots for Dropbox's replicated local folder. Never write the legacy file.
//! The client does not assume distributed locks, consistent directory listings, or upload order.
use crate::{
    environment::EnvironmentKind,
    store::{self, Session, TodoItem},
    sync::{parse_bundle, read_bounded_bytes, SyncResult, MAX_SYNC_BUNDLE_BYTES},
};
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::{ffi::OsStrExt, fs::OpenOptionsExt},
    path::Path,
};

const NAMESPACE: &str = "LuminaDesk-Sync-V2";
const MAX_FILES: usize = 512;
const MAX_TOTAL_BYTES: usize = 128 * 1024 * 1024;
const MAX_LEGACY_FILES: usize = 32;
const MAX_DIRECTORY_ENTRIES: usize = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    Sync,
    Migrate,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
enum Kind {
    Seed { legacy: BTreeMap<String, String> },
    State { seed: String },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: u32,
    environment: String,
    #[serde(flatten)]
    kind: Kind,
    sessions: Vec<Session>,
    todos: Vec<TodoItem>,
}

#[derive(Default)]
struct Records {
    sessions: BTreeMap<String, Session>,
    todos: BTreeMap<String, TodoItem>,
}

impl Records {
    fn session(&mut self, mut row: Session) -> Result<(), String> {
        validate_id(&row.id)?;
        if row.started_at.is_none_or(|value| value <= 0)
            || row.updated_at <= 0 || row.minutes <= 0 || row.planned <= 0
            || !row.delete_rate.is_finite() || !row.orbit_distance.is_finite()
            || row.curve.iter().any(|value| !value.is_finite())
        {
            return Err("目录同步包含无效的专注记录".into());
        }
        // Exclude not just path, but the local clip's metadata too.
        row.timelapse_path = None;
        row.timelapse_frames = 0;
        row.timelapse_interval = 30;
        let replace = match self.sessions.get(&row.id) {
            None => true,
            Some(old) => choose(&row, &old, row.updated_at, old.updated_at)?,
        };
        if replace {
            self.sessions.insert(row.id.clone(), row);
        }
        Ok(())
    }

    fn todo(&mut self, row: TodoItem) -> Result<(), String> {
        validate_id(&row.id)?;
        if row.title.trim().is_empty() || row.updated_at <= 0 || row.created_at <= 0 {
            return Err("目录同步包含无效的待办记录".into());
        }
        let replace = match self.todos.get(&row.id) {
            None => true,
            // The app does not restore an existing deleted ID. A stale peer
            // with a fast clock must not revive a V2 deletion.
            Some(old) if row.deleted != old.deleted => row.deleted,
            Some(old) => choose(&row, &old, row.updated_at, old.updated_at)?,
        };
        if replace {
            self.todos.insert(row.id.clone(), row);
        }
        Ok(())
    }

    fn add(&mut self, sessions: Vec<Session>, todos: Vec<TodoItem>) -> Result<(), String> {
        for row in sessions { self.session(row)?; }
        for row in todos { self.todo(row)?; }
        Ok(())
    }
}

fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.trim() != id || id.len() > 256 || id.chars().any(char::is_control) {
        return Err("目录同步包含无效的记录标识".into());
    }
    Ok(())
}

fn json_bytes(value: &impl Serialize) -> Result<Vec<u8>, String> {
    serde_json::to_vec(value).map_err(|e| format!("无法序列化目录同步记录: {e}"))
}

fn choose(row: &impl Serialize, old: &impl Serialize, timestamp: i64, old_ts: i64) -> Result<bool, String> {
    if timestamp == old_ts {
        // Tie-breaking must not depend on arrival order or which device is local.
        Ok(json_bytes(row)? > json_bytes(old)?)
    } else {
        Ok(timestamp > old_ts)
    }
}

fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut hash = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        let _ = write!(hash, "{byte:02x}");
    }
    hash
}

fn is_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn artifact_name(name: &str) -> Result<Option<(bool, &str)>, String> {
    let (seed, tail) = match name.strip_prefix("seed-") {
        Some(tail) => (true, tail),
        None => match name.strip_prefix("state-") {
            Some(tail) => (false, tail),
            None => return Ok(None), // including unfinished, hidden .pending files
        },
    };
    let hash = tail.strip_suffix(".json").filter(|value| is_digest(value))
        .ok_or("V2 目录存在无法识别的快照或冲突副本；保留文件并停止同步")?;
    Ok(Some((seed, hash)))
}

fn ensure_directory(dir: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(dir) {
        Ok(meta) if meta.is_dir() => Ok(true),
        Ok(_) => Err("V2 同步目录不能是文件或符号链接".into()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("无法检查 V2 同步目录: {e}")),
    }
}

// A lightweight UI hint only. The actual job validates the full seed and
// all snapshots, including their environment and hashes, before mutating data.
pub(crate) fn seed_present(root: &Path) -> bool {
    let dir = root.join(NAMESPACE);
    if !ensure_directory(&dir).unwrap_or(false) {
        return false;
    }
    fs::read_dir(dir).is_ok_and(|entries| {
        entries.take(MAX_DIRECTORY_ENTRIES).filter_map(Result::ok).any(|entry| {
            entry.file_name().to_str().is_some_and(|name| {
                matches!(artifact_name(name), Ok(Some((true, _))))
                    && entry.file_type().is_ok_and(|file_type| file_type.is_file())
            })
        })
    })
}

fn bounded_regular(path: &Path) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("无法检查同步快照: {e}"))?;
    if !meta.is_file() {
        return Err("同步快照必须是普通文件，不能是文件夹或符号链接".into());
    }
    read_bounded_bytes(path, MAX_SYNC_BUNDLE_BYTES, "同步快照")
}

#[derive(Default)]
struct Directory {
    records: Records,
    seed: Option<(String, BTreeMap<String, String>)>,
    expected_seed: Option<String>,
    count: usize,
    bytes: usize,
}

impl Directory {
    fn scan(dir: &Path, environment: EnvironmentKind) -> Result<Self, String> {
        let mut view = Self::default();
        if !ensure_directory(dir)? { return Ok(view); }
        let entries = fs::read_dir(dir).map_err(|e| format!("无法列出 V2 同步目录: {e}"))?;
        for (index, entry) in entries.enumerate() {
            if index >= MAX_DIRECTORY_ENTRIES {
                return Err("V2 目录的文件数量超过安全上限；同步已停止，未删除文件".into());
            }
            let entry = entry.map_err(|e| format!("读取 V2 目录文件失败: {e}"))?;
            let name = entry.file_name();
            let Some((is_seed, hash)) = name.to_str().map(artifact_name).transpose()?.flatten() else { continue };
            if view.count >= MAX_FILES {
                return Err("V2 目录快照数量超过上限；同步已停止，未删除文件".into());
            }
            let raw = bounded_regular(&entry.path())?;
            view.count += 1;
            view.bytes += raw.len();
            if view.bytes > MAX_TOTAL_BYTES {
                return Err("V2 目录快照总量超过上限；同步已停止，未删除文件".into());
            }
            if digest(&raw) != hash {
                return Err("V2 快照尚未下载完成或校验失败；同步已停止，未改动记录".into());
            }
            let snap: Snapshot = serde_json::from_slice(&raw)
                .map_err(|_| "V2 快照 JSON 无效；同步已停止")?;
            if snap.version != 2 || snap.environment != environment.name() {
                return Err("V2 快照的格式版本或环境不匹配；同步已停止".into());
            }
            match snap.kind {
                Kind::Seed { legacy } if is_seed => {
                    if view.seed.is_some() {
                        return Err("发现多个独立的 V2 迁移起点；停止自动合并，请保留文件并核对迁移设备".into());
                    }
                    view.seed = Some((hash.to_owned(), legacy));
                }
                Kind::State { seed } if !is_seed && is_digest(&seed) => {
                    if view.expected_seed.as_ref().is_some_and(|prior| prior != &seed) {
                        return Err("V2 快照来自不同迁移起点；同步已停止".into());
                    }
                    view.expected_seed = Some(seed);
                }
                _ => return Err("V2 快照文件名与其类型不匹配；同步已停止".into()),
            }
            view.records.add(snap.sessions, snap.todos)?;
        }
        if let Some(expected) = &view.expected_seed {
            let Some((actual, _)) = &view.seed else {
                return Err("V2 迁移起点尚未下载；请等待 Dropbox 同步完成，不要重复迁移".into());
            };
            if actual != expected {
                return Err("V2 快照不属于当前迁移起点；同步已停止".into());
            }
        }
        Ok(view)
    }
}

fn legacy_file(name: &str) -> bool {
    name == "luminadesk-sync.json"
        || (name.starts_with("luminadesk-sync (") && name.ends_with(").json"))
}

fn read_legacy(
    root: &Path,
    environment: EnvironmentKind,
    records: Option<&mut Records>,
) -> Result<BTreeMap<String, String>, String> {
    let mut output = BTreeMap::new();
    let mut records = records;
    let mut bytes = 0usize;
    if !ensure_directory(root)? { return Ok(output); }
    for (index, entry) in fs::read_dir(root).map_err(|e| format!("无法读取旧同步目录: {e}"))?.enumerate() {
        if index >= MAX_DIRECTORY_ENTRIES {
            return Err("旧目录文件数量超过安全上限".into());
        }
        let entry = entry.map_err(|e| format!("无法检查旧同步文件: {e}"))?;
        let name = entry.file_name();
        let Some(name) = name.to_str().filter(|name| legacy_file(name)) else { continue };
        if output.len() >= MAX_LEGACY_FILES {
            return Err("旧同步文件或冲突副本过多；未迁移任何文件".into());
        }
        let body = bounded_regular(&entry.path())?;
        bytes += body.len();
        if bytes > MAX_TOTAL_BYTES {
            return Err("旧同步快照总量超过安全上限；未迁移任何文件".into());
        }
        output.insert(name.to_owned(), digest(&body));
        if let Some(target) = records.as_deref_mut() {
            let bundle = parse_bundle(&body, environment)?;
            if bundle.app != "LuminaDesk" || bundle.schema_version != 2 {
                return Err("旧同步包应用标识或版本不匹配；未执行迁移".into());
            }
            target.add(bundle.sessions, bundle.todos)?;
        }
    }
    Ok(output)
}

fn publish(dir: &Path, name: &str, body: &[u8], view: &Directory) -> Result<(), String> {
    let path = dir.join(name);
    let validate_existing = || match fs::symlink_metadata(&path) {
        Ok(_) => {
            if bounded_regular(&path)? == body { Ok(true) }
            else { Err("V2 目标文件内容改变；不会覆盖现有文件".into()) }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("无法检查 V2 快照目标: {e}")),
    };
    if validate_existing()? { return Ok(()); }
    if body.len() > MAX_SYNC_BUNDLE_BYTES || view.count >= MAX_FILES
        || view.bytes + body.len() > MAX_TOTAL_BYTES
    {
        return Err("V2 快照超过数量或体积上限；未发布且未删除任何文件".into());
    }
    let mut random = [0u8; 16];
    File::open("/dev/urandom").and_then(|mut file| file.read_exact(&mut random))
        .map_err(|e| format!("无法创建 V2 临时文件名: {e}"))?;
    let temporary = dir.join(format!(".pending-{}", digest(&random)));
    let mut writer = OpenOptions::new().write(true).create_new(true).mode(0o600).open(&temporary)
        .map_err(|e| format!("无法创建 V2 临时文件: {e}"))?;
    let result = (|| {
        writer.write_all(body).and_then(|_| writer.sync_all())
            .map_err(|e| format!("无法完整写入 V2 临时快照: {e}"))?;
        match fs::hard_link(&temporary, &path) {
            Ok(()) => File::open(dir).and_then(|file| file.sync_all())
                .map_err(|e| format!("无法持久化 V2 快照目录: {e}")),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && validate_existing()? => Ok(()),
            Err(e) => Err(format!("目录不支持安全的无覆盖发布，已停止同步: {e}")),
        }
    })();
    let _ = fs::remove_file(&temporary); // only this call's temporary file
    result
}

pub(crate) fn sync(
    root: &Path,
    connection: &mut Connection,
    environment: EnvironmentKind,
    mode: Mode,
    check_current: &impl Fn() -> Result<(), String>,
) -> Result<SyncResult, String> {
    check_current()?;
    let dir = root.join(NAMESPACE);
    let mut view = Directory::scan(&dir, environment)?;
    let key = format!("dropbox-folder-v2:{}:{}", environment.name(), digest(root.as_os_str().as_bytes()));
    let prior = store::get_kv(connection, &key)?;
    if let Some(prior) = &prior {
        if view.seed.as_ref().is_none_or(|(seed, _)| seed != prior) {
            return Err("本机已接入过 V2，但原迁移起点缺失或不同；请恢复原目录，不要从旧文件重建".into());
        }
    }
    let (kind, legacy_warning) = if let Some((seed, imported)) = &view.seed {
        let unchanged = read_legacy(root, environment, None).is_ok_and(|now| now == *imported);
        (Kind::State { seed: seed.clone() }, !unchanged)
    } else if mode == Mode::Migrate {
        let legacy = read_legacy(root, environment, Some(&mut view.records))?;
        (Kind::Seed { legacy }, false)
    } else {
        return Err("旧版目录未迁移。本次没有写入；请打开 Dropbox 设置检查并启用 V2 目录同步".into());
    };

    check_current()?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("无法开启目录同步事务: {e}"))?;
    let mut local = Records::default();
    let local_sessions = store::list_sessions(&transaction)?;
    let local_media: BTreeMap<String, i64> = local_sessions.iter()
        .filter(|row| row.timelapse_path.is_some() || row.timelapse_frames > 0)
        .map(|row| (row.id.clone(), row.timelapse_interval))
        .collect();
    local.add(local_sessions, store::list_todos(&transaction, true)?)?;
    view.records.add(local.sessions.values().cloned().collect(), local.todos.values().cloned().collect())?;

    let mut pulled_sessions = 0;
    let mut pulled_todos = 0;
    for row in view.records.sessions.values() {
        if local.sessions.get(&row.id).map(json_bytes).transpose()?.as_deref() != Some(&json_bytes(row)?) {
            let mut updated = row.clone();
            if let Some(interval) = local_media.get(&row.id) {
                updated.timelapse_interval = *interval;
            }
            store::save_session(&transaction, &updated)?;
            pulled_sessions += 1;
        }
    }
    for row in view.records.todos.values() {
        if local.todos.get(&row.id).map(json_bytes).transpose()?.as_deref() != Some(&json_bytes(row)?) {
            store::upsert_todo(&transaction, row)?;
            pulled_todos += 1;
        }
    }

    let result = Snapshot { version: 2, environment: environment.name().into(), kind,
        sessions: view.records.sessions.values().cloned().collect(), todos: view.records.todos.values().cloned().collect() };
    let body = json_bytes(&result)?;
    let hash = digest(&body);
    let (file_name, seed, migrated) = match &result.kind {
        Kind::Seed { legacy } => {
            check_current()?;
            // Catch a visible legacy write or another local migration during
            // preparation. Cross-device replication can still be delayed.
            if read_legacy(root, environment, None)? != *legacy || Directory::scan(&dir, environment)?.seed.is_some() {
                return Err("目录在迁移期间发生变更；未发布快照，请等 Dropbox 收敛后重试".into());
            }
            (format!("seed-{hash}.json"), hash, true)
        }
        Kind::State { seed } => (format!("state-{hash}.json"), seed.clone(), false),
    };
    check_current()?;
    if !ensure_directory(&dir)? {
        if !migrated { return Err("V2 同步目录已消失；未重新创建".into()); }
        fs::create_dir_all(root).map_err(|e| format!("无法创建同步目录: {e}"))?;
        match fs::create_dir(&dir) {
            Ok(()) => File::open(root).and_then(|file| file.sync_all())
                .map_err(|e| format!("无法持久化 V2 目录: {e}"))?,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && ensure_directory(&dir)? => {}
            Err(e) => return Err(format!("无法创建 V2 同步目录: {e}")),
        }
    }
    if !migrated {
        // A visible marker deletion/replacement during preparation is not an
        // invitation to publish a now-detached state.
        let marker = dir.join(format!("seed-{seed}.json"));
        if !bounded_regular(&marker).is_ok_and(|bytes| digest(&bytes) == seed) {
            return Err("V2 迁移起点在同步期间消失或变更；未发布快照，请等待或恢复原文件".into());
        }
    }
    store::set_kv(&transaction, &key, &seed)?;
    publish(&dir, &file_name, &body, &view)?;
    transaction.commit().map_err(|e|
        format!("V2 快照已发布，但本地数据库提交未确认；请重试恢复: {e}"))?;

    let mut message = if migrated { "V2 目录同步已启用；旧文件保留未改动。".to_string() }
        else { "V2 目录已同步；快照不覆盖其他设备的数据。".to_string() };
    if legacy_warning {
        message.push_str(" 发现迁移后的旧版文件有变化或无法读取，未导入；请停用旧客户端并保留文件。");
    }
    Ok(SyncResult {
        ok: true, synced_at: store::now_millis(), pulled_sessions, pulled_todos,
        total_sessions: result.sessions.len(), total_todos: result.todos.iter().filter(|row| !row.deleted).count(),
        payload_bytes: body.len(), message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let mut random = [0u8; 16];
            File::open("/dev/urandom").unwrap().read_exact(&mut random).unwrap();
            let path = std::env::temp_dir().join(format!("lumina-folder-qa-{}", digest(&random)));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn root(&self, name: &str) -> PathBuf {
            let path = self.0.join(name);
            fs::create_dir(&path).unwrap();
            path
        }
        fn db(&self, name: &str) -> Connection {
            store::open_store(&self.0.join(format!("{name}.sqlite"))).unwrap()
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    fn todo(id: &str, ts: i64, deleted: bool) -> TodoItem {
        TodoItem { id: id.into(), title: format!("{id}-{ts}"), note: String::new(),
            date_key: "2026-01-01".into(), start_min: None, end_min: None, scene: "writing".into(),
            done: false, completed_at: None, created_at: 1, updated_at: ts, deleted }
    }

    fn legacy(path: &Path, todos: Vec<TodoItem>) -> Vec<u8> {
        let body = serde_json::to_vec(&serde_json::json!({
            "app": "LuminaDesk", "schemaVersion": 2, "syncedAt": 100, "deviceId": "legacy-fixture",
            "excludesVideoData": true, "todos": todos, "sessions": []
        })).unwrap();
        fs::write(path, &body).unwrap();
        body
    }

    fn run(root: &Path, db: &mut Connection, mode: Mode) -> Result<SyncResult, String> {
        sync(root, db, EnvironmentKind::Production, mode, &|| Ok(()))
    }

    fn copy_artifacts(source: &Path, target: &Path) {
        fs::create_dir_all(target.join(NAMESPACE)).unwrap();
        for entry in fs::read_dir(source.join(NAMESPACE)).unwrap() {
            let entry = entry.unwrap();
            let name = entry.file_name();
            if artifact_name(name.to_str().unwrap()).unwrap().is_none() { continue; }
            let destination = target.join(NAMESPACE).join(name);
            let raw = fs::read(entry.path()).unwrap();
            if destination.exists() { assert_eq!(fs::read(destination).unwrap(), raw); }
            else { fs::write(destination, raw).unwrap(); }
        }
    }

    fn rows(db: &Connection) -> Vec<(String, bool, i64)> {
        let mut result: Vec<_> = store::list_todos(db, true).unwrap()
            .into_iter().map(|todo| (todo.id, todo.deleted, todo.updated_at)).collect();
        result.sort();
        result
    }

    #[test]
    fn migration_is_explicit_imports_old_conflicts_and_never_reimports_overwrites() {
        let sandbox = Scratch::new();
        let root = sandbox.root("shared");
        let main = root.join("luminadesk-sync.json");
        let original = legacy(&main, vec![todo("seeded", 1, false)]);
        let old_copy = root.join("luminadesk-sync (old-device conflicted copy).json");
        let original_copy = legacy(&old_copy, vec![todo("from-copy", 2, false)]);
        let mut a = sandbox.db("a");
        assert!(run(&root, &mut a, Mode::Sync).unwrap_err().contains("未迁移"));
        assert!(rows(&a).is_empty());
        assert!(!root.join(NAMESPACE).exists());
        run(&root, &mut a, Mode::Migrate).unwrap();
        assert_eq!(rows(&a), vec![("from-copy".into(), false, 2), ("seeded".into(), false, 1)]);
        assert_eq!(fs::read(&main).unwrap(), original);
        assert_eq!(fs::read(&old_copy).unwrap(), original_copy);

        let changed = legacy(&main, vec![todo("late-old-write", 200, false), todo("seeded", 201, true)]);
        let mut fresh = sandbox.db("fresh");
        let success = run(&root, &mut fresh, Mode::Sync).unwrap();
        assert!(success.message.contains("未导入"));
        assert_eq!(rows(&fresh), rows(&a));
        // Even if the button is clicked again, an existing seed is never rebuilt.
        run(&root, &mut a, Mode::Migrate).unwrap();
        assert_eq!(rows(&fresh), rows(&a));
        assert_eq!(fs::read(&main).unwrap(), changed);
    }

    #[test]
    fn independently_replicated_peers_keep_both_writes_and_sticky_tombstones() {
        let sandbox = Scratch::new();
        let initial = sandbox.root("initial");
        let one = sandbox.root("peer-one");
        let two = sandbox.root("peer-two");
        let merged_first = sandbox.root("merged-first");
        let merged_second = sandbox.root("merged-second");
        let mut bootstrap = sandbox.db("bootstrap");
        store::upsert_todo(&bootstrap, &todo("deleted", 5, false)).unwrap();
        run(&initial, &mut bootstrap, Mode::Migrate).unwrap();
        copy_artifacts(&initial, &one);
        copy_artifacts(&initial, &two);

        let mut a = sandbox.db("one");
        let mut b = sandbox.db("two");
        run(&one, &mut a, Mode::Sync).unwrap();
        run(&two, &mut b, Mode::Sync).unwrap();
        store::upsert_todo(&a, &todo("one", 70, false)).unwrap();
        store::upsert_todo(&a, &todo("deleted", 50, true)).unwrap();
        store::upsert_todo(&b, &todo("two", 60, false)).unwrap();
        store::upsert_todo(&b, &todo("deleted", 900, false)).unwrap();
        run(&one, &mut a, Mode::Sync).unwrap();
        run(&two, &mut b, Mode::Sync).unwrap();
        // The disconnected peers have not read each other's write.
        assert!(!rows(&a).iter().any(|(id, _, _)| id == "two"));
        assert!(!rows(&b).iter().any(|(id, _, _)| id == "one"));
        copy_artifacts(&one, &merged_first);
        copy_artifacts(&two, &merged_first);
        copy_artifacts(&two, &merged_second);
        copy_artifacts(&one, &merged_second);
        let mut fresh_a = sandbox.db("fresh-a");
        let mut fresh_b = sandbox.db("fresh-b");
        run(&merged_first, &mut fresh_a, Mode::Sync).unwrap();
        run(&merged_second, &mut fresh_b, Mode::Sync).unwrap();
        let expected = vec![("deleted".into(), true, 50), ("one".into(), false, 70), ("two".into(), false, 60)];
        assert_eq!(rows(&fresh_a), expected);
        assert_eq!(rows(&fresh_b), expected);
        let count = fs::read_dir(merged_first.join(NAMESPACE)).unwrap().count();
        run(&merged_first, &mut fresh_a, Mode::Sync).unwrap();
        assert_eq!(fs::read_dir(merged_first.join(NAMESPACE)).unwrap().count(), count,
            "a sync with no data changes must not publish another artifact");
    }

    #[test]
    fn partial_replicas_and_corrupt_artifacts_fail_closed_without_a_second_import() {
        let sandbox = Scratch::new();
        let root = sandbox.root("root");
        let mut a = sandbox.db("a");
        run(&root, &mut a, Mode::Migrate).unwrap();
        let dir = root.join(NAMESPACE);
        fs::write(dir.join(".pending-interrupted"), b"{").unwrap();
        store::upsert_todo(&a, &todo("known", 10, false)).unwrap();
        assert!(run(&root, &mut a, Mode::Sync).is_ok());
        assert_eq!(fs::read(dir.join(".pending-interrupted")).unwrap(), b"{");

        let seed = fs::read_dir(&dir).unwrap().map(Result::unwrap)
            .find(|e| e.file_name().to_string_lossy().starts_with("seed-")).unwrap();
        let retained_seed = sandbox.0.join("saved-seed.json");
        fs::rename(seed.path(), &retained_seed).unwrap();  // fixture models out-of-order download
        let mut fresh = sandbox.db("fresh");
        assert!(run(&root, &mut fresh, Mode::Migrate).unwrap_err().contains("尚未下载"));
        let empty_replica = sandbox.root("empty-replica");
        let marker_db_key = format!("dropbox-folder-v2:production:{}", digest(empty_replica.as_os_str().as_bytes()));
        store::set_kv(&a, &marker_db_key, "previously-migrated").unwrap();
        assert!(run(&empty_replica, &mut a, Mode::Migrate).unwrap_err().contains("缺失或不同"));
        fs::rename(&retained_seed, seed.path()).unwrap();

        let path = dir.join(format!("state-{}.json", digest(b"valid-name")));
        fs::write(&path, b"{ partial replication").unwrap();
        assert!(run(&root, &mut fresh, Mode::Sync).unwrap_err().contains("校验失败"));
        assert!(rows(&fresh).is_empty());
        assert_eq!(fs::read(&path).unwrap(), b"{ partial replication");
    }

    #[test]
    fn deleting_the_seed_during_sync_prevents_publication_and_rolls_back_local_merge() {
        let sandbox = Scratch::new();
        let root = sandbox.root("root");
        let mut first = sandbox.db("first");
        store::upsert_todo(&first, &todo("seeded", 10, false)).unwrap();
        run(&root, &mut first, Mode::Migrate).unwrap();
        let dir = root.join(NAMESPACE);
        let marker = fs::read_dir(&dir).unwrap().map(Result::unwrap)
            .find(|entry| entry.file_name().to_string_lossy().starts_with("seed-")).unwrap().path();
        let calls = std::cell::Cell::new(0);
        let check = || {
            calls.set(calls.get() + 1);
            if calls.get() == 3 {
                fs::rename(&marker, sandbox.0.join("seed-is-not-replicated")).unwrap();
            }
            Ok(())
        };
        let mut fresh = sandbox.db("fresh");
        let error = sync(&root, &mut fresh, EnvironmentKind::Production, Mode::Sync, &check).unwrap_err();
        assert!(error.contains("同步期间消失或变更"));
        assert!(rows(&fresh).is_empty());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
    }

    #[test]
    fn conflicting_seeds_symlinks_malformed_legacy_and_limits_are_rejected() {
        let sandbox = Scratch::new();
        let broken = sandbox.root("legacy-broken");
        let path = broken.join("luminadesk-sync.json");
        fs::write(&path, b"not json").unwrap();
        let mut a = sandbox.db("a");
        assert!(run(&broken, &mut a, Mode::Migrate).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"not json");
        assert!(!broken.join(NAMESPACE).exists());
        let one = sandbox.root("one");
        let two = sandbox.root("two");
        run(&one, &mut a, Mode::Migrate).unwrap();
        let mut b = sandbox.db("b");
        store::upsert_todo(&b, &todo("unique", 100, false)).unwrap();
        run(&two, &mut b, Mode::Migrate).unwrap();
        copy_artifacts(&two, &one);
        assert!(run(&one, &mut a, Mode::Sync).unwrap_err().contains("多个独立"));
        let alias = sandbox.root("alias");
        std::os::unix::fs::symlink(one.join(NAMESPACE), alias.join(NAMESPACE)).unwrap();
        assert!(run(&alias, &mut a, Mode::Migrate).unwrap_err().contains("符号链接"));

        let limited = sandbox.root("limit");
        let view = Directory { count: MAX_FILES, ..Directory::default() };
        assert!(publish(&limited, "unused.json", b"payload", &view).unwrap_err().contains("上限"));
        assert_eq!(fs::read_dir(&limited).unwrap().count(), 0);
    }
}
