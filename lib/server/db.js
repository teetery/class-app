// The database: one SQLite file, opened inside the app itself.
//
// Uses the SQLite that is built into Node 22 (node:sqlite). It is loaded with
// process.getBuiltinModule so the bundler never tries to resolve it. If that
// module ever changes, this is the only file to touch: better-sqlite3 has a
// nearly identical API.

import fs from 'node:fs'
import path from 'node:path'
import { KeyError, cipher, responseAad, userAad } from './cipher.js'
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

// Version 2: sections, runs, per-run question state, two kinds of points, settings.
//
// A "session" is now just the content (its questions). A "run" is that session
// presented to one section; whether a question is open, closed or revealed
// belongs to the run, so the same session can be run again for another section
// without disturbing the scores from earlier runs. Existing data is carried
// over: every old session becomes one run in a section called "Imported classes".
const SCHEMA_V2 = `
ALTER TABLE users ADD COLUMN accent TEXT;
ALTER TABLE users ADD COLUMN theme TEXT;

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

CREATE TABLE sections (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX sections_name ON sections (lower(name));

CREATE TABLE user_sections (
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  section_id  TEXT NOT NULL REFERENCES sections (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, section_id)
);
CREATE INDEX user_sections_section ON user_sections (section_id);

ALTER TABLE responses RENAME TO responses_old;
ALTER TABLE attendance RENAME TO attendance_old;
ALTER TABLE questions RENAME TO questions_old;
ALTER TABLE class_sessions RENAME TO class_sessions_old;
DROP INDEX IF EXISTS questions_session;
DROP INDEX IF EXISTS responses_session;

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  mode        TEXT NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'quiz')),
  created_by  TEXT REFERENCES users (id),
  created_at  TEXT NOT NULL
);

-- timer_seconds: NULL = use the default from settings, 0 = no timer.
CREATE TABLE questions (
  id                    TEXT PRIMARY KEY,
  session_id            TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  position              INTEGER NOT NULL DEFAULT 0,
  kind                  TEXT NOT NULL CHECK (kind IN ('mc', 'numeric', 'text')),
  prompt                TEXT NOT NULL,
  choices               TEXT,
  correct               TEXT,
  points_participation  REAL NOT NULL DEFAULT 1,
  points_correct        REAL NOT NULL DEFAULT 1,
  timer_seconds         INTEGER
);
CREATE INDEX questions_session ON questions (session_id, position);

CREATE TABLE runs (
  id                 TEXT PRIMARY KEY,
  session_id         TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  section_id         TEXT NOT NULL REFERENCES sections (id),
  status             TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  attendance_open    INTEGER NOT NULL DEFAULT 0,
  att_code           TEXT,
  att_prev_code      TEXT,
  att_rotated_at     INTEGER,
  focus_question_id  TEXT,
  started_at         TEXT NOT NULL,
  ended_at           TEXT
);
CREATE INDEX runs_session ON runs (session_id);
CREATE INDEX runs_section ON runs (section_id, status);

-- What has happened to each question in each run. No row = not asked yet.
-- closes_at is the timer deadline in milliseconds (NULL = no timer).
CREATE TABLE run_questions (
  run_id        TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  question_id   TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'closed')),
  reveal        INTEGER NOT NULL DEFAULT 0,
  show_results  INTEGER NOT NULL DEFAULT 0,
  opened_at     TEXT,
  closed_at     TEXT,
  closes_at     INTEGER,
  PRIMARY KEY (run_id, question_id)
);

CREATE TABLE responses (
  id            TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  session_id    TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  question_id   TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  student_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  answer        TEXT NOT NULL,
  is_correct    INTEGER,
  score         REAL NOT NULL DEFAULT 0,
  submitted_at  TEXT NOT NULL,
  UNIQUE (run_id, question_id, student_id)
);
CREATE INDEX responses_session ON responses (session_id);
CREATE INDEX responses_question ON responses (question_id);

CREATE TABLE attendance (
  run_id         TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  student_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  checked_in_at  TEXT NOT NULL,
  PRIMARY KEY (run_id, student_id)
);

-- carry the old data over (each old session becomes one run; its id is reused)
INSERT INTO sections (id, name, position, archived, created_at)
  SELECT 'imported', 'Imported classes', 999, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE EXISTS (SELECT 1 FROM class_sessions_old);

INSERT INTO sessions (id, title, mode, created_by, created_at)
  SELECT id, title, 'live', created_by, created_at FROM class_sessions_old;

INSERT INTO runs (id, session_id, section_id, status, attendance_open, att_code, att_prev_code,
                  att_rotated_at, started_at, ended_at)
  SELECT id, id, 'imported', status, attendance_open, att_code, att_prev_code, att_rotated_at,
         created_at, CASE WHEN status = 'ended' THEN created_at END
  FROM class_sessions_old;

-- old "graded" questions earned points only when correct; the rest only for answering
INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct,
                       points_participation, points_correct, timer_seconds)
  SELECT id, session_id, position, kind, prompt, choices, correct,
         CASE WHEN graded = 1 AND correct IS NOT NULL THEN 0 ELSE points END,
         CASE WHEN graded = 1 AND correct IS NOT NULL THEN points ELSE 0 END,
         NULL
  FROM questions_old;

INSERT INTO run_questions (run_id, question_id, status, reveal, show_results, opened_at, closed_at, closes_at)
  SELECT session_id, id, status, reveal, 0, opened_at, closed_at, NULL
  FROM questions_old WHERE status <> 'draft';

INSERT INTO responses (id, run_id, session_id, question_id, student_id, answer, is_correct, score, submitted_at)
  SELECT id, session_id, session_id, question_id, student_id, answer, is_correct, score, submitted_at
  FROM responses_old;

INSERT INTO attendance (run_id, student_id, checked_in_at)
  SELECT session_id, student_id, checked_in_at FROM attendance_old;

DROP TABLE responses_old;
DROP TABLE attendance_old;
DROP TABLE questions_old;
DROP TABLE class_sessions_old;
`

