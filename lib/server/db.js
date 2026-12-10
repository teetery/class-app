// The database: one SQLite file, opened inside the app itself.
//
// Uses the SQLite that is built into Node 22 (node:sqlite). It is loaded with
// process.getBuiltinModule so the bundler never tries to resolve it. If that
// module ever changes, this is the only file to touch: better-sqlite3 has a
// nearly identical API.

import fs from 'node:fs'
import path from 'node:path'
import { clock } from './clock.js'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

const SCHEMA = `
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE,
  full_name   TEXT,
  created_at  TEXT NOT NULL
);

-- One pending sign-in code per email. Only a keyed hash of the code is stored.
CREATE TABLE login_codes (
  email       TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

-- Signed-in browsers. Only a hash of the cookie value is stored.
CREATE TABLE auth_sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE class_sessions (
  id               TEXT PRIMARY KEY,
  title            TEXT NOT NULL,
  join_code        TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  attendance_open  INTEGER NOT NULL DEFAULT 0,
  att_code         TEXT,
  att_prev_code    TEXT,
  att_rotated_at   INTEGER,
  created_by       TEXT REFERENCES users (id),
  created_at       TEXT NOT NULL
);

-- correct: {"index":2} | {"value":12500,"tolerance":1} | {"accepted":["a/r"]}
-- The server never sends it to a student until the question is closed and revealed.
CREATE TABLE questions (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES class_sessions (id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  kind        TEXT NOT NULL CHECK (kind IN ('mc', 'numeric', 'text')),
  prompt      TEXT NOT NULL,
  choices     TEXT,
  correct     TEXT,
  points      REAL NOT NULL DEFAULT 1,
  graded      INTEGER NOT NULL DEFAULT 1,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  reveal      INTEGER NOT NULL DEFAULT 0,
  opened_at   TEXT,
  closed_at   TEXT
);
CREATE INDEX questions_session ON questions (session_id, position);

CREATE TABLE responses (
  id            TEXT PRIMARY KEY,
  session_id    TEXT NOT NULL REFERENCES class_sessions (id) ON DELETE CASCADE,
  question_id   TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  student_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  answer        TEXT NOT NULL,
  is_correct    INTEGER,
  score         REAL NOT NULL DEFAULT 0,
  submitted_at  TEXT NOT NULL,
  UNIQUE (question_id, student_id)
);
CREATE INDEX responses_session ON responses (session_id);

CREATE TABLE attendance (
  session_id     TEXT NOT NULL REFERENCES class_sessions (id) ON DELETE CASCADE,
  student_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  checked_in_at  TEXT NOT NULL,
  PRIMARY KEY (session_id, student_id)
);
`

// Add new versions to the end. Never edit an old one.
const MIGRATIONS = [SCHEMA]

function openHandle() {
  const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'class.db')
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `)

  const { user_version: have } = db.prepare('PRAGMA user_version').get()
  for (let v = have; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN')
    try {
      db.exec(MIGRATIONS[v])
      db.exec(`PRAGMA user_version = ${v + 1}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }

  const h = { db, dir, file, stmts: new Map(), timers: [] }
  startMaintenance(h)
  return h
}

function handle() {
  if (!globalThis.__classDb) globalThis.__classDb = openHandle()
  return globalThis.__classDb
}

function prep(sql) {
  const h = handle()
  let s = h.stmts.get(sql)
  if (!s) {
    s = h.db.prepare(sql)
    h.stmts.set(sql, s)
  }
  return s
}

export const run = (sql, ...params) => prep(sql).run(...params)
export const get = (sql, ...params) => prep(sql).get(...params)
export const all = (sql, ...params) => prep(sql).all(...params)

/** Runs fn as one all-or-nothing change. fn must not await anything. */
export function tx(fn) {
  const { db } = handle()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* already rolled back */
    }
    throw e
  }
}

export function closeDb() {
  const h = globalThis.__classDb
  if (!h) return
  h.timers.forEach(clearInterval)
  try {
    h.db.close()
  } catch {
    /* ignore */
  }
  globalThis.__classDb = null
}

// ---------------------------------------------------------------------------
// Housekeeping: delete expired sign-in data hourly; keep a dated backup copy.
// ---------------------------------------------------------------------------

function startMaintenance(h) {
  const tick = () => {
    try {
      const t = clock.now()
      h.db.prepare('DELETE FROM login_codes WHERE expires_at < ?').run(t)
      h.db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(t)
    } catch (e) {
      console.error('cleanup failed', e)
    }
  }
  tick()
  h.timers.push(setInterval(tick, 3600_000).unref())

  if (process.env.DISABLE_BACKUPS === '1') return
  const backup = () => {
    try {
      backupIfDue(h)
    } catch (e) {
      console.error('backup failed', e)
    }
  }
  backup()
  h.timers.push(setInterval(backup, 6 * 3600_000).unref())
}

// One consistent copy per day, newest 14 kept. VACUUM INTO is safe while the
// app is running. Copy these files off the server too (see the guide).
export function backupIfDue(h = handle()) {
  const dir = process.env.BACKUP_DIR || path.join(h.dir, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date(clock.now()).toISOString().slice(0, 10)
  const target = path.join(dir, `class-${stamp}.db`)
  if (!fs.existsSync(target)) {
    h.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`)
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^class-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort()
  for (const f of files.slice(0, Math.max(0, files.length - 14))) {
    fs.unlinkSync(path.join(dir, f))
  }
  return target
}
