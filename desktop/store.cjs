const fs = require("node:fs");
const path = require("node:path");

const SCHEMA_VERSION = 1;

async function openStore(dbPath) {
  const initSqlJs = require("sql.js/dist/sql-asm.js");
  const SQL = await initSqlJs();
  let existingData;
  try {
    existingData = fs.readFileSync(dbPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const db = new SQL.Database(existingData);
  try {
    const version = db.exec("PRAGMA user_version")[0].values[0][0];
    if (version === 0) {
      db.run(`
    BEGIN;
    CREATE TABLE IF NOT EXISTS sessions (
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
    CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date_key);
    PRAGMA user_version = ${SCHEMA_VERSION};
    COMMIT;
      `);
    } else if (version !== SCHEMA_VERSION) {
      throw new Error(`Unsupported database schema version ${version}`);
    }
    const store = new Store(db, dbPath);
    if (version === 0) store.persist();
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}

class Store {
  constructor(db, dbPath) {
    this.db = db;
    this.dbPath = dbPath;
  }

  persist() {
    const data = Buffer.from(this.db.export());
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const temporaryPath = `${this.dbPath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, data);
      fs.renameSync(temporaryPath, this.dbPath);
    } finally {
      fs.rmSync(temporaryPath, { force: true });
    }
  }

  listSessions() {
    const statement = this.db.prepare(
      `SELECT id, date_key, start_clock, started_at, minutes, planned, scene,
              net_input, delete_rate, kpm, cpm, posture, tag
       FROM sessions ORDER BY started_at ASC`,
    );
    const sessions = [];
    while (statement.step()) {
      const row = statement.getAsObject();
      sessions.push({
        id: row.id,
        dateKey: row.date_key,
        start: row.start_clock,
        minutes: row.minutes,
        planned: row.planned,
        scene: row.scene,
        netInput: row.net_input,
        deleteRate: row.delete_rate,
        kpm: row.kpm,
        cpm: row.cpm,
        posture: row.posture,
        tag: row.tag,
      });
    }
    statement.free();
    return sessions;
  }

  saveSession(session) {
    if (!session?.id) throw new Error("session id required");
    const now = Date.now();
    this.db.run(
      `INSERT INTO sessions
        (id, date_key, start_clock, started_at, minutes, planned, scene,
         net_input, delete_rate, kpm, cpm, posture, tag)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         minutes=excluded.minutes,
         planned=excluded.planned,
         net_input=excluded.net_input,
         delete_rate=excluded.delete_rate,
         kpm=excluded.kpm,
         cpm=excluded.cpm,
         posture=excluded.posture,
         tag=excluded.tag`,
      [
        String(session.id),
        String(session.dateKey),
        String(session.start),
        now,
        Number(session.minutes) || 0,
        Number(session.planned) || 0,
        String(session.scene),
        Number(session.netInput) || 0,
        Number(session.deleteRate) || 0,
        Number(session.kpm) || 0,
        Number(session.cpm) || 0,
        Number(session.posture) || 0,
        String(session.tag ?? ""),
      ],
    );
    this.persist();
    return true;
  }

  close() {
    this.db.close();
  }
}

module.exports = { openStore };