// Version 3: accounting problems (journal entries, T-accounts, statements), per-student
// numbers, scenarios that several questions share, and partial credit.
//   questions.spec        the problem's definition (entries, accounts, rows)
//   questions.vars        {"defs":[{"name","def"}],"same":false}: this question's own variables
//   questions.scenario_id the scenario (shared story and numbers) it belongs to, if any
//   responses.credit      0 to 1: how much of the answer was right (1 = fully correct)
const SCHEMA_V3 = `
CREATE TABLE scenarios (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL,
  background  TEXT NOT NULL DEFAULT '',
  vars        TEXT
);
CREATE INDEX scenarios_session ON scenarios (session_id);

ALTER TABLE questions RENAME TO questions_old;
DROP INDEX IF EXISTS questions_session;

CREATE TABLE questions (
  id                    TEXT PRIMARY KEY,
  session_id            TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  position              INTEGER NOT NULL DEFAULT 0,
  kind                  TEXT NOT NULL CHECK (kind IN ('mc', 'numeric', 'text', 'journal', 'taccount', 'statement')),
  prompt                TEXT NOT NULL,
  choices               TEXT,
  correct               TEXT,
  points_participation  REAL NOT NULL DEFAULT 1,
  points_correct        REAL NOT NULL DEFAULT 1,
  timer_seconds         INTEGER,
  spec                  TEXT,
  vars                  TEXT,
  scenario_id           TEXT REFERENCES scenarios (id) ON DELETE SET NULL
);
CREATE INDEX questions_session ON questions (session_id, position);

INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct,
                       points_participation, points_correct, timer_seconds)
  SELECT id, session_id, position, kind, prompt, choices, correct,
         points_participation, points_correct, timer_seconds
  FROM questions_old;
DROP TABLE questions_old;

ALTER TABLE responses ADD COLUMN credit REAL;
UPDATE responses SET credit = CASE WHEN is_correct = 1 THEN 1 WHEN is_correct = 0 THEN 0 END;
`

// Version 4: answer revisions. A phone on bad Wi-Fi may send an answer, change it, and send again
// while the first request is still crawling through; whichever arrives last must not win unless it
// really is the newer answer. Each answer carries a revision number (a timestamp from the student's
// phone, kept strictly increasing) and the server keeps only the highest.
const SCHEMA_V4 = `
ALTER TABLE responses ADD COLUMN rev INTEGER;
`

// Version 5: what the projector's big screen is showing. Opening attendance puts the check-in code
// up; asking or showing a question takes the big screen back, with the code kept in a corner while
// attendance is still open. (Before this, an open attendance hid every question until it was closed.)
const SCHEMA_V5 = `
ALTER TABLE runs ADD COLUMN show_attendance INTEGER NOT NULL DEFAULT 0;
UPDATE runs SET show_attendance = attendance_open;
`

