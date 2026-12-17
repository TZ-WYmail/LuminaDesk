use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::Path;

const SCHEMA_VERSION: i64 = 3;

fn default_interval() -> i64 {
    30
}

fn default_scene() -> String {
    "writing".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub date_key: String,
    pub start: String,
    #[serde(default)]
    pub started_at: Option<i64>,
    pub minutes: i64,
    pub planned: i64,
    pub scene: String,
    pub net_input: i64,
    pub delete_rate: f64,
    pub kpm: i64,
    pub cpm: i64,
    pub posture: i64,
    pub tag: String,
    #[serde(default)]
    pub curve: Vec<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timelapse_path: Option<String>,
    #[serde(default)]
    pub timelapse_frames: i64,
    #[serde(default = "default_interval")]
    pub timelapse_interval: i64,
    #[serde(default)]
    pub orbit_distance: f64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub note: String,
    pub date_key: String,
    #[serde(default)]
    pub start_min: Option<i64>,
    #[serde(default)]
    pub end_min: Option<i64>,
    #[serde(default = "default_scene")]
    pub scene: String,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub deleted: bool,
}

const CREATE_TODOS_SQL: &str = "
CREATE TABLE IF NOT EXISTS todos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    date_key TEXT NOT NULL,
    start_min INTEGER,
    end_min INTEGER,
    scene TEXT NOT NULL DEFAULT 'writing',
    done INTEGER NOT NULL DEFAULT 0,
    completed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_todos_date ON todos(date_key);
";

const CREATE_APP_KV_SQL: &str = "
CREATE TABLE IF NOT EXISTS app_kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0
);
";

pub fn open_store(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut connection = Connection::open(path).map_err(|error| error.to_string())?;
    let migration = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;
    let version: i64 = migration
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|error| error.to_string())?;

    if !(0..=SCHEMA_VERSION).contains(&version) {
        return Err(format!("Unsupported database schema version {version}"));
    }

    migration
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                date_key TEXT NOT NULL,
                start_clock TEXT NOT NULL,
                started_at INTEGER NOT NULL,
                minutes INTEGER NOT NULL,
                planned INTEGER NOT NULL,
                scene TEXT NOT NULL,
                net_input INTEGER NOT NULL,
                delete_rate REAL NOT NULL,
                kpm INTEGER NOT NULL,
                cpm INTEGER NOT NULL,
                posture INTEGER NOT NULL,
                tag TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date_key);",
        )
        .map_err(|error| error.to_string())?;

    // Older installations can have a sessions table without a version, and
    // 1.5.0 could mark that table as v2 without adding the new columns.
    let columns = {
        let mut statement = migration
            .prepare("PRAGMA table_info(sessions)")
            .map_err(|error| error.to_string())?;
        let names = statement
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| error.to_string())?;
        names
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?
    };

    for (name, definition) in [
        ("curve_json", "TEXT NOT NULL DEFAULT '[]'"),
        ("timelapse_path", "TEXT"),
        ("timelapse_frames", "INTEGER NOT NULL DEFAULT 0"),
        ("timelapse_interval", "INTEGER NOT NULL DEFAULT 30"),
        ("orbit_distance", "REAL NOT NULL DEFAULT 0.0"),
        ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !columns.iter().any(|column| column == name) {
            migration
                .execute_batch(&format!("ALTER TABLE sessions ADD COLUMN {name} {definition}"))
                .map_err(|error| format!("Could not migrate sessions.{name}: {error}"))?;
        }
    }

    migration
        .execute("UPDATE sessions SET updated_at = started_at WHERE updated_at = 0", [])
        .map_err(|error| error.to_string())?;
    migration
        .execute_batch(CREATE_TODOS_SQL)
        .map_err(|error| error.to_string())?;
    migration
        .execute_batch(CREATE_APP_KV_SQL)
        .map_err(|error| error.to_string())?;
    if version < SCHEMA_VERSION {
        migration
            .pragma_update(None, "user_version", SCHEMA_VERSION)
            .map_err(|error| error.to_string())?;
    }

    migration.commit().map_err(|error| error.to_string())?;
    Ok(connection)
}

