use crate::{compute_session_tag, store, FinishedSessionPayload, SessionMeta, Summary};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Record {
    pub version: u64,
    pub started_at: u64,
    pub updated_at: u64,
    #[serde(default)]
    pub session_id: Option<String>,
    pub meta: SessionMeta,
    pub summary: Summary,
    #[serde(default)]
    pub finishing: bool,
    #[serde(default)]
    pub posture_score: u64,
    #[serde(default)]
    pub posture_alerts: u64,
    #[serde(default)]
    pub orbit_distance: f64,
    #[serde(default = "default_interval")]
    pub interval: i64,
}

fn default_interval() -> i64 {
    30
}

impl Record {
    pub fn id(&self) -> String {
        // Version 1 snapshots had no id; the fallback is stable over every retry.
        self.session_id
            .clone()
            .unwrap_or_else(|| format!("recovered-{}", self.started_at))
    }

    pub fn recoverable(&self) -> bool {
        self.finishing || self.summary.snapshot.elapsed_sec > 0
    }
}

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join("session-recovery.json")
}

pub(crate) fn write(data_dir: &Path, record: &Record) -> io::Result<()> {
    let tmp = data_dir.join(".session-recovery.tmp");
    let mut file = File::create(&tmp)?;
    serde_json::to_writer(&mut file, record)?;
    file.flush()?;
    file.sync_all()?;
    fs::rename(tmp, path(data_dir))?;
    File::open(data_dir)?.sync_all()
}

pub(crate) fn read(data_dir: &Path) -> Result<Option<Record>, String> {
    let text = match fs::read_to_string(path(data_dir)) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("读取专注恢复快照失败：{error}")),
    };
    let record: Record = serde_json::from_str(&text)
        .map_err(|error| format!("专注恢复快照无法读取：{error}"))?;
    if !matches!(record.version, 1 | 2) {
        return Err("当前版本不能读取此专注恢复快照".into());
    }
    Ok(Some(record))
}

pub(crate) fn clear(data_dir: &Path) -> io::Result<()> {
    match fs::remove_file(path(data_dir)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

pub(crate) fn committed(connection: &Connection, id: &str) -> Result<bool, String> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())
}