// Version 6: encryption. Names, emails, answers and grades are moved into sealed (AES-256-GCM) columns, and the
// plain copies are blanked. The email column now holds a fingerprint, which still lets a person be found by their
// address (and keeps addresses unique) without the address being written anywhere readable. Pending sign-in
// codes are cleared (they last ten minutes anyway). It's a function, not SQL, because it needs the key.
function encryptStudentData(db) {
  const c = cipher()
  db.exec('ALTER TABLE users ADD COLUMN sealed TEXT')
  db.exec('ALTER TABLE responses ADD COLUMN sealed TEXT')

  const setUser = db.prepare('UPDATE users SET email = ?, full_name = NULL, sealed = ? WHERE id = ?')
  for (const u of db.prepare('SELECT id, email, full_name FROM users').all()) {
    setUser.run(c.blindIndex(u.email), c.seal({ email: u.email, full_name: u.full_name ?? null }, userAad(u.id)), u.id)
  }
  const setResponse = db.prepare("UPDATE responses SET sealed = ?, answer = '', is_correct = NULL, credit = NULL, score = 0 WHERE id = ?")
  for (const r of db.prepare('SELECT id, run_id, question_id, student_id, answer, is_correct, credit, score FROM responses').all()) {
    const data = { answer: r.answer, is_correct: r.is_correct, credit: r.credit, score: r.score }
    setResponse.run(c.seal(data, responseAad(r.run_id, r.question_id, r.student_id)), r.id)
  }
  db.exec('DELETE FROM login_codes')
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('crypto_check', ?)").run(c.seal({ ok: true }, CHECK_AAD))
}

const CHECK_AAD = 'settings:crypto_check'

// Version 7: a short explanation the instructor can attach to a question, shown to students once the
// answer is revealed ("why is it Wages Payable and not Cash?"). It is the instructor's own teaching
// content, like the question text, not student data.
const SCHEMA_V7 = `
ALTER TABLE questions ADD COLUMN explanation TEXT;
`

// Version 8: new ways to answer and take part.
//  - users.style: each person's chosen look (bright and bold, clean and clear, professional, ...)
//  - responses.hidden: lets the instructor hide an off-topic open response from the class
//  - wall_posts / wall_votes: the anonymous question wall. What a student writes is sealed like their
//    answers; the author's id is kept only to stop one person voting twice or flooding the wall.
//  - questions is rebuilt so that "match" and "sort" are allowed kinds (SQLite can't change a CHECK in place).
const SCHEMA_V8 = `
ALTER TABLE users ADD COLUMN style TEXT;
ALTER TABLE responses ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

CREATE TABLE wall_posts (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  student_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sealed      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  hidden      INTEGER NOT NULL DEFAULT 0,
  answered    INTEGER NOT NULL DEFAULT 0,
  pinned      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX wall_posts_run ON wall_posts (run_id, created_at);

CREATE TABLE wall_votes (
  post_id     TEXT NOT NULL REFERENCES wall_posts (id) ON DELETE CASCADE,
  student_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, student_id)
);

DROP INDEX IF EXISTS questions_session;
ALTER TABLE questions RENAME TO questions_old;
CREATE TABLE questions (
  id                    TEXT PRIMARY KEY,
  session_id            TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  position              INTEGER NOT NULL DEFAULT 0,
  kind                  TEXT NOT NULL CHECK (kind IN ('mc', 'numeric', 'text', 'journal', 'taccount', 'statement', 'match', 'sort')),
  prompt                TEXT NOT NULL,
  choices               TEXT,
  correct               TEXT,
  points_participation  REAL NOT NULL DEFAULT 1,
  points_correct        REAL NOT NULL DEFAULT 1,
  timer_seconds         INTEGER,
  spec                  TEXT,
  vars                  TEXT,
  scenario_id           TEXT REFERENCES scenarios (id) ON DELETE SET NULL,
  explanation           TEXT
);
INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct, points_participation, points_correct, timer_seconds, spec, vars, scenario_id, explanation)
  SELECT id, session_id, position, kind, prompt, choices, correct, points_participation, points_correct, timer_seconds, spec, vars, scenario_id, explanation FROM questions_old;
DROP TABLE questions_old;
CREATE INDEX questions_session ON questions (session_id, position);
`