pub fn local_date_and_clock(
    connection: &Connection,
    timestamp_ms: i64,
) -> Result<(String, String), String> {
    connection
        .query_row(
            "SELECT strftime('%Y-%m-%d', ?1 / 1000.0, 'unixepoch', 'localtime'),
                    strftime('%H:%M', ?1 / 1000.0, 'unixepoch', 'localtime')",
            params![timestamp_ms],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .map_err(|error| error.to_string())
}

pub fn list_sessions(connection: &Connection) -> Result<Vec<Session>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, date_key, start_clock, started_at, minutes, planned, scene,
                    net_input, delete_rate, kpm, cpm, posture, tag,
                    curve_json, timelapse_path, timelapse_frames, timelapse_interval,
                    orbit_distance, updated_at
             FROM sessions ORDER BY started_at ASC",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            let curve_raw: String = row.get::<_, Option<String>>(13)?.unwrap_or_default();
            let curve: Vec<f64> = serde_json::from_str(&curve_raw).unwrap_or_default();
            let raw_path: Option<String> = row.get(14)?;
            let valid_path = raw_path.filter(|p| !p.is_empty() && Path::new(p).exists());
            let started_at_val: i64 = row.get(3)?;
            let updated_val: i64 = row.get::<_, Option<i64>>(18)?.unwrap_or(started_at_val);
            Ok(Session {
                id: row.get(0)?,
                date_key: row.get(1)?,
                start: row.get(2)?,
                started_at: Some(started_at_val),
                minutes: row.get(4)?,
                planned: row.get(5)?,
                scene: row.get(6)?,
                net_input: row.get(7)?,
                delete_rate: row.get(8)?,
                kpm: row.get(9)?,
                cpm: row.get(10)?,
                posture: row.get(11)?,
                tag: row.get(12)?,
                curve,
                timelapse_path: valid_path,
                timelapse_frames: row.get::<_, Option<i64>>(15)?.unwrap_or(0),
                timelapse_interval: row.get::<_, Option<i64>>(16)?.unwrap_or(30),
                orbit_distance: row.get::<_, Option<f64>>(17)?.unwrap_or(0.0),
                updated_at: if updated_val > 0 { updated_val } else { started_at_val },
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

pub fn save_session(connection: &Connection, session: &Session) -> Result<(), String> {
    let now = now_millis();
    let started_at = session
        .started_at
        .filter(|value| *value > 0)
        .or_else(|| {
            let datetime = format!("{} {}:00", session.date_key, session.start);
            connection
                .query_row(
                    "SELECT CAST(strftime('%s', ?1, 'utc') AS INTEGER) * 1000",
                    params![datetime],
                    |row| row.get::<_, Option<i64>>(0),
                )
                .ok()
                .flatten()
        })
        .unwrap_or(now);

    let updated_at = if session.updated_at > 0 {
        session.updated_at
    } else {
        now
    };
    let curve_json = serde_json::to_string(&session.curve).unwrap_or_else(|_| "[]".into());
    let interval = if session.timelapse_interval > 0 {
        session.timelapse_interval
    } else {
        30
    };

    connection
        .execute(
            "INSERT INTO sessions
                (id, date_key, start_clock, started_at, minutes, planned, scene,
                 net_input, delete_rate, kpm, cpm, posture, tag,
                 curve_json, timelapse_path, timelapse_frames, timelapse_interval,
                 orbit_distance, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
             ON CONFLICT(id) DO UPDATE SET
                date_key=excluded.date_key,
                start_clock=excluded.start_clock,
                minutes=excluded.minutes,
                planned=excluded.planned,
                scene=excluded.scene,
                net_input=excluded.net_input,
                delete_rate=excluded.delete_rate,
                kpm=excluded.kpm,
                cpm=excluded.cpm,
                posture=excluded.posture,
                tag=excluded.tag,
                curve_json=CASE
                    WHEN excluded.curve_json != '[]' THEN excluded.curve_json
                    ELSE sessions.curve_json
                END,
                timelapse_path=COALESCE(excluded.timelapse_path, sessions.timelapse_path),
                timelapse_frames=CASE
                    WHEN excluded.timelapse_frames > 0 THEN excluded.timelapse_frames
                    ELSE sessions.timelapse_frames
                END,
                timelapse_interval=CASE
                    WHEN excluded.timelapse_interval > 0 THEN excluded.timelapse_interval
                    ELSE sessions.timelapse_interval
                END,
                orbit_distance=MAX(sessions.orbit_distance, excluded.orbit_distance),
                updated_at=MAX(sessions.updated_at, excluded.updated_at)",
            params![
                &session.id,
                &session.date_key,
                &session.start,
                started_at,
                session.minutes,
                session.planned,
                &session.scene,
                session.net_input,
                session.delete_rate,
                session.kpm,
                session.cpm,
                session.posture,
                &session.tag,
                &curve_json,
                &session.timelapse_path,
                session.timelapse_frames,
                interval,
                session.orbit_distance,
                updated_at,
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn attach_session_timelapse(
    connection: &Connection,
    session_id: &str,
    video_path: &str,
    frames: i64,
    interval: i64,
) -> Result<(), String> {
    connection
        .execute(
            "UPDATE sessions
             SET timelapse_path = ?2,
                 timelapse_frames = ?3,
                 timelapse_interval = ?4,
                 updated_at = ?5
             WHERE id = ?1",
            params![session_id, video_path, frames, interval, now_millis()],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn clear_session_timelapse(connection: &Connection, session_id: &str) -> Result<Option<String>, String> {
    let existing: Option<String> = connection
        .query_row(
            "SELECT timelapse_path FROM sessions WHERE id = ?1",
            params![session_id],
            |row| row.get(0),
        )
        .ok()
        .flatten();
    connection
        .execute(
            "UPDATE sessions SET timelapse_path = NULL WHERE id = ?1",
            params![session_id],
        )
        .map_err(|error| error.to_string())?;
    Ok(existing)
}

pub fn list_todos(connection: &Connection, include_deleted: bool) -> Result<Vec<TodoItem>, String> {
    let sql = if include_deleted {
        "SELECT id, title, note, date_key, start_min, end_min, scene,
                done, completed_at, created_at, updated_at, deleted
         FROM todos
         ORDER BY date_key ASC, COALESCE(start_min, 9999) ASC, created_at ASC"
    } else {
        "SELECT id, title, note, date_key, start_min, end_min, scene,
                done, completed_at, created_at, updated_at, deleted
         FROM todos
         WHERE deleted = 0
         ORDER BY date_key ASC, done ASC, COALESCE(start_min, 9999) ASC, created_at ASC"
    };
    let mut statement = connection.prepare(sql).map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(TodoItem {
                id: row.get(0)?,
                title: row.get(1)?,
                note: row.get::<_, Option<String>>(2)?.unwrap_or_default(),
                date_key: row.get(3)?,
                start_min: row.get(4)?,
                end_min: row.get(5)?,
                scene: row.get::<_, Option<String>>(6)?.unwrap_or_else(default_scene),
                done: row.get::<_, i64>(7)? != 0,
                completed_at: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
                deleted: row.get::<_, i64>(11)? != 0,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

pub fn upsert_todo(connection: &Connection, input: &TodoItem) -> Result<TodoItem, String> {
    let now = now_millis();
    let title = input.title.trim();
    if title.is_empty() {
        return Err("待办标题不能为空".into());
    }
    let id = if input.id.trim().is_empty() {
        format!("todo-{now}")
    } else {
        input.id.trim().to_string()
    };
    let created_at = if input.created_at > 0 {
        input.created_at
    } else {
        now
    };
    let updated_at = if input.updated_at > 0 {
        input.updated_at
    } else {
        now
    };
    let (start_min, end_min) = match (input.start_min, input.end_min) {
        (Some(s), Some(e)) => {
            let cs = s.clamp(0, 1425);
            let ce = e.clamp(cs + 15, 1440);
            (Some(cs), Some(ce))
        }
        _ => (None, None),
    };
    let scene = if matches!(input.scene.as_str(), "writing" | "reading" | "paper") {
        input.scene.clone()
    } else {
        "writing".into()
    };
    let completed_at = if input.done {
        Some(input.completed_at.unwrap_or(now))
    } else {
        None
    };

    let item = TodoItem {
        id,
        title: title.to_string(),
        note: input.note.trim().to_string(),
        date_key: input.date_key.trim().to_string(),
        start_min,
        end_min,
        scene,
        done: input.done,
        completed_at,
        created_at,
        updated_at,
        deleted: input.deleted,
    };

    connection
        .execute(
            "INSERT INTO todos
                (id, title, note, date_key, start_min, end_min, scene,
                 done, completed_at, created_at, updated_at, deleted)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
                title=excluded.title,
                note=excluded.note,
                date_key=excluded.date_key,
                start_min=excluded.start_min,
                end_min=excluded.end_min,
                scene=excluded.scene,
                done=excluded.done,
                completed_at=excluded.completed_at,
                updated_at=excluded.updated_at,
                deleted=excluded.deleted",
            params![
                &item.id,
                &item.title,
                &item.note,
                &item.date_key,
                item.start_min,
                item.end_min,
                &item.scene,
                i64::from(item.done),
                item.completed_at,
                item.created_at,
                item.updated_at,
                i64::from(item.deleted),
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(item)
}

pub fn delete_todo(connection: &Connection, id: &str) -> Result<bool, String> {
    let now = now_millis();
    let changed = connection
        .execute(
            "UPDATE todos SET deleted = 1, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
        .map_err(|error| error.to_string())?;
    Ok(changed > 0)
}

pub fn merge_sync_data(
    connection: &mut Connection,
    remote_sessions: &[Session],
    remote_todos: &[TodoItem],
) -> Result<(usize, usize), String> {
    let tx = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|error| error.to_string())?;

    let mut session_changes = 0usize;
    for remote in remote_sessions {
        let local_updated: Option<i64> = tx
            .query_row(
                "SELECT updated_at FROM sessions WHERE id = ?1",
                params![&remote.id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| error.to_string())?;

        let should_apply = match local_updated {
            None => true,
            Some(local_ts) => remote.updated_at > local_ts,
        };

        if should_apply {
            // Never import remote timelapse_path (video files are strictly local-only).
            let mut sanitized = remote.clone();
            sanitized.timelapse_path = None;
            save_session(&tx, &sanitized)?;
            session_changes += 1;
        }
    }

    let mut todo_changes = 0usize;
    for remote in remote_todos {
        if remote.title.trim().is_empty() || remote.id.trim().is_empty() {
            continue;
        }
        let local_status: Option<(i64, bool)> = tx
            .query_row(
                "SELECT updated_at, deleted FROM todos WHERE id = ?1",
                params![remote.id.trim()],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|error| error.to_string())?;
        let should_apply = match local_status {
            None => true,
            Some((local_ts, deleted)) => remote.updated_at > local_ts
                || (remote.updated_at == local_ts && remote.deleted && !deleted),
        };
        if should_apply {
            upsert_todo(&tx, remote)?;
            todo_changes += 1;
        }
    }

    tx.commit().map_err(|error| error.to_string())?;
    Ok((session_changes, todo_changes))
}

pub fn get_kv(connection: &Connection, key: &str) -> Result<Option<String>, String> {
    match connection.query_row(
        "SELECT value FROM app_kv WHERE key = ?1",
        params![key],
        |row| row.get::<_, String>(0),
    ) {
        Ok(value) => Ok(Some(value)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub fn set_kv(connection: &Connection, key: &str, value: &str) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO app_kv (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at",
            params![key, value, now_millis()],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn delete_kv(connection: &Connection, key: &str) -> Result<(), String> {
    connection
        .execute("DELETE FROM app_kv WHERE key = ?1", params![key])
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEGACY_SESSIONS_SQL: &str = "CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            date_key TEXT NOT NULL,
            start_clock TEXT NOT NULL,
            started_at INTEGER NOT NULL,
            minutes INTEGER NOT NULL,
            planned INTEGER NOT NULL,
            scene TEXT NOT NULL,
            net_input INTEGER NOT NULL,
            delete_rate REAL NOT NULL,
            kpm INTEGER NOT NULL,
            cpm INTEGER NOT NULL,
            posture INTEGER NOT NULL,
            tag TEXT NOT NULL
        );
        INSERT INTO sessions VALUES (
            's-v1', '2026-12-09', '09:00', 1765242000000, 25, 25, 'writing',
            520, 0.05, 110, 22, 0, '稳定输出型'
        );";

    #[test]
    fn repairs_unversioned_and_incomplete_v2_databases() {
        let dir = std::env::temp_dir().join(format!("lumina-store-repair-{}", now_millis()));
        std::fs::create_dir_all(&dir).unwrap();
        for version in [0, 2] {
            let path = dir.join(format!("v{version}.sqlite"));
            {
                let conn = Connection::open(&path).unwrap();
                conn.execute_batch(LEGACY_SESSIONS_SQL).unwrap();
                conn.pragma_update(None, "user_version", version).unwrap();
                if version == 2 {
                    conn.execute_batch(
                        "ALTER TABLE sessions ADD COLUMN curve_json TEXT NOT NULL DEFAULT '[]';
                         UPDATE sessions SET curve_json = '[12.0,23.0]';",
                    )
                    .unwrap();
                }
            }

            let conn = open_store(&path).unwrap();
            let mut sessions = list_sessions(&conn).unwrap();
            assert_eq!(sessions.len(), 1);
            let mut session = sessions.pop().unwrap();
            assert_eq!(session.net_input, 520);
            assert_eq!(session.updated_at, session.started_at.unwrap());
            assert_eq!(session.timelapse_interval, 30);
            let expected_curve = if version == 2 { vec![12.0, 23.0] } else { vec![] };
            assert_eq!(session.curve, expected_curve);

            session.id = "new-session".into();
            save_session(&conn, &session).unwrap();
            drop(conn);

            let conn = open_store(&path).unwrap();
            let sessions = list_sessions(&conn).unwrap();
            assert_eq!(sessions.len(), 2);
            assert!(sessions.iter().all(|session| session.curve == expected_curve));
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn migrate_v1_and_preserve_local_timelapse_on_sync() {
        let dir = std::env::temp_dir().join(format!("lumina-store-test-{}", now_millis()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("test.sqlite");
        let dummy_video = dir.join("clip.mp4");
        std::fs::write(&dummy_video, b"mp4data").unwrap();

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(LEGACY_SESSIONS_SQL).unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }

        let mut conn = open_store(&db_path).expect("migrate v1 -> v2");
        attach_session_timelapse(
            &conn,
            "s-v1",
            dummy_video.to_str().unwrap(),
            50,
            30,
        )
        .unwrap();

        // Incoming remote sync has newer updated_at and curve, but no video path
        let remote_session = Session {
            id: "s-v1".into(),
            date_key: "2026-12-09".into(),
            start: "09:00".into(),
            started_at: Some(1765242000000),
            minutes: 25,
            planned: 25,
            scene: "writing".into(),
            net_input: 540,
            delete_rate: 0.05,
            kpm: 112,
            cpm: 22,
            posture: 0,
            tag: "稳定输出型".into(),
            curve: vec![95.0, 112.0, 120.0],
            timelapse_path: Some("/remote/evil.mp4".into()),
            timelapse_frames: 50,
            timelapse_interval: 30,
            orbit_distance: 14.2,
            updated_at: now_millis() + 5000,
        };
        let remote_todo = TodoItem {
            id: "t-1".into(),
            title: "阅读第 4 章论文".into(),
            note: "重点做批注".into(),
            date_key: "2026-12-09".into(),
            start_min: Some(540),
            end_min: Some(630),
            scene: "reading".into(),
            done: false,
            completed_at: None,
            created_at: 1000,
            updated_at: 2000,
            deleted: false,
        };

        let (sc, tc) = merge_sync_data(&mut conn, &[remote_session], &[remote_todo]).unwrap();
        assert_eq!(sc, 1);
        assert_eq!(tc, 1);

        let sessions = list_sessions(&conn).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].curve, vec![95.0, 112.0, 120.0]);
        assert_eq!(
            sessions[0].timelapse_path.as_deref(),
            dummy_video.to_str(),
            "local timelapse video path must be preserved and remote video path stripped"
        );

        let todos = list_todos(&conn, false).unwrap();
        assert_eq!(todos.len(), 1);
        assert_eq!(todos[0].start_min, Some(540));
        delete_todo(&conn, "t-1").unwrap();
        assert!(list_todos(&conn, false).unwrap().is_empty());
        assert_eq!(list_todos(&conn, true).unwrap().len(), 1);

        assert_eq!(get_kv(&conn, "posture_baseline").unwrap(), None);
        set_kv(&conn, "posture_baseline", r#"{"noseY":0.42}"#).unwrap();
        assert_eq!(
            get_kv(&conn, "posture_baseline").unwrap().as_deref(),
            Some(r#"{"noseY":0.42}"#)
        );
        delete_kv(&conn, "posture_baseline").unwrap();
        assert_eq!(get_kv(&conn, "posture_baseline").unwrap(), None);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
