use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::Path;

const SCHEMA_VERSION: i64 = 1;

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
}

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
    match version {
        0 => {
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
            migration
                .pragma_update(None, "user_version", SCHEMA_VERSION)
                .map_err(|error| error.to_string())?;
        }
        SCHEMA_VERSION => {}
        _ => return Err(format!("Unsupported database schema version {version}")),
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
                    net_input, delete_rate, kpm, cpm, posture, tag
             FROM sessions ORDER BY started_at ASC",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(Session {
                id: row.get(0)?,
                date_key: row.get(1)?,
                start: row.get(2)?,
                started_at: Some(row.get(3)?),
                minutes: row.get(4)?,
                planned: row.get(5)?,
                scene: row.get(6)?,
                net_input: row.get(7)?,
                delete_rate: row.get(8)?,
                kpm: row.get(9)?,
                cpm: row.get(10)?,
                posture: row.get(11)?,
                tag: row.get(12)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

pub fn save_session(connection: &Connection, session: &Session) -> Result<(), String> {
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
        .unwrap_or_else(now_millis);

    connection
        .execute(
            "INSERT INTO sessions
                (id, date_key, start_clock, started_at, minutes, planned, scene,
                 net_input, delete_rate, kpm, cpm, posture, tag)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
             ON CONFLICT(id) DO UPDATE SET
                minutes=excluded.minutes,
                planned=excluded.planned,
                net_input=excluded.net_input,
                delete_rate=excluded.delete_rate,
                kpm=excluded.kpm,
                cpm=excluded.cpm,
                posture=excluded.posture,
                tag=excluded.tag",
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
            ],
        )
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