// Version 9: the vibe check students answer right after checking in ("How are things going so far?"). One per
// student per class. The mood and the note are sealed like answers; nothing about how someone is feeling is readable
// in the database file.
const SCHEMA_V9 = `
CREATE TABLE vibe_checks (
  run_id      TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  student_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sealed      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (run_id, student_id)
);
`

// Version 10: sign-in codes that stay good. When a code email is slow, students ask for another; before this, each new
// request cancelled the one before it, so the slow first email arrived already useless. Now up to three recent codes
// work at once (each for its own ten minutes). `older` holds the earlier ones' fingerprints and expiry times.
const SCHEMA_V10 = `
ALTER TABLE login_codes ADD COLUMN older TEXT;
`

// Version 11: how an account was first signed in. Everyone who already has an account has signed in by email. The class
// activation code (the instructor's single code for day one) may only create NEW accounts, so it can never be used to
// sign in as somebody who already exists.
const SCHEMA_V11 = `
ALTER TABLE users ADD COLUMN activated_via TEXT;
ALTER TABLE users ADD COLUMN activated_at INTEGER;
UPDATE users SET activated_via = 'email', activated_at = 0;
`

// Version 12: groups of sessions (each taught to chosen sections), and one-time sign-in codes an instructor can give a
// student who is locked out. A rescue code is stored only as a fingerprint and works once, for thirty minutes.
const SCHEMA_V12 = `
CREATE TABLE session_groups (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE TABLE session_group_sections (
  group_id    TEXT NOT NULL REFERENCES session_groups (id) ON DELETE CASCADE,
  section_id  TEXT NOT NULL REFERENCES sections (id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, section_id)
);
ALTER TABLE sessions ADD COLUMN group_id TEXT REFERENCES session_groups (id) ON DELETE SET NULL;
CREATE TABLE rescue_codes (
  user_id     TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
`

// Version 13: pictures shown with a question. They are uploaded once and stored in the database (so they are backed up
// with everything else); a question points at one with image_id. Anything no question uses any more is cleared out later.
const SCHEMA_V13 = `
CREATE TABLE images (
  id          TEXT PRIMARY KEY,
  mime        TEXT NOT NULL,
  bytes       BLOB NOT NULL,
  size        INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
ALTER TABLE questions ADD COLUMN image_id TEXT;
`

// Version 14: pairing a class section with a section in Canvas LMS. The section remembers which Canvas course and section it is
// paired with and which two assignments (attendance, participation) carry its scores; canvas_links remembers which Canvas
// user each student is, so scores can be sent to the right person.
const SCHEMA_V14 = `
ALTER TABLE sections ADD COLUMN canvas_course_id TEXT;
ALTER TABLE sections ADD COLUMN canvas_course_name TEXT;
ALTER TABLE sections ADD COLUMN canvas_section_id TEXT;
ALTER TABLE sections ADD COLUMN canvas_section_name TEXT;
ALTER TABLE sections ADD COLUMN canvas_attendance_id TEXT;
ALTER TABLE sections ADD COLUMN canvas_attendance_name TEXT;
ALTER TABLE sections ADD COLUMN canvas_attendance_points REAL NOT NULL DEFAULT 1;
ALTER TABLE sections ADD COLUMN canvas_participation_id TEXT;
ALTER TABLE sections ADD COLUMN canvas_participation_name TEXT;
ALTER TABLE sections ADD COLUMN canvas_participation_scale REAL;
ALTER TABLE sections ADD COLUMN canvas_auto_sync INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sections ADD COLUMN canvas_last_sync TEXT;
CREATE TABLE canvas_links (
  section_id      TEXT NOT NULL REFERENCES sections (id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  canvas_user_id  TEXT NOT NULL,
  PRIMARY KEY (section_id, user_id)
);
`

// Add new versions to the end. Never edit an old one.
export const MIGRATIONS = [SCHEMA, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, encryptStudentData, SCHEMA_V7, SCHEMA_V8, SCHEMA_V9, SCHEMA_V10, SCHEMA_V11, SCHEMA_V12, SCHEMA_V13, SCHEMA_V14]
const ENCRYPTION_VERSION = 6 // the version that introduced encryption