pub(crate) fn commit(
    connection: &mut Connection,
    data_dir: &Path,
    record: &Record,
) -> Result<(FinishedSessionPayload, bool), String> {
    let id = record.id();
    let (date_key, start) = store::local_date_and_clock(connection, record.started_at as i64)?;
    let summary = &record.summary;
    let elapsed_sec = summary.snapshot.elapsed_sec;
    let planned_sec = if record.meta.planned_sec == 0 {
        elapsed_sec.max(60)
    } else {
        record.meta.planned_sec
    };
    let minutes = summary.minutes.max(1);
    let session = store::Session {
        id,
        date_key,
        start,
        started_at: Some(record.started_at as i64),
        minutes: minutes as i64,
        planned: ((planned_sec as f64 / 60.0).round() as i64).max(1),
        scene: record.meta.scene.clone(),
        net_input: summary.net_input as i64,
        delete_rate: summary.delete_rate,
        kpm: summary.snapshot.kpm as i64,
        cpm: summary.snapshot.cpm as i64,
        posture: record.posture_score as i64,
        tag: compute_session_tag(minutes, summary.delete_rate, &summary.curve),
        curve: summary.curve.clone(),
        timelapse_path: None,
        timelapse_frames: 0,
        timelapse_interval: record.interval,
        orbit_distance: record.orbit_distance,
        updated_at: store::now_millis(),
    };
    // A stale snapshot may remain if the process exited just after COMMIT,
    // or if cleanup genuinely failed. Never update the more complete row.
    let transaction = connection
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let inserted = !committed(&transaction, &session.id)?;
    if inserted {
        store::save_session(&transaction, &session)?;
    }
    transaction.commit().map_err(|error| error.to_string())?;
    if let Err(error) = clear(data_dir) {
        eprintln!("Unable to remove a committed session checkpoint: {error}");
    }
    Ok((
        FinishedSessionPayload {
            session,
            elapsed_sec,
            planned_sec,
            scene: record.meta.scene.clone(),
            net_input: summary.net_input,
            delete_rate: summary.delete_rate,
            kpm: summary.snapshot.kpm,
            cpm: summary.snapshot.cpm,
            curve: summary.curve.clone(),
            posture_score: record.posture_score,
            posture_alerts: record.posture_alerts,
            orbit_distance: record.orbit_distance,
        },
        inserted,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!("lumina-recovery-{}-{stamp}", std::process::id()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn sample() -> Record {
        let mut telemetry = crate::Telemetry::new();
        telemetry.start();
        Record {
            version: 2,
            started_at: 1_765_242_000_000,
            updated_at: 1_765_242_060_000,
            session_id: Some("test-session".into()),
            meta: SessionMeta::default(),
            summary: telemetry.build_summary(),
            finishing: true,
            posture_score: 85,
            posture_alerts: 1,
            orbit_distance: 12.0,
            interval: 30,
        }
    }

    #[test]
    fn rejected_write_keeps_recovery_for_retry_after_restart() {
        let dir = TempDir::new();
        let db = dir.0.join("test.sqlite");
        let mut connection = store::open_store(&db).unwrap();
        let record = sample();
        write(&dir.0, &record).unwrap();
        connection
            .execute_batch("CREATE TEMP TRIGGER fail_save BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'test write failure'); END;")
            .unwrap();
        assert!(commit(&mut connection, &dir.0, &record).is_err());
        assert!(store::list_sessions(&connection).unwrap().is_empty());
        drop(connection);
        let checkpoint = read(&dir.0).unwrap().unwrap();
        assert!(checkpoint.recoverable());
        assert_eq!(checkpoint.id(), record.id());
        let mut connection = store::open_store(&db).unwrap();
        let (payload, inserted) = commit(&mut connection, &dir.0, &checkpoint).unwrap();
        assert!(inserted);
        assert_eq!(payload.session.id, record.id());
        assert_eq!(store::list_sessions(&connection).unwrap().len(), 1);
        assert!(read(&dir.0).unwrap().is_none());
    }

    #[test]
    fn stale_snapshot_retry_does_not_overwrite_a_committed_session() {
        let dir = TempDir::new();
        let mut connection = store::open_store(&dir.0.join("test.sqlite")).unwrap();
        let record = sample();
        assert!(commit(&mut connection, &dir.0, &record).unwrap().1);
        let mut stale = record.clone();
        stale.posture_score = 0;
        stale.orbit_distance = 0.0;
        write(&dir.0, &stale).unwrap();
        let checkpoint = read(&dir.0).unwrap().unwrap();
        assert!(!commit(&mut connection, &dir.0, &checkpoint).unwrap().1);
        let sessions = store::list_sessions(&connection).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].posture, record.posture_score as i64);
        assert_eq!(sessions[0].orbit_distance, record.orbit_distance);
        assert!(read(&dir.0).unwrap().is_none());
    }

    #[test]
    fn old_snapshot_keeps_stable_identity_and_has_no_age_limit() {
        let dir = TempDir::new();
        let record = sample();
        let mut legacy = serde_json::to_value(record).unwrap();
        let fields = legacy.as_object_mut().unwrap();
        fields.retain(|name, _| matches!(name.as_str(), "version" | "startedAt" | "updatedAt" | "meta" | "summary"));
        fields.insert("version".into(), 1.into());
        legacy["summary"]["elapsedSec"] = 120.into();
        fs::write(path(&dir.0), legacy.to_string()).unwrap();
        let checkpoint = read(&dir.0).unwrap().unwrap();
        assert!(checkpoint.recoverable());
        assert_eq!(checkpoint.id(), format!("recovered-{}", checkpoint.started_at));
        assert_eq!(checkpoint.interval, 30);
    }

    #[test]
    fn failed_checkpoint_replacement_leaves_old_file_readable() {
        let dir = TempDir::new();
        let record = sample();
        write(&dir.0, &record).unwrap();
        fs::create_dir(dir.0.join(".session-recovery.tmp")).unwrap();
        let mut next = record.clone();
        next.summary.net_input = 900;
        assert!(write(&dir.0, &next).is_err());
        assert_eq!(read(&dir.0).unwrap().unwrap().summary.net_input, record.summary.net_input);
    }
}
