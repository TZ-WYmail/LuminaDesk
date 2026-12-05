use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub date_key: String,
    pub start: String,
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
    let connection = Connection::open(path).map_err(|error| error.to_string())?;
    connection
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
    Ok(connection)
}

pub fn list_sessions(connection: &Connection) -> Result<Vec<Session>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, date_key, start_clock, minutes, planned, scene,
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
                minutes: row.get(3)?,
                planned: row.get(4)?,
                scene: row.get(5)?,
                net_input: row.get(6)?,
                delete_rate: row.get(7)?,
                kpm: row.get(8)?,
                cpm: row.get(9)?,
                posture: row.get(10)?,
                tag: row.get(11)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

pub fn save_session(connection: &Connection, session: &Session) -> Result<(), String> {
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
                now_millis(),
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

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