// A copy of the database that is itself encrypted. (The plain working copy exists for a moment and is wiped.)
function writeEncryptedCopy(db, dest) {
  const tmp = dest + '.plain.tmp'
  fs.rmSync(tmp, { force: true })
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
  try {
    fs.writeFileSync(dest + '.partial', cipher().encryptBytes(fs.readFileSync(tmp)))
    fs.renameSync(dest + '.partial', dest)
  } finally {
    shred(tmp)
  }
}

// Overwrite a file with zeros before deleting it, so it can't be pulled back off the disk.
export function shred(file) {
  try {
    fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size))
  } catch {
    /* already gone */
  }
  fs.rmSync(file, { force: true })
}

// Backups made by older versions are readable copies of everything. Encrypt them, then wipe the originals.
function protectOldBackups(dir) {
  if (!fs.existsSync(dir)) return
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.db')) continue
    const file = path.join(dir, f)
    try {
      fs.writeFileSync(file + '.enc', cipher().encryptBytes(fs.readFileSync(file)))
      shred(file)
    } catch (e) {
      console.error('Could not encrypt the old backup ' + f, e)
    }
  }
}

function verifyKey(db) {
  const c = cipher() // a missing or malformed key says so, rather than being mistaken for "the wrong key"
  const row = db.prepare("SELECT value FROM settings WHERE key = 'crypto_check'").get()
  try {
    if (!row) throw new Error('missing')
    c.unseal(row.value, CHECK_AAD)
  } catch {
    throw new KeyError('DB_ENCRYPTION_KEY does not match this database, so it was left untouched. Use the key it was created with (it is the only way to read the data).')
  }
}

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
    PRAGMA secure_delete = ON;
  `)

  const { user_version: have } = db.prepare('PRAGMA user_version').get()
  if (have < MIGRATIONS.length) {
    // Keep a copy of the database as it was, in case a change goes wrong.
    if (have > 0) {
      const dest = path.join(dir, 'backups')
      fs.mkdirSync(dest, { recursive: true })
      const stamp = new Date(clock.now()).toISOString().replace(/[:.]/g, '-')
      writeEncryptedCopy(db, path.join(dest, `before-v${have + 1}-${stamp}.db.enc`))
    }
    // Rebuilding tables needs foreign keys off and the older rename behaviour.
    db.exec('PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;')
    for (let v = have; v < MIGRATIONS.length; v++) {
      db.exec('BEGIN')
      try {
        if (typeof MIGRATIONS[v] === 'function') MIGRATIONS[v](db)
        else db.exec(MIGRATIONS[v])
        db.exec(`PRAGMA user_version = ${v + 1}`)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    }
    db.exec('PRAGMA legacy_alter_table = OFF; PRAGMA foreign_keys = ON;')
    const broken = db.prepare('PRAGMA foreign_key_check').all()
    if (broken.length) throw new Error(`Database migration left ${broken.length} broken references.`)
    // The plain text that used to be here has been overwritten by the sealed text, but the old pages can
    // linger in the file and its journal until something reuses them. Rewrite the whole file to drop them.
    if (have > 0 && have < ENCRYPTION_VERSION) {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      db.exec('VACUUM')
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    }
  }
  verifyKey(db)
  protectOldBackups(path.join(dir, 'backups'))
  if (process.env.BACKUP_DIR) protectOldBackups(process.env.BACKUP_DIR)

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
let txDepth = 0
export function tx(fn) {
  const { db } = handle()
  // inside another transaction this is a savepoint: if it fails only its own changes are undone
  if (txDepth > 0) {
    const name = `sp${txDepth}`
    db.exec(`SAVEPOINT ${name}`)
    txDepth++
    try {
      const result = fn()
      db.exec(`RELEASE ${name}`)
      return result
    } catch (e) {
      db.exec(`ROLLBACK TO ${name}`)
      db.exec(`RELEASE ${name}`)
      throw e
    } finally {
      txDepth--
    }
  }
  db.exec('BEGIN IMMEDIATE')
  txDepth++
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
  } finally {
    txDepth--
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
  const target = path.join(dir, `class-${stamp}.db.enc`)
  if (!fs.existsSync(target)) writeEncryptedCopy(h.db, target)
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^class-\d{4}-\d{2}-\d{2}\.db\.enc$/.test(f))
    .sort()
  for (const f of files.slice(0, Math.max(0, files.length - 14))) {
    fs.unlinkSync(path.join(dir, f))
  }
  return target
}
