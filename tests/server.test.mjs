// Run with:  node tests/server.test.mjs      (needs Node 22.13 or newer)
//
// Exercises the real API (sign-in, permissions, sections, timers, grading,
// attendance, text import, gradebook) against a throwaway database. Nothing is
// mocked except outgoing email and the clock.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The project's .js files use ES modules but the package isn't marked
// "type": "module" (Next.js doesn't need it), so run a copy that is.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-test-'))
fs.mkdirSync(path.join(work, 'lib/server'), { recursive: true })
for (const f of fs.readdirSync(path.join(root, 'lib/server'))) {
  fs.copyFileSync(path.join(root, 'lib/server', f), path.join(work, 'lib/server', f))
}
for (const f of ['grading.js', 'format.js', 'prefs.js', 'questionText.js', 'sim.js', 'accounts.js', 'simTemplates.js', 'answerQueue.js', 'structured.js', 'vibe.js', 'courseText.js']) {
  fs.copyFileSync(path.join(root, 'lib', f), path.join(work, 'lib', f))
}
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')

process.env.DATA_DIR = path.join(work, 'data')
process.env.APP_SECRET = 'test-secret-that-is-at-least-thirty-two-chars'
process.env.INSTRUCTOR_EMAILS = 'prof@pitt.edu, outsider@example.com'
process.env.DISABLE_BACKUPS = '1'
process.env.COOKIE_SECURE = '0'
process.env.APP_ORIGIN = 'https://class.example.edu'
process.env.NODE_ENV = 'test'

const imp = (p) => import(pathToFileURL(path.join(work, p)).href)
const dbmod = await imp('lib/server/db.js')
const { handle } = await imp('lib/server/api.js')
const { setMailer } = await imp('lib/server/mail.js')
const { clock } = await imp('lib/server/clock.js')
const { resetRateLimits } = await imp('lib/server/ratelimit.js')
const { createSession: makeLogin } = await imp('lib/server/auth.js')
const { subscribe } = await imp('lib/server/events.js')
const { toMatrix, toTSV, toCSV } = await imp('lib/grading.js')
const sim = await imp('lib/sim.js')
const rec = await imp('lib/server/records.js')
const cph = await imp('lib/server/cipher.js')
const { createAnswerQueue } = await imp('lib/answerQueue.js')
const { TEMPLATES } = await imp('lib/simTemplates.js')

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

// ---------- helpers ----------

const sent = []
setMailer(async (m) => sent.push(m))
const lastCode = (email) => [...sent].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1]

async function call(method, urlPath, { body, raw, contentType, cookie, ip = '10.0.0.1', origin = 'https://class.example.edu' } = {}) {
  const headers = { 'cf-connecting-ip': ip }
  if (cookie) headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (raw !== undefined) headers['content-type'] = contentType
  if (method !== 'GET' && origin) headers.origin = origin
  const req = new Request('http://localhost/api' + urlPath, {
    method,
    headers,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  })
  const res = await handle(req, urlPath.split('?')[0].split('/').filter(Boolean))
  const text = await res.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch {
    data = text
  }
  return { status: res.status, data, res }
}

async function signIn(email, ip) {
  resetRateLimits()
  const r = await call('POST', '/auth/request', { body: { email }, ip })
  assert.equal(r.status, 200, `request failed: ${JSON.stringify(r.data)}`)
  const v = await call('POST', '/auth/verify', { body: { email, code: lastCode(email) }, ip })
  assert.equal(v.status, 200)
  const setCookie = v.res.headers.get('set-cookie')
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Lax/)
  return setCookie.split(';')[0]
}

// Move the clock forward for the duration of fn.
async function atOffset(ms, fn) {
  const real = clock.now
  clock.now = () => real() + ms
  try {
    return await fn()
  } finally {
    clock.now = real
  }
}

// Compares a deadline with a clock reading taken a moment later, so allow a few ms.
const near = (actual, expected, msg = '', tol = 250) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg} expected about ${expected}, got ${actual}`)

let passed = 0
const test = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log('  ok  ', name)
  } catch (e) {
    console.log('  FAIL', name)
    throw e
  }
}

// ===========================================================================
console.log('Upgrading an existing database')
// ===========================================================================
{
  // Build a database in the OLD (version 1) format and fill it with data.
  fs.mkdirSync(process.env.DATA_DIR, { recursive: true })
  const old = new DatabaseSync(path.join(process.env.DATA_DIR, 'class.db'))
  old.exec(dbmod.MIGRATIONS[0])
  old.exec('PRAGMA user_version = 1')
  old.exec(`
    INSERT INTO users (id, email, full_name, created_at) VALUES ('u1', 'old1@pitt.edu', 'Olive Old', '2026-09-01T00:00:00Z');
    INSERT INTO class_sessions (id, title, join_code, status, attendance_open, created_at)
      VALUES ('sess1', 'Old class', 'ABCDE', 'ended', 0, '2026-09-02T10:00:00Z');
    INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct, points, graded, status, reveal, opened_at, closed_at)
      VALUES ('q1', 'sess1', 0, 'mc', 'Graded MC', '["a","b"]', '{"index":1}', 2, 1, 'closed', 1, '2026-09-02T10:01:00Z', '2026-09-02T10:02:00Z'),
             ('q2', 'sess1', 1, 'text', 'Poll', NULL, NULL, 1, 0, 'closed', 0, '2026-09-02T10:03:00Z', '2026-09-02T10:04:00Z'),
             ('q3', 'sess1', 2, 'numeric', 'Draft one', NULL, '{"value":5,"tolerance":0}', 3, 1, 'draft', 0, NULL, NULL);
    INSERT INTO responses (id, session_id, question_id, student_id, answer, is_correct, score, submitted_at)
      VALUES ('r1', 'sess1', 'q1', 'u1', '{"index":1}', 1, 2, '2026-09-02T10:01:30Z'),
             ('r2', 'sess1', 'q2', 'u1', '{"text":"hi"}', NULL, 1, '2026-09-02T10:03:30Z');
    INSERT INTO attendance (session_id, student_id, checked_in_at) VALUES ('sess1', 'u1', '2026-09-02T10:00:30Z');
  `)
  old.close()
}

await test('existing data is carried into the new structure, and a backup is kept', async () => {
  const q = (sql, ...p) => dbmod.get(sql, ...p) // the first query opens the file and runs the upgrade
  assert.equal(q('PRAGMA user_version').user_version, dbmod.MIGRATIONS.length, 'upgraded all the way to the newest version')

  // the old session became a session with one run in an "Imported classes" section
  assert.equal(q('SELECT title, mode FROM sessions WHERE id = ?', 'sess1').title, 'Old class')
  const run = q('SELECT r.status, sec.name AS section FROM runs r JOIN sections sec ON sec.id = r.section_id WHERE r.id = ?', 'sess1')
  assert.deepEqual({ ...run }, { status: 'ended', section: 'Imported classes' })

  // points: "graded" -> points for being correct; "participation" -> points for answering
  const pts = Object.fromEntries(dbmod.all('SELECT id, points_participation AS pp, points_correct AS pc FROM questions').map((r) => [r.id, [r.pp, r.pc]]))
  assert.deepEqual(pts, { q1: [0, 2], q2: [1, 0], q3: [0, 3] })

  // per-run question state: the draft was never asked; the others keep their state
  const rqs = Object.fromEntries(dbmod.all('SELECT question_id, status, reveal FROM run_questions WHERE run_id = ?', 'sess1').map((r) => [r.question_id, [r.status, r.reveal]]))
  assert.deepEqual(rqs, { q1: ['closed', 1], q2: ['closed', 0] })

  // answers and attendance moved over with their scores (read back through the encryption)
  const resp = dbmod.all('SELECT * FROM responses ORDER BY question_id').map(rec.openResponse)
  assert.deepEqual(resp.map((r) => ({ question_id: r.question_id, run_id: r.run_id, score: r.score })), [
    { question_id: 'q1', run_id: 'sess1', score: 2 },
    { question_id: 'q2', run_id: 'sess1', score: 1 },
  ])
  assert.equal(q('SELECT COUNT(*) AS n FROM attendance WHERE run_id = ?', 'sess1').n, 1)

  // version 3: answers gain a partial-credit value, backfilled from what was recorded (correct = 1, no right answer = none)
  assert.deepEqual(dbmod.all('SELECT * FROM responses ORDER BY question_id').map(rec.openResponse).map((r) => ({ question_id: r.question_id, credit: r.credit })), [
    { question_id: 'q1', credit: 1 },
    { question_id: 'q2', credit: null },
  ])
  // ...and the rebuilt questions table kept everything, including its links to answers and class state
  assert.deepEqual(dbmod.all('SELECT id, kind, scenario_id, spec FROM questions ORDER BY id').map((r) => ({ ...r })), [
    { id: 'q1', kind: 'mc', scenario_id: null, spec: null },
    { id: 'q2', kind: 'text', scenario_id: null, spec: null },
    { id: 'q3', kind: 'numeric', scenario_id: null, spec: null },
  ])
  assert.equal(q('SELECT COUNT(*) AS n FROM responses r JOIN questions qq ON qq.id = r.question_id').n, 2)
  assert.equal(q('SELECT COUNT(*) AS n FROM run_questions rq JOIN questions qq ON qq.id = rq.question_id').n, 2)

  // the old tables are gone, nothing dangles, and the pre-upgrade copy exists and is readable
  const tables = dbmod.all(`SELECT name FROM sqlite_master WHERE type = 'table'`).map((t) => t.name)
  assert.ok(!tables.some((n) => n.endsWith('_old') || n === 'class_sessions'), tables.join(','))
  assert.equal(dbmod.all('PRAGMA foreign_key_check').length, 0)
  const backups = fs.readdirSync(path.join(process.env.DATA_DIR, 'backups')).filter((f) => f.startsWith('before-v2-'))
  assert.equal(backups.length, 1, 'a copy was saved before upgrading')
  assert.ok(backups[0].endsWith('.db.enc'), 'and it is encrypted')
  const opened = cph.cipher().decryptBytes(fs.readFileSync(path.join(process.env.DATA_DIR, 'backups', backups[0])))
  const plainCopy = path.join(process.env.DATA_DIR, 'restored-check.db')
  fs.writeFileSync(plainCopy, opened)
  const copy = new DatabaseSync(plainCopy, { readOnly: true })
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM class_sessions').get().n, 1, 'with the old structure and the old data inside')
  assert.equal(copy.prepare("SELECT email FROM users WHERE id = 'u1'").get().email, 'old1@pitt.edu')
  copy.close()
  fs.rmSync(plainCopy)

  // ---- the old plain text is gone from the files, not just hidden ----
  const u = rec.openUser(dbmod.get("SELECT * FROM users WHERE id = 'u1'"))
  assert.deepEqual([u.email, u.full_name], ['old1@pitt.edu', 'Olive Old'], 'still readable through the app')
  dbmod.run('PRAGMA wal_checkpoint(TRUNCATE)')
  for (const f of ['class.db', 'class.db-wal']) {
    const file = path.join(process.env.DATA_DIR, f)
    if (!fs.existsSync(file)) continue
    const bytes = fs.readFileSync(file).toString('latin1')
    for (const secret of ['old1@pitt.edu', 'Olive Old', '{"text":"hi"}']) assert.ok(!bytes.includes(secret), `${f} still contains ${secret}`)
  }
  assert.ok(!fs.readdirSync(path.join(process.env.DATA_DIR, 'backups')).some((f) => f.endsWith('.db')), 'no readable backup copies are left behind')
})

// ===========================================================================
console.log('Sign-in')
// ===========================================================================

await test('signed-out visitors get 401', async () => {
  assert.equal((await call('GET', '/me')).status, 401)
  assert.equal((await call('GET', '/instructor/sessions')).status, 401)
})

await test('rejects non-Pitt emails, but allows listed instructors', async () => {
  resetRateLimits()
  const bad = await call('POST', '/auth/request', { body: { email: 'student@gmail.com' } })
  assert.equal(bad.status, 400)
  assert.match(bad.data.error, /@pitt\.edu/)
  assert.equal((await call('POST', '/auth/request', { body: { email: 'outsider@example.com' } })).status, 200)
})

await test('asking for codes too fast is throttled', async () => {
  resetRateLimits()
  assert.equal((await call('POST', '/auth/request', { body: { email: 'fast@pitt.edu' } })).status, 200)
  assert.equal((await call('POST', '/auth/request', { body: { email: 'fast@pitt.edu' } })).status, 429)
})

await test('5 wrong guesses lock the code, even the right one then fails', async () => {
  resetRateLimits()
  await call('POST', '/auth/request', { body: { email: 'lock@pitt.edu' } })
  const right = lastCode('lock@pitt.edu')
  const wrong = right === '000000' ? '111111' : '000000'
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/auth/verify', { body: { email: 'lock@pitt.edu', code: wrong } })).status, 400)
  }
  assert.equal((await call('POST', '/auth/verify', { body: { email: 'lock@pitt.edu', code: right } })).status, 400)
})

await test('a code expires after 10 minutes and cannot be used twice', async () => {
  resetRateLimits()
  await call('POST', '/auth/request', { body: { email: 'slow@pitt.edu' } })
  const code = lastCode('slow@pitt.edu')
  const late = await atOffset(11 * 60_000, () => call('POST', '/auth/verify', { body: { email: 'slow@pitt.edu', code } }))
  assert.equal(late.status, 400)

  resetRateLimits()
  await call('POST', '/auth/request', { body: { email: 'once@pitt.edu' } })
  const c2 = lastCode('once@pitt.edu')
  assert.equal((await call('POST', '/auth/verify', { body: { email: 'once@pitt.edu', code: c2 } })).status, 200)
  assert.equal((await call('POST', '/auth/verify', { body: { email: 'once@pitt.edu', code: c2 } })).status, 400)
})

await test('codes and session tokens are stored hashed', async () => {
  resetRateLimits()
  await call('POST', '/auth/request', { body: { email: 'hash@pitt.edu' } })
  const code = lastCode('hash@pitt.edu')
  const row = dbmod.get('SELECT * FROM login_codes WHERE email = ?', rec.emailKey('hash@pitt.edu'))
  assert.ok(!row.email.includes('hash'), 'a pending sign-in is filed under a fingerprint, not the address')
  assert.notEqual(row.code_hash, code)
  assert.equal(row.code_hash.length, 64)
  const cookie = await signIn('tok@pitt.edu')
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM auth_sessions WHERE token_hash = ?', cookie.split('=')[1]).n, 0)
})

await test('sign-in works, roles come from INSTRUCTOR_EMAILS, logout and expiry end sessions', async () => {
  const cookie = await signIn('stu1@pitt.edu')
  const me = await call('GET', '/me', { cookie })
  assert.equal(me.data.user.email, 'stu1@pitt.edu')
  assert.equal(me.data.user.role, 'student')
  assert.equal((await call('GET', '/me', { cookie: await signIn('prof@pitt.edu') })).data.user.role, 'instructor')

  await call('POST', '/auth/logout', { cookie })
  assert.equal((await call('GET', '/me', { cookie })).status, 401)

  const c2 = await signIn('old@pitt.edu')
  assert.equal((await atOffset(151 * 86400_000, () => call('GET', '/me', { cookie: c2 }))).status, 401, 'a phone left alone for 150 days is signed out')
  // but using the app keeps it going: each visit starts the 150 days again
  const c3 = await signIn('lasting@pitt.edu', '10.30.0.1')
  assert.equal((await atOffset(100 * 86400_000, () => call('GET', '/me', { cookie: c3 }))).status, 200, 'still signed in after 100 days')
  assert.equal((await atOffset(200 * 86400_000, () => call('GET', '/me', { cookie: c3 }))).status, 200, 'and 100 days after that, because it was used in between')
})

await test('cross-site POSTs are refused', async () => {
  const cookie = await signIn('csrf@pitt.edu')
  const r = await call('PATCH', '/me', { cookie, body: { full_name: 'Evil Name' }, origin: 'https://evil.example' })
  assert.equal(r.status, 403)
})

// ===========================================================================
console.log('Settings, sections and preferences')
// ===========================================================================

const prof = await signIn('prof@pitt.edu')
const S = {}
const people = {}
for (const n of ['amy', 'bob', 'cat', 'dave', 'eve', 'zoe']) people[n] = await signIn(`${n}@pitt.edu`, `10.0.1.${n.length}${n.charCodeAt(0)}`)

await test('instructor defaults: 60 seconds, 1 + 1 points, and they can be changed', async () => {
  const g = await call('GET', '/instructor/settings', { cookie: prof })
  assert.deepEqual(g.data.settings, { default_timer_seconds: 60, default_points_participation: 1, default_points_correct: 1, attendance_rotate_seconds: 20, attendance_grace_seconds: 10, student_history_mode: 'scores', show_rank: 1, wall_enabled: 1, vibe_check_required: 1, game_mode: 0, game_participation_percent: 50, game_total_points: 1000, extra_accounts: '' })
  const bad = [{ default_timer_seconds: 3 }, { default_timer_seconds: 90.5 }, { default_points_correct: -1 }, { default_points_participation: 'x' }, { attendance_rotate_seconds: 5 }, { attendance_rotate_seconds: 20.5 }, { attendance_rotate_seconds: 500 }, { attendance_grace_seconds: 100 }, { attendance_grace_seconds: -1 }]
  for (const b of bad) assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: b })).status, 400, JSON.stringify(b))
  const ok = await call('PUT', '/instructor/settings', { cookie: prof, body: { default_timer_seconds: 90, default_points_correct: 2 } })
  assert.deepEqual(ok.data.settings, { default_timer_seconds: 90, default_points_participation: 1, default_points_correct: 2, attendance_rotate_seconds: 20, attendance_grace_seconds: 10, student_history_mode: 'scores', show_rank: 1, wall_enabled: 1, vibe_check_required: 1, game_mode: 0, game_participation_percent: 50, game_total_points: 1000, extra_accounts: '' })
  await call('PUT', '/instructor/settings', { cookie: prof, body: { default_timer_seconds: 60, default_points_correct: 1 } })
  assert.equal((await call('GET', '/instructor/settings', { cookie: people.amy })).status, 403)
})

await test('instructor manages sections; students only see active ones', async () => {
  S.a = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Section 1 (Tue/Thu 9:30)' } })).data.section
  S.b = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Section 2 (Tue/Thu 11:00)' } })).data.section
  S.old = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Fall 2025 Section' } })).data.section
  assert.equal((await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'section 1 (tue/thu 9:30)' } })).status, 409, 'duplicate names, ignoring case')
  assert.equal((await call('POST', '/instructor/sections', { cookie: people.amy, body: { name: 'Mine' } })).status, 403)
  await call('PATCH', `/instructor/sections/${S.old.id}`, { cookie: prof, body: { archived: true } })
  const seen = (await call('GET', '/sections', { cookie: people.amy })).data.sections.map((s) => s.name)
  assert.deepEqual(seen, ['Section 1 (Tue/Thu 9:30)', 'Section 2 (Tue/Thu 11:00)'])
})

await test('students choose their sections and a display theme; both persist', async () => {
  for (const n of ['amy', 'bob', 'cat', 'zoe']) {
    const r = await call('PATCH', '/me', { cookie: people[n], body: { section_ids: [S.a.id], full_name: n[0].toUpperCase() + n.slice(1) + ' Test' } })
    assert.equal(r.status, 200, JSON.stringify(r.data))
  }
  await call('PATCH', '/me', { cookie: people.dave, body: { section_ids: [S.b.id], full_name: 'Dave Test' } })
  await call('PATCH', '/me', { cookie: people.eve, body: { full_name: 'Eve Test' } }) // no section chosen

  assert.equal((await call('PATCH', '/me', { cookie: people.amy, body: { section_ids: ['nope'] } })).status, 400)
  assert.equal((await call('PATCH', '/me', { cookie: people.amy, body: { section_ids: [S.old.id] } })).status, 400, 'archived section')

  const p = await call('PATCH', '/me', { cookie: people.amy, body: { accent: 'teal', theme: 'dark' } })
  assert.equal(p.data.user.accent, 'teal')
  assert.equal(p.data.user.theme, 'dark')
  assert.deepEqual(p.data.user.section_ids, [S.a.id], 'unchanged by the preferences update')
  assert.equal((await call('PATCH', '/me', { cookie: people.amy, body: { accent: 'hotpink' } })).status, 400)
  assert.equal((await call('PATCH', '/me', { cookie: people.amy, body: { theme: 'neon' } })).status, 400)
  const fresh = await call('GET', '/me', { cookie: people.bob })
  assert.equal(fresh.data.user.accent, 'royal', 'defaults')
  assert.equal(fresh.data.user.theme, 'auto')
})

// ===========================================================================
console.log('Building a session')
// ===========================================================================

const add = (sessionId, body) => call('POST', `/instructor/sessions/${sessionId}/questions`, { cookie: prof, body })
let live
const Q = {}

await test('instructor creates live and quiz sessions', async () => {
  const bad = await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'x', mode: 'party' } })
  assert.equal(bad.status, 400)
  live = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Week 5: Accruals', mode: 'live' } })).data.session
  assert.equal(live.mode, 'live')
  assert.match(live.id, /^[a-z0-9]{8}$/)
})

await test('questions take two kinds of points, a timer, and defaults from settings', async () => {
  Q.mc = (await add(live.id, {
    kind: 'mc', prompt: 'Which account is debited when wages are accrued?',
    choices: ['Cash', 'Wages Expense', 'Wages Payable', 'Revenue'], correct: { index: 1 },
    points_participation: 1, points_correct: 2, timer_seconds: 30,
  })).data.question
  assert.equal(Q.mc.points, 3)
  assert.equal(Q.mc.timer_seconds, 30)

  Q.num = (await add(live.id, { kind: 'numeric', prompt: 'Accrued wages?', correct: { value: 12500, tolerance: 1 } })).data.question
  assert.equal(Q.num.points_participation, 1, 'default 1')
  assert.equal(Q.num.points_correct, 1, 'default 1')
  assert.equal(Q.num.timer_seconds, null, 'uses the default timer')

  Q.text = (await add(live.id, { kind: 'text', prompt: 'Name the account', correct: { accepted: ['Accounts Receivable', 'A/R'] }, points_participation: 0, points_correct: 2, timer_seconds: 0 })).data.question
  assert.equal(Q.text.timer_seconds, 0, 'no timer')

  Q.poll = (await add(live.id, { kind: 'mc', prompt: 'How confident are you?', choices: ['Very', 'Somewhat', 'Not'] })).data.question
  assert.equal(Q.poll.correct, null)
  assert.equal(Q.poll.points_correct, 0, 'a question with no right answer awards no "correct" points')
  assert.equal(Q.poll.points_participation, 1)
  assert.deepEqual([Q.mc, Q.num, Q.text, Q.poll].map((q) => q.position), [0, 1, 2, 3])
})

await test('bad questions are rejected', async () => {
  const b = (o) => add(live.id, { kind: 'mc', prompt: 'x', choices: ['a', 'b'], correct: { index: 0 }, ...o })
  assert.equal((await b({ choices: ['only one'] })).status, 400)
  assert.equal((await b({ correct: { index: 5 } })).status, 400)
  assert.equal((await b({ points_correct: -1 })).status, 400)
  assert.equal((await b({ timer_seconds: 2 })).status, 400)
  assert.equal((await b({ correct: null, points_correct: 2 })).status, 400, 'correct-answer points need a correct answer')
  assert.equal((await add(live.id, { kind: 'numeric', prompt: 'x', correct: { value: 'abc' } })).status, 400)
  assert.equal((await add(live.id, { kind: 'text', prompt: 'x', correct: { accepted: [] } })).status, 400)
})

await test('students cannot reach instructor routes', async () => {
  assert.equal((await call('GET', '/instructor/sessions', { cookie: people.amy })).status, 403)
  assert.equal((await call('POST', `/instructor/sessions/${live.id}/questions`, { cookie: people.amy, body: {} })).status, 403)
  assert.equal((await call('GET', `/instructor/sessions/${live.id}/questions-text`, { cookie: people.amy })).status, 403)
})

// ===========================================================================
console.log('Pasting and editing questions as text')
// ===========================================================================

const textOf = async (id) => (await call('GET', `/instructor/sessions/${id}/questions-text`, { cookie: prof })).data.text
const syncText = (id, text) => call('PUT', `/instructor/sessions/${id}/questions-text`, { cookie: prof, body: { text } })

await test('all questions show as one editable block, and saving it unchanged changes nothing', async () => {
  const text = await textOf(live.id)
  assert.match(text, /^1\. Which account is debited/)
  assert.match(text, /B\. Wages Expense \*/)
  assert.match(text, /answer: 12500 ± 1/)
  assert.match(text, /points: 1 \+ 2\ntime: 30\nid: /)
  assert.match(text, /time: none/)
  const r = await syncText(live.id, text)
  assert.deepEqual(r.data, { created: 0, updated: 4, deleted: 0 })
  assert.equal(await textOf(live.id), text)
})

await test('pasting a list of questions creates them all', async () => {
  const quiz = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Quiz 1', mode: 'quiz' } })).data.session
  Q.quiz = quiz
  const paste = `1. Which statement reports a company's financial position at a point in time?
A. Income statement
B. Balance sheet *
C. Statement of cash flows
points: 1 + 2

2. If wages of $4,000 are accrued, what is the debit to Wages Expense?
answer: 4,000

3. What is the term for amounts owed to suppliers?
answer: Accounts Payable | A/P`
  const r = await call('POST', `/instructor/sessions/${quiz.id}/import`, { cookie: prof, body: { text: paste } })
  assert.deepEqual(r.data, { created: 3 })
  const qs = (await call('GET', `/instructor/sessions/${quiz.id}`, { cookie: prof })).data.questions
  assert.deepEqual(qs.map((q) => q.kind), ['mc', 'numeric', 'text'])
  assert.deepEqual(qs[0].correct, { index: 1 })
  assert.equal(qs[1].points_correct, 1, 'default points applied')
  assert.deepEqual(qs[2].correct, { accepted: ['Accounts Payable', 'A/P'] })
  Q.q1 = qs[0]
  Q.q2 = qs[1]
  Q.q3 = qs[2]
})

await test('problems in pasted text are reported by line and nothing is saved', async () => {
  const before = await textOf(Q.quiz.id)
  const r = await call('POST', `/instructor/sessions/${Q.quiz.id}/import`, {
    cookie: prof,
    body: { text: '1. fine question\nanswer: 5\n\n2. broken\nA. one\n\n3. bad time\ntime: soon' },
  })
  assert.equal(r.status, 400)
  assert.equal(r.data.details.length, 2)
  assert.deepEqual(r.data.details.map((d) => d.line), [4, 8], 'points at the offending line')
  assert.equal(await textOf(Q.quiz.id), before, 'all or nothing')
  assert.equal((await call('POST', `/instructor/sessions/${Q.quiz.id}/import`, { cookie: prof, body: { text: '   ' } })).status, 400)
})

await test('editing the text updates, adds, reorders and removes questions', async () => {
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Scratch', mode: 'live' } })).data.session.id
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: '1. First\nanswer: 1\n\n2. Second\nanswer: 2\n\n3. Third\nanswer: 3' } })
  const blocks = (await textOf(sid)).split('\n\n')
  // reorder, reword one, delete one, add one
  const edited = [blocks[2], blocks[0].replace('First', 'First (reworded)'), '4. Brand new\nanswer: Bank | Cash'].join('\n\n')
  const r = await syncText(sid, edited)
  assert.deepEqual(r.data, { created: 1, updated: 2, deleted: 1 })
  const qs = (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions
  assert.deepEqual(qs.map((q) => q.prompt), ['Third', 'First (reworded)', 'Brand new'])
  assert.deepEqual(qs.map((q) => q.position), [0, 1, 2])
  assert.deepEqual(qs[2].correct, { accepted: ['Bank', 'Cash'] })
  assert.equal((await call('DELETE', `/instructor/sessions/${sid}`, { cookie: prof })).status, 200)
})

// ===========================================================================
console.log('Running a class (live questions)')
// ===========================================================================

let run1
const state = (cookie, runId) => call('GET', `/runs/${runId}/state`, { cookie })
const open = (runId, body) => call('POST', `/instructor/runs/${runId}/open`, { cookie: prof, body })
const answer = (cookie, runId, qid, a) => call('POST', `/runs/${runId}/answers`, { cookie, body: { answers: { [qid]: a } } })

await test('instructor starts a class for a section; one live class per section', async () => {
  run1 = (await call('POST', `/instructor/sessions/${live.id}/runs`, { cookie: prof, body: { section_id: S.a.id } })).data.run
  assert.equal(run1.section.name, 'Section 1 (Tue/Thu 9:30)')
  const clash = await call('POST', `/instructor/sessions/${Q.quiz.id}/runs`, { cookie: prof, body: { section_id: S.a.id } })
  assert.equal(clash.status, 409)
  assert.match(clash.data.error, /already has a class running/)
  assert.equal((await call('POST', `/instructor/sessions/${live.id}/runs`, { cookie: prof, body: { section_id: S.old.id } })).status, 400, 'archived')
})

await test('students find their section’s class without a code, and only theirs', async () => {
  const mine = (await call('GET', '/my/classes', { cookie: people.amy })).data.classes
  assert.deepEqual(mine.map((c) => [c.id, c.title]), [[run1.id, 'Week 5: Accruals']])
  assert.deepEqual((await call('GET', '/my/classes', { cookie: people.dave })).data.classes, [], 'other section')
  assert.deepEqual((await call('GET', '/my/classes', { cookie: people.eve })).data.classes, [], 'no section chosen')
  assert.equal((await state(people.amy, run1.id)).status, 200)
  const other = await state(people.dave, run1.id)
  assert.equal(other.status, 403)
  assert.match(other.data.error, /another section/)
  assert.equal((await answer(people.dave, run1.id, Q.mc.id, { index: 1 })).status, 403)
  assert.equal((await state(prof, run1.id)).status, 200, 'instructors can preview')
})

await test('nothing is visible until a question is asked, and keys never leak', async () => {
  assert.equal((await state(people.amy, run1.id)).data.questions.length, 0)
  await open(run1.id, { question_ids: [Q.mc.id] })
  const s = await state(people.amy, run1.id)
  assert.equal(s.data.questions.length, 1)
  assert.equal(JSON.stringify(s.data).includes('"correct"'), false, 'answer key in a student payload')
  assert.deepEqual(s.data.keys, {})
})

await test('each question has a timer: its own, the default, or none', async () => {
  let s = (await state(people.amy, run1.id)).data
  let q = s.questions[0]
  assert.equal(q.status, 'open')
  near(q.closes_at - s.now, 30_000, 'the question’s own 30 seconds')

  await open(run1.id, { question_ids: [Q.num.id] })
  s = (await state(people.amy, run1.id)).data
  q = s.questions.find((x) => x.id === Q.num.id)
  near(q.closes_at - s.now, 60_000, 'the default of 60 seconds')

  await open(run1.id, { question_ids: [Q.num.id], seconds: 120 })
  s = (await state(people.amy, run1.id)).data
  near(s.questions.find((x) => x.id === Q.num.id).closes_at - s.now, 120_000, 'a one-off override')

  await open(run1.id, { question_ids: [Q.text.id] })
  s = (await state(people.amy, run1.id)).data
  assert.equal(s.questions.find((x) => x.id === Q.text.id).closes_at, null, 'timer: none')
})

await test('opening a question closes the previous one', async () => {
  const s = (await state(people.amy, run1.id)).data
  const byId = Object.fromEntries(s.questions.map((q) => [q.id, q.status]))
  assert.equal(byId[Q.mc.id], 'closed')
  assert.equal(byId[Q.num.id], 'closed')
  assert.equal(byId[Q.text.id], 'open')
  assert.equal((await open(run1.id, { question_ids: [Q.mc.id, Q.num.id] })).status, 400, 'live classes ask one at a time')
})

await test('a correct answer earns both kinds of points; a wrong one earns only participation', async () => {
  await open(run1.id, { question_ids: [Q.mc.id] }) // 1 for answering + 2 for correct
  const right = (await answer(people.amy, run1.id, Q.mc.id, { index: 1 })).data.results[Q.mc.id]
  assert.equal(right.is_correct, true)
  assert.equal(right.score, 3)
  const wrong = (await answer(people.bob, run1.id, Q.mc.id, { index: 0 })).data.results[Q.mc.id]
  assert.equal(wrong.is_correct, false)
  assert.equal(wrong.score, 1, 'a question worth 1 + 2 gives an incorrect student 1 of 3')
  await answer(people.cat, run1.id, Q.mc.id, { index: 1 })
})

await test('students can change an answer while open, without making a second record', async () => {
  const r = await answer(people.bob, run1.id, Q.mc.id, { index: 1 })
  assert.equal(r.data.results[Q.mc.id].score, 3)
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM responses WHERE question_id = ? AND student_id = (SELECT id FROM users WHERE email = ?)', Q.mc.id, rec.emailKey('bob@pitt.edu')).n, 1)
  await answer(people.bob, run1.id, Q.mc.id, { index: 0 }) // back to wrong, for the grade tests
})

await test('malformed answers are rejected per question', async () => {
  const r = await call('POST', `/runs/${run1.id}/answers`, { cookie: people.amy, body: { answers: { [Q.mc.id]: { index: 9 }, nope: { index: 0 } } } })
  assert.equal(r.status, 200)
  assert.deepEqual(Object.keys(r.data.errors).sort(), ['nope', Q.mc.id].sort())
  assert.deepEqual(r.data.results, {})
  assert.equal((await call('POST', `/runs/${run1.id}/answers`, { cookie: people.amy, body: { answers: [] } })).status, 400)
})

await test('numeric tolerance and text matching', async () => {
  await open(run1.id, { question_ids: [Q.num.id], seconds: 0 })
  assert.equal((await answer(people.amy, run1.id, Q.num.id, { value: 12500 })).data.results[Q.num.id].score, 2)
  assert.equal((await answer(people.bob, run1.id, Q.num.id, { value: 12501 })).data.results[Q.num.id].is_correct, true)
  assert.equal((await answer(people.cat, run1.id, Q.num.id, { value: 12502 })).data.results[Q.num.id].score, 1)
  assert.equal((await answer(people.cat, run1.id, Q.num.id, { value: 'abc' })).data.errors[Q.num.id].length > 0, true)

  await open(run1.id, { question_ids: [Q.text.id] })
  assert.equal((await answer(people.amy, run1.id, Q.text.id, { text: '  accounts   RECEIVABLE ' })).data.results[Q.text.id].score, 2, 'text question is worth 0 + 2')
  assert.equal((await answer(people.cat, run1.id, Q.text.id, { text: 'payable' })).data.results[Q.text.id].score, 0)
})

await test('a question with no right answer gives everyone participation points', async () => {
  await open(run1.id, { question_ids: [Q.poll.id] })
  const r = (await answer(people.amy, run1.id, Q.poll.id, { index: 2 })).data.results[Q.poll.id]
  assert.equal(r.is_correct, null)
  assert.equal(r.score, 1)
})

await test('when the timer runs out the question closes, with a short grace period', async () => {
  await open(run1.id, { question_ids: [Q.mc.id], seconds: 20 })
  // 21s: the on-screen clock hit zero a second ago, but a tap that was already on its way still counts
  const inGrace = await atOffset(21_000, () => answer(people.cat, run1.id, Q.mc.id, { index: 1 }))
  assert.equal(inGrace.data.results[Q.mc.id].score, 3)
  // 22s: closed
  const late = await atOffset(22_000, () => answer(people.bob, run1.id, Q.mc.id, { index: 1 }))
  assert.match(late.data.errors[Q.mc.id], /closed/)
  assert.equal(Object.keys(late.data.results).length, 0)
  const s = (await atOffset(22_000, () => state(people.amy, run1.id))).data
  assert.equal(s.questions.find((q) => q.id === Q.mc.id).status, 'closed')
  // and the stored state really changed, so it stays closed
  assert.equal(dbmod.get('SELECT status FROM run_questions WHERE run_id = ? AND question_id = ?', run1.id, Q.mc.id).status, 'closed')
  // a question with no timer never expires
  await open(run1.id, { question_ids: [Q.text.id] })
  assert.equal((await atOffset(3 * 3600_000, () => state(people.amy, run1.id))).data.questions.find((q) => q.id === Q.text.id).status, 'open')
})

await test('the instructor can add time to an open question', async () => {
  await open(run1.id, { question_ids: [Q.mc.id], seconds: 30 })
  const before = (await state(people.amy, run1.id)).data.questions.find((q) => q.id === Q.mc.id).closes_at
  const r = await call('PATCH', `/instructor/runs/${run1.id}/questions/${Q.mc.id}`, { cookie: prof, body: { extend_seconds: 45 } })
  assert.equal(r.status, 200)
  const after = (await state(people.amy, run1.id)).data.questions.find((q) => q.id === Q.mc.id).closes_at
  assert.equal(after - before, 45_000)
  assert.equal((await call('PATCH', `/instructor/runs/${run1.id}/questions/${Q.mc.id}`, { cookie: prof, body: { extend_seconds: 2 } })).status, 400)
  await call('POST', `/instructor/runs/${run1.id}/close`, { cookie: prof, body: {} })
})

await test('the projector shows only a count until the instructor reveals results', async () => {
  const present = async () => (await call('GET', `/instructor/runs/${run1.id}/present`, { cookie: prof })).data
  let p = await present()
  assert.equal(p.focus.id, Q.mc.id, 'the most recently asked question')
  assert.equal(p.focus.results, null, 'no chart by default')
  assert.equal(p.focus.key, null)
  assert.equal(JSON.stringify(p).includes('by_choice'), false, 'no tallies in the payload at all')
  const row = p.questions.find((q) => q.id === Q.mc.id)
  assert.equal(row.answered, 3, 'answered count (amy, bob, cat)')
  assert.equal(p.summary.enrolled, 4, 'amy, bob, cat, zoe chose this section')

  const patch = (body) => call('PATCH', `/instructor/runs/${run1.id}/questions/${Q.mc.id}`, { cookie: prof, body })
  await patch({ show_results: true })
  p = await present()
  assert.deepEqual(p.focus.results.by_choice, { 0: 1, 1: 2 })
  assert.equal(p.focus.key, null, 'results shown, answer still hidden')
  assert.deepEqual((await state(people.amy, run1.id)).data.keys, {}, 'students see nothing yet')

  await patch({ reveal: true })
  p = await present()
  assert.deepEqual(p.focus.key, { index: 1 })
  assert.equal(p.focus.results.correct, 2)
  assert.deepEqual((await state(people.amy, run1.id)).data.keys[Q.mc.id], { index: 1 })

  await patch({ reveal: false, show_results: false })
  p = await present()
  assert.equal(p.focus.results, null)
})

await test('an answer can only be revealed after its question closes', async () => {
  await open(run1.id, { question_ids: [Q.poll.id] })
  const r = await call('PATCH', `/instructor/runs/${run1.id}/questions/${Q.poll.id}`, { cookie: prof, body: { reveal: true } })
  assert.equal(r.status, 409)
  const never = await call('PATCH', `/instructor/runs/${run1.id}/questions/${Q.q1.id}`, { cookie: prof, body: { reveal: true } })
  assert.equal(never.status, 409, 'a question from another session was never asked here')
  await call('POST', `/instructor/runs/${run1.id}/close`, { cookie: prof, body: {} })
})

const mcBody = (o) => ({
  kind: 'mc', prompt: Q.mc.prompt, choices: Q.mc.choices, correct: { index: 1 },
  points_participation: 1, points_correct: 2, timer_seconds: 30, ...o,
})
const putMc = (o) => call('PUT', `/instructor/questions/${Q.mc.id}`, { cookie: prof, body: mcBody(o) })

await test('correcting an answer key re-scores everyone who already answered', async () => {
  const sc = (email) => rec.openResponse(dbmod.get('SELECT * FROM responses WHERE run_id = ? AND question_id = ? AND student_id = (SELECT id FROM users WHERE email = ?)', run1.id, Q.mc.id, rec.emailKey(email)))
  assert.equal(sc('amy@pitt.edu').score, 3)
  assert.equal(sc('bob@pitt.edu').score, 1)
  // oops: the key should have been "Wages Payable" (index 2). Fix it.
  assert.equal((await putMc({ correct: { index: 2 } })).status, 200)
  assert.equal(sc('amy@pitt.edu').score, 1)
  assert.equal(sc('amy@pitt.edu').is_correct, 0)
  await putMc({}) // put it back
  assert.equal(sc('amy@pitt.edu').score, 3)
  // changing the points re-scores too: 1 + 2 -> 0 + 5
  await putMc({ points_participation: 0, points_correct: 5 })
  assert.equal(sc('amy@pitt.edu').score, 5)
  assert.equal(sc('bob@pitt.edu').score, 0)
  await putMc({})
  assert.equal(sc('bob@pitt.edu').score, 1)
})

await test('questions that already have answers can be reworded but not restructured', async () => {
  assert.equal((await putMc({ choices: ['Cash', 'Wages Expense'] })).status, 409, 'fewer choices')
  assert.equal((await putMc({ kind: 'numeric', choices: null, correct: { value: 1 } })).status, 409, 'different type')
  assert.equal((await putMc({ prompt: 'Reworded question', choices: ['Cash', 'Wages Expense', 'Wages Payable', 'Sales Revenue'] })).status, 200)
  // removing an answered question through the text block is refused, and nothing changes
  const text = await textOf(live.id)
  assert.equal((await syncText(live.id, text)).status, 200, 'saving as-is is fine')
  const withoutFirst = text.split('\n\n').slice(1).join('\n\n')
  const refused = await syncText(live.id, withoutFirst)
  assert.equal(refused.status, 409)
  assert.equal((await call('GET', `/instructor/sessions/${live.id}`, { cookie: prof })).data.questions.length, 4)
  await putMc({}) // restore
})

// ===========================================================================
console.log('Attendance')
// ===========================================================================

await test('attendance codes: closed, wrong, right, and a short window', async () => {
  const checkin = (cookie, code) => call('POST', `/runs/${run1.id}/checkin`, { cookie, body: { code } })
  assert.equal((await checkin(people.amy, '123456')).status, 409, 'closed')

  await call('PATCH', `/instructor/runs/${run1.id}`, { cookie: prof, body: { attendance_open: true } })
  const first = (await call('POST', `/instructor/runs/${run1.id}/attendance-code`, { cookie: prof })).data.code
  assert.match(first, /^\d{6}$/)
  const wrong = first === '000000' ? '111111' : '000000'
  assert.equal((await checkin(people.amy, wrong)).status, 400)
  assert.equal((await checkin(people.amy, first)).status, 200)
  assert.equal((await checkin(people.amy, first)).status, 200, 'checking in twice is harmless')

  // the default: a new code every 20 seconds, and the previous one still good for 10 more
  let second = first
  while (second === first) second = (await call('POST', `/instructor/runs/${run1.id}/attendance-code`, { cookie: prof })).data.code
  assert.equal((await checkin(people.bob, first)).status, 200, 'previous code, just after it was replaced')
  assert.equal((await atOffset(9_000, () => checkin(people.bob, first))).status, 200, 'previous code, 9s after it was replaced')
  assert.equal((await atOffset(11_000, () => checkin(people.cat, first))).status, 400, 'previous code, 11s after it was replaced')
  assert.equal((await atOffset(15_000, () => checkin(people.cat, second))).status, 200, 'current code, 15s into its 20s on screen')
  assert.equal((await atOffset(23_000, () => checkin(people.cat, second))).status, 200, 'current code, a little late (timer slack)')
  // the projector tab stopped refreshing: the code dies in seconds, not a minute
  assert.equal((await atOffset(25_000, () => checkin(people.zoe, second))).status, 400, 'current code, 25s old')
  assert.equal((await checkin(people.dave, second)).status, 403, 'wrong section')
})

await test('the instructor can make the check-in window stricter or looser, and it is exactly what they chose', async () => {
  const setTiming = (rotate, grace) => call('PUT', '/instructor/settings', { cookie: prof, body: { attendance_rotate_seconds: rotate, attendance_grace_seconds: grace } })
  // How old can a code be, in whole seconds, and still work? Tries the code at each age.
  const lifetimeOf = async (code, kind) => {
    let last = -1
    for (let sec = 0; sec <= 130; sec++) {
      resetRateLimits()
      const r = await atOffset(sec * 1000, () => call('POST', `/runs/${run1.id}/checkin`, { cookie: people.amy, body: { code } }))
      if (r.status === 200) last = sec
      else if (last >= 0) break
    }
    return last
  }
  const issue = async () => (await call('POST', `/instructor/runs/${run1.id}/attendance-code`, { cookie: prof })).data

  for (const [rotate, grace, label] of [[12, 6, 'strict'], [20, 10, 'standard'], [30, 20, 'relaxed']]) {
    assert.equal((await setTiming(rotate, grace)).status, 200)
    const a = await issue()
    assert.deepEqual([a.rotate_seconds, a.grace_seconds], [rotate, grace], 'the projector is told how often to rotate')
    // current code: good until the next one is due, plus 4s of slack for a slow timer
    assert.equal(await lifetimeOf(a.code, 'current'), rotate + 3, `${label}: the code on screen`)
    // once replaced, the old code lives only for the grace period
    const b = await issue()
    assert.notEqual(a.code, b.code)
    assert.equal(await lifetimeOf(a.code, 'previous'), grace - 1, `${label}: the previous code`)
  }
  // so the longest any code is usable (shown + grace) is 18s, 30s and 50s
  assert.equal(12 + 6, 18)
  assert.equal(20 + 10, 30)
  assert.equal(30 + 20, 50)
  await setTiming(20, 10)
})

await test('timing is reported to students and the projector, and bad values are refused', async () => {
  assert.deepEqual((await state(people.amy, run1.id)).data.attendance_window, { rotate_seconds: 20, grace_seconds: 10 })
  assert.deepEqual((await call('GET', `/instructor/runs/${run1.id}/present`, { cookie: prof })).data.attendance_window, { rotate_seconds: 20, grace_seconds: 10 })
  for (const bad of [{ attendance_rotate_seconds: 7 }, { attendance_rotate_seconds: 121 }, { attendance_rotate_seconds: '20' }, { attendance_grace_seconds: 61 }, { attendance_grace_seconds: 1.5 }]) {
    assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: bad })).status, 400, JSON.stringify(bad))
  }
  assert.equal((await call('PUT', '/instructor/settings', { cookie: people.amy, body: { attendance_rotate_seconds: 10 } })).status, 403, 'students cannot change it')
  assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: { attendance_grace_seconds: 0 } })).status, 200, 'no grace at all is allowed')
  assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: { attendance_grace_seconds: 10 } })).status, 200)
})

await test('the big screen shows the check-in code or a question, whichever the instructor did last', async () => {
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Big screen section' } })).data.section
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Big screen', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 0 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  const shown = async () => (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data.run
  const patch = (body, cookie = prof) => call('PATCH', `/instructor/runs/${run.id}`, { cookie, body })

  assert.deepEqual([(await shown()).attendance_open, (await shown()).show_attendance], [false, false])
  await patch({ attendance_open: true })
  assert.deepEqual([(await shown()).attendance_open, (await shown()).show_attendance], [true, true], 'opening attendance puts the code on the big screen')

  await open(run.id, { question_ids: [q.id], seconds: 0 })
  assert.deepEqual([(await shown()).attendance_open, (await shown()).show_attendance], [true, false], 'asking a question takes it back, and attendance stays open for latecomers')

  assert.equal((await patch({ show_attendance: true })).status, 200)
  assert.equal((await shown()).show_attendance, true, 'the code can be brought back without closing and reopening')
  await patch({ focus_question_id: q.id })
  assert.equal((await shown()).show_attendance, false, 'pinning a question to the projector does the same as asking one')

  await patch({ attendance_open: false })
  assert.deepEqual([(await shown()).attendance_open, (await shown()).show_attendance], [false, false])
  assert.equal((await patch({ show_attendance: true })).status, 409, 'there is no code to show while attendance is closed')
  await patch({ attendance_open: true })
  assert.equal((await shown()).show_attendance, true, 'reopening shows it again')

  assert.equal((await patch({ show_attendance: false }, people.amy)).status, 403, 'students cannot change it')
  await patch({ status: 'ended' })
})

await test('students cannot read the attendance code, and guessing is rate limited', async () => {
  const s = await state(people.amy, run1.id)
  assert.equal(JSON.stringify(s.data).includes('att_'), false)
  assert.equal(JSON.stringify((await call('GET', '/my/classes', { cookie: people.amy })).data).includes('att_'), false)
  let blocked = false
  for (let i = 0; i < 15; i++) {
    const r = await call('POST', `/runs/${run1.id}/checkin`, { cookie: people.zoe, body: { code: String(100000 + i) } })
    if (r.status === 429) blocked = true
  }
  assert.ok(blocked)
})

// ===========================================================================
console.log('A quiz: many questions at once, one timer')
// ===========================================================================

let quizRun
await test('a quiz opens every question together under one timer', async () => {
  quizRun = (await call('POST', `/instructor/sessions/${Q.quiz.id}/runs`, { cookie: prof, body: { section_id: S.b.id } })).data.run
  assert.equal(quizRun.mode, 'quiz')
  assert.equal((await state(people.dave, quizRun.id)).data.questions.length, 0)

  // default: 60s for each of the 3 questions = 3 minutes in total
  assert.equal((await open(quizRun.id, {})).status, 200)
  const s = (await state(people.dave, quizRun.id)).data
  assert.equal(s.questions.length, 3)
  assert.equal(s.questions.every((q) => q.status === 'open'), true)
  assert.equal(new Set(s.questions.map((q) => q.closes_at)).size, 1, 'one shared deadline')
  near(s.questions[0].closes_at - s.now, 180_000, 'three questions at the default 60s each')
  assert.equal(JSON.stringify(s).includes('"correct"'), false)
})

await test('a quiz is submitted in one request; some answers can fail without losing the rest', async () => {
  const r = await call('POST', `/runs/${quizRun.id}/answers`, {
    cookie: people.dave,
    body: { answers: { [Q.q1.id]: { index: 1 }, [Q.q2.id]: { value: 4000 }, [Q.q3.id]: { text: '' } } },
  })
  assert.equal(r.status, 200)
  assert.equal(r.data.results[Q.q1.id].score, 3)
  assert.equal(r.data.results[Q.q2.id].score, 2)
  assert.ok(r.data.errors[Q.q3.id], 'the empty answer is reported')
  const r2 = await call('POST', `/runs/${quizRun.id}/answers`, { cookie: people.dave, body: { answers: { [Q.q3.id]: { text: 'a/p' } } } })
  assert.equal(r2.data.results[Q.q3.id].is_correct, true)
  assert.equal(Object.keys((await state(people.dave, quizRun.id)).data.responses).length, 3)
})

await test('extending a quiz extends every question; the quiz closes together when time is up', async () => {
  const before = (await state(people.dave, quizRun.id)).data.questions.map((q) => q.closes_at)
  await call('PATCH', `/instructor/runs/${quizRun.id}/questions/${Q.q1.id}`, { cookie: prof, body: { extend_seconds: 60 } })
  const after = (await state(people.dave, quizRun.id)).data.questions.map((q) => q.closes_at)
  assert.deepEqual(after.map((a, i) => a - before[i]), [60_000, 60_000, 60_000])
  const late = await atOffset(10 * 60_000, () => state(people.dave, quizRun.id))
  assert.equal(late.data.questions.every((q) => q.status === 'closed'), true)
})

await test('the projector shows a quiz overview; the instructor can pin one question to review', async () => {
  const fetchPresent = async () => (await call('GET', `/instructor/runs/${quizRun.id}/present`, { cookie: prof })).data
  let p = await fetchPresent()
  assert.equal(p.focus, null, 'overview')
  assert.equal(p.summary.students_answered, 1)
  await call('PATCH', `/instructor/runs/${quizRun.id}`, { cookie: prof, body: { focus_question_id: Q.q2.id } })
  p = await fetchPresent()
  assert.equal(p.focus.id, Q.q2.id)
  assert.equal(p.focus.results, null, 'still no chart')
  await call('PATCH', `/instructor/runs/${quizRun.id}/reveal`, { cookie: prof, body: { reveal: true } })
  assert.deepEqual(Object.keys((await state(people.dave, quizRun.id)).data.keys).sort(), [Q.q1.id, Q.q2.id, Q.q3.id].sort(), 'reveal all')
  assert.equal((await call('PATCH', `/instructor/runs/${quizRun.id}`, { cookie: prof, body: { focus_question_id: 'bogus' } })).status, 400)
})

// ===========================================================================
console.log('Running the same session again')
// ===========================================================================

let run2
await test('the same session runs for another section without disturbing earlier scores', async () => {
  const amyScores = () => dbmod.all('SELECT * FROM responses WHERE run_id = ? AND student_id = (SELECT id FROM users WHERE email = ?) ORDER BY question_id', run1.id, rec.emailKey('amy@pitt.edu')).map(rec.openResponse).map((r) => ({ question_id: r.question_id, score: r.score }))
  const amyBefore = amyScores()
  // Section 2 still has the quiz running; the app refuses a second class there until it ends
  const blocked = await call('POST', `/instructor/sessions/${live.id}/runs`, { cookie: prof, body: { section_id: S.b.id } })
  assert.equal(blocked.status, 409)
  await call('PATCH', `/instructor/runs/${quizRun.id}`, { cookie: prof, body: { status: 'ended' } })
  run2 = (await call('POST', `/instructor/sessions/${live.id}/runs`, { cookie: prof, body: { section_id: S.b.id } })).data.run
  // questions start fresh in the new run
  assert.equal((await state(people.dave, run2.id)).data.questions.length, 0)
  await open(run2.id, { question_ids: [Q.mc.id] })
  assert.equal((await answer(people.dave, run2.id, Q.mc.id, { index: 0 })).data.results[Q.mc.id].score, 1)
  await open(run2.id, { question_ids: [Q.num.id], seconds: 0 })
  assert.equal((await answer(people.dave, run2.id, Q.num.id, { value: 12500 })).data.results[Q.num.id].score, 2)

  assert.deepEqual(amyScores(), amyBefore)
  // run 1 is still as it was left; run 2 has its own state
  assert.equal((await state(people.amy, run1.id)).data.questions.find((q) => q.id === Q.num.id).status, 'closed')
  assert.equal((await state(people.dave, run2.id)).data.questions.find((q) => q.id === Q.num.id).status, 'open')
})

await test('the gradebook covers every section; absent students get zero; possible points follow what was asked', async () => {
  await call('PATCH', `/instructor/runs/${run1.id}`, { cookie: prof, body: { status: 'ended' } })
  const g = (await call('GET', `/instructor/sessions/${live.id}/grades`, { cookie: prof })).data
  assert.equal(g.runs.length, 2)
  const by = Object.fromEntries(g.rows.map((r) => [r.username, r]))

  // run 1 asked all four questions (possible: 3 + 2 + 2 + 1 = 8); run 2 asked only mc and num (3 + 2 = 5)
  assert.equal(by.amy.possible, 8)
  assert.equal(by.dave.possible, 5)
  assert.equal(by.amy.section, 'Section 1 (Tue/Thu 9:30)')
  assert.equal(by.dave.section, 'Section 2 (Tue/Thu 11:00)')

  // amy: mc 3, num 2, text 2, poll 1
  assert.equal(by.amy.earned, 8)
  assert.equal(by.amy.attended, true)
  assert.deepEqual([by.amy.scores[Q.mc.id], by.amy.scores[Q.num.id], by.amy.scores[Q.text.id], by.amy.scores[Q.poll.id]], [3, 2, 2, 1])
  // bob: mc wrong (1), num right (2), text unanswered (0)
  assert.equal(by.bob.earned, 3)
  assert.equal(by.bob.attended, true, 'checked in with the previous code')
  // zoe is enrolled in section 1 but never answered or checked in: she still appears, with zero
  assert.equal(by.zoe.earned, 0)
  assert.equal(by.zoe.possible, 8)
  assert.equal(by.zoe.attended, false)
  assert.equal(by.zoe.percent, 0)
  // dave answered in section 2's run; questions that run never asked are not-applicable (null), not zero
  assert.equal(by.dave.earned, 3)
  assert.equal(by.dave.scores[Q.text.id], null)
  assert.equal(by.dave.percent, 60)
  // eve chose no section and attended nothing: not listed. The instructor is never graded.
  assert.equal(by.eve, undefined)
  assert.equal(by.prof, undefined)
  assert.deepEqual(g.columns.map((c) => c.label), ['Q1', 'Q2', 'Q3', 'Q4'])
})

await test('running the same session again for the same section counts each student’s best score', async () => {
  const run3 = (await call('POST', `/instructor/sessions/${live.id}/runs`, { cookie: prof, body: { section_id: S.a.id } })).data.run
  await open(run3.id, { question_ids: [Q.mc.id] })
  // amy answers WORSE the second time; her recorded score must not drop
  assert.equal((await answer(people.amy, run3.id, Q.mc.id, { index: 0 })).data.results[Q.mc.id].score, 1)
  // zoe answers for the first time
  assert.equal((await answer(people.zoe, run3.id, Q.mc.id, { index: 1 })).data.results[Q.mc.id].score, 3)
  const g = (await call('GET', `/instructor/sessions/${live.id}/grades`, { cookie: prof })).data
  const by = Object.fromEntries(g.rows.map((r) => [r.username, r]))
  assert.equal(by.amy.scores[Q.mc.id], 3, 'best of the two runs')
  assert.equal(by.zoe.scores[Q.mc.id], 3)
  assert.equal(by.zoe.earned, 3)
  await call('PATCH', `/instructor/runs/${run3.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('ending a class closes its questions and attendance; ended classes cannot be reopened', async () => {
  const c = (await call('GET', `/instructor/runs/${run1.id}`, { cookie: prof })).data
  assert.equal(c.run.status, 'ended')
  assert.equal(c.run.attendance_open, false)
  assert.equal(c.questions.every((q) => q.status !== 'open'), true)
  assert.equal((await open(run1.id, { question_ids: [Q.mc.id] })).status, 409)
  assert.equal((await answer(people.amy, run1.id, Q.mc.id, { index: 1 })).status, 409)
  assert.deepEqual((await call('GET', '/my/classes', { cookie: people.amy })).data.classes, [])
})

await test('the copy-and-paste export is a clean table', async () => {
  const g = (await call('GET', `/instructor/sessions/${live.id}/grades`, { cookie: prof })).data
  const m = toMatrix(g)
  assert.deepEqual(m[0], ['Student', 'Username', 'Email', 'Section', 'Attended', 'Q1', 'Q2', 'Q3', 'Q4', 'Points', 'Possible', 'Percent'])
  // dave: never checked in; his class asked only the first two questions, so Q3 and Q4 are blank (not zero)
  assert.deepEqual(m.find((r) => r[1] === 'dave'), ['Dave Test', 'dave', 'dave@pitt.edu', 'Section 2 (Tue/Thu 11:00)', 0, 1, 2, '', '', 3, 5, 60])
  assert.equal(toTSV(m).split('\n').length, g.rows.length + 1)
  assert.equal(toCSV([['a,b', 'say "hi"']]), '"a,b","say ""hi"""')
  assert.equal(toMatrix(g, { perQuestion: false })[0].length, 8)
})


// ===========================================================================
console.log('Accounting problems')
// ===========================================================================

const idOf = async (cookie) => (await call('GET', '/me', { cookie })).data.user.id
const editor = async (sid) => (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data
const tpl = (id) => TEMPLATES.find((t) => t.id === id).text
// What THIS student's numbers are, computed independently of the server from the same definitions.
const envOf = (q, scenario, studentId) => sim.buildEnv({ id: q.id, defs: q.defs, same: q.same }, scenario, studentId)
const keyOf = (q, scenario, studentId) => sim.keyFor(q.kind, q.spec, envOf(q, scenario, studentId))

// a perfect answer, built from the key
const perfect = (q, key) => {
  if (q.kind === 'journal') {
    return { entries: key.entries.map((e) => e.lines.map((l) => ({ account: l.names[0], side: l.side, amount: l.amount }))) }
  }
  if (q.kind === 'taccount') {
    return { accounts: Object.fromEntries(key.accounts.map((a) => [a.name, { debits: a.debits, credits: a.credits, balance: a.balance }])) }
  }
  return { cells: Object.fromEntries(Object.entries(key.cells).map(([id, c]) => [id, c.value])) }
}

let acct
const A = {}
const ids = {}
let acctRun

await test('a multi-step scenario is created from pasted text: one story, three stages', async () => {
  acct = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Adjusting entries lab', mode: 'live' } })).data.session
  const r = await call('POST', `/instructor/sessions/${acct.id}/import`, { cookie: prof, body: { text: tpl('scenario') } })
  assert.deepEqual(r.data, { created: 3 })
  const ed = await editor(acct.id)
  assert.equal(ed.scenarios.length, 1)
  assert.equal(ed.scenarios[0].title, 'Hartwell Consulting')
  assert.deepEqual(ed.questions.map((q) => q.kind), ['journal', 'taccount', 'statement'])
  assert.equal(new Set(ed.questions.map((q) => q.scenario_id)).size, 1)
  assert.deepEqual(ed.questions.map((q) => q.correct), [{ sim: true }, { sim: true }, { sim: true }])
  ;[A.j, A.t, A.s] = ed.questions
  A.scenario = ed.scenarios[0]
  for (const n of ['amy', 'bob', 'cat', 'zoe']) ids[n] = await idOf(people[n])
})

await test('every student gets their own numbers, the same ones every time, and never the key', async () => {
  acctRun = (await call('POST', `/instructor/sessions/${acct.id}/runs`, { cookie: prof, body: { section_id: S.a.id } })).data.run
  await open(acctRun.id, { question_ids: [A.j.id] })

  const seen = {}
  for (const n of ['amy', 'bob', 'cat', 'zoe']) {
    const d = (await state(people[n], acctRun.id)).data
    const again = (await state(people[n], acctRun.id)).data
    seen[n] = d.questions[0]
    assert.equal(d.questions[0].background, again.questions[0].background, 'the same student sees the same numbers every time')
    assert.match(d.questions[0].background, /Hartwell Consulting earned \$[\d,]+ in fees/, 'placeholders were filled in')
    assert.doesNotMatch(d.questions[0].background, /[{}]/)
    // the view has the entry slots and the account list, never the key
    assert.deepEqual(d.questions[0].sim.entries, [{ label: 'Dec 31' }])
    assert.equal(JSON.stringify(d.questions[0].sim).includes('Wages'), false)
    assert.ok(d.chart.some((g) => g.accounts.includes('Wages Payable')), 'the account list is included')
    assert.equal(d.keys[A.j.id], undefined)
  }
  assert.ok(new Set(Object.values(seen).map((q) => q.background)).size > 1, 'students differ')
  // and what the server shows matches what we compute independently
  const env = envOf(A.j, A.scenario, ids.amy)
  assert.ok(seen.amy.background.includes(sim.fmtNum(env.rev)))
})

await test('later stages stay hidden until the instructor releases them', async () => {
  const s0 = (await state(people.amy, acctRun.id)).data
  assert.deepEqual(s0.questions.map((q) => q.kind), ['journal'])
  const early = await call('POST', `/runs/${acctRun.id}/answers`, { cookie: people.amy, body: { answers: { [A.t.id]: perfect(A.t, keyOf(A.t, A.scenario, ids.amy)) } } })
  assert.match(early.data.errors[A.t.id], /not open/)
})

const submit = (who, q, ans) => call('POST', `/runs/${acctRun.id}/answers`, { cookie: people[who], body: { answers: { [q.id]: ans } } })

await test('a journal entry is graded against THIS student’s numbers, with partial credit', async () => {
  const key = (n) => keyOf(A.j, A.scenario, ids[n])
  const full = (await submit('amy', A.j, perfect(A.j, key('amy')))).data.results[A.j.id]
  assert.equal(full.credit, 1)
  assert.equal(full.is_correct, true)
  assert.equal(full.score, 2, 'default 1 + 1')

  // half the entry right: the debit only
  const half = perfect(A.j, key('bob'))
  half.entries[0] = [half.entries[0][0]]
  const h = (await submit('bob', A.j, half)).data.results[A.j.id]
  assert.equal(h.credit, 0.5)
  assert.equal(h.is_correct, false)
  assert.equal(h.score, 1.5, '1 for answering + half of the 1 for correct')

  // right accounts, wrong amounts: participation points only
  const wrong = perfect(A.j, key('cat'))
  wrong.entries[0] = wrong.entries[0].map((l) => ({ ...l, amount: l.amount + 1 }))
  const w = (await submit('cat', A.j, wrong)).data.results[A.j.id]
  assert.equal(w.credit, 0)
  assert.equal(w.score, 1)

  // someone ELSE's amounts do not work for you (unless the two happen to have identical numbers)
  const envA = envOf(A.j, A.scenario, ids.amy)
  const envZ = envOf(A.j, A.scenario, ids.zoe)
  if (envA.rate * envA.days !== envZ.rate * envZ.days) {
    const borrowed = (await submit('zoe', A.j, perfect(A.j, key('amy')))).data.results[A.j.id]
    assert.equal(borrowed.credit, 0, 'amy’s numbers on zoe’s account')
  }
  // zoe answers properly
  assert.equal((await submit('zoe', A.j, perfect(A.j, key('zoe')))).data.results[A.j.id].credit, 1)
})

await test('malformed accounting answers are refused with a readable message', async () => {
  for (const bad of [{ entries: [] }, { entries: [[]] }, { entries: [[{ account: 'Cash', side: 'D', amount: 'lots' }]] }, null, 'nonsense']) {
    const r = await submit('amy', A.j, bad)
    assert.ok(r.data.errors[A.j.id], JSON.stringify(bad))
  }
  assert.equal(Object.keys((await state(people.amy, acctRun.id)).data.responses).length, 1, 'her good answer is untouched')
})

await test('T-account and statement stages are graded the same way', async () => {
  await open(acctRun.id, { question_ids: [A.t.id] })
  const tk = (n) => keyOf(A.t, A.scenario, ids[n])
  assert.equal((await submit('amy', A.t, perfect(A.t, tk('amy')))).data.results[A.t.id].credit, 1)
  const t = tk('bob')
  const bobT = perfect(A.t, t)
  bobT.accounts['Wages Payable'].balance = { side: 'D', amount: bobT.accounts['Wages Payable'].balance.amount } // wrong side
  const g = (await submit('bob', A.t, bobT)).data.results[A.t.id]
  // Wages Expense: debit + balance; Wages Payable: credit + balance: 4 items, 1 wrong
  assert.equal(g.credit, 0.75)

  const view = (await state(people.amy, acctRun.id)).data.questions.find((q) => q.id === A.t.id).sim
  assert.equal(view.entries.length, 1, 'the transaction to post is shown')
  assert.equal(view.accounts.length, 2)
  assert.equal(JSON.stringify(view.accounts).includes('balance'), false, 'balances are not given away')

  await open(acctRun.id, { question_ids: [A.s.id] })
  const sk = (n) => keyOf(A.s, A.scenario, ids[n])
  assert.equal((await submit('amy', A.s, perfect(A.s, sk('amy')))).data.results[A.s.id].credit, 1)
  const bobS = perfect(A.s, sk('bob'))
  const firstBlank = Object.keys(bobS.cells)[0]
  bobS.cells[firstBlank] += 5
  near((await submit('bob', A.s, bobS)).data.results[A.s.id].credit, 2 / 3, 'one of three blanks wrong', 0.001)
  const sview = (await state(people.amy, acctRun.id)).data.questions.find((q) => q.id === A.s.id)
  assert.equal(sview.sim.rows.flatMap((r) => r.cells || []).filter((c) => c.mode === 'blank').length, 3)
  assert.match(sview.sim.title, /Hartwell Consulting/)
})

await test('the projector shows one worked example, and a count of how many got it all, some, or none', async () => {
  await call('POST', `/instructor/runs/${acctRun.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${acctRun.id}`, { cookie: prof, body: { focus_question_id: A.j.id } })
  const q = async () => (await call('GET', `/instructor/runs/${acctRun.id}/present`, { cookie: prof })).data
  let p = await q()
  assert.equal(p.focus.results, null, 'no results until asked')
  assert.match(p.focus.background, /Hartwell Consulting earned \$/)
  assert.equal(p.focus.sim.entries.length, 1)
  assert.equal(p.focus.key, null)

  await call('PATCH', `/instructor/runs/${acctRun.id}/questions/${A.j.id}`, { cookie: prof, body: { show_results: true, reveal: true } })
  p = await q()
  // stage 1: amy and zoe full, bob half, cat none
  assert.deepEqual([p.focus.results.total, p.focus.results.full, p.focus.results.partial, p.focus.results.none], [4, 2, 1, 1])
  assert.equal(p.focus.results.avg, (1 + 1 + 0.5 + 0) / 4)
  assert.equal(p.focus.key.entries[0].lines.length, 2, 'the example answer is shown once revealed')
})

await test('after the reveal each student sees THEIR key and a line-by-line review; before it, nothing', async () => {
  const bobView = (await state(people.bob, acctRun.id)).data
  assert.ok(bobView.keys[A.j.id], 'revealed')
  assert.deepEqual(bobView.keys[A.j.id], keyOf(A.j, A.scenario, ids.bob), 'bob’s own key')
  const lines = bobView.reviews[A.j.id].entries[0].lines
  assert.equal(lines.length, 1)
  assert.equal(lines[0].ok, true, 'his debit was right')
  assert.equal(bobView.reviews[A.j.id].entries[0].missing.length, 1, 'and the credit he left out')
  // stage 2 was not revealed: no key, no review
  assert.equal(bobView.keys[A.t.id], undefined)
  assert.equal(bobView.reviews[A.t.id], undefined)
})

await test('changing the scenario’s numbers re-scores everyone, and changing them back restores their grades', async () => {
  const score = () => rec.openResponse(dbmod.get('SELECT * FROM responses WHERE run_id = ? AND question_id = ? AND student_id = ?', acctRun.id, A.j.id, ids.amy))
  assert.equal(score().credit, 1)
  const original = await textOf(acct.id)
  const edited = original.replace('let rate = random 150..250 step 10', 'let rate = random 1000..2000 step 10')
  assert.notEqual(edited, original)
  const r = await syncText(acct.id, edited)
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(score().credit, 0, 'amy’s numbers changed, so her old answer no longer matches')
  assert.equal(score().score, 1, 'participation points remain')
  // her screen now shows her new numbers
  const nowSeen = (await state(people.amy, acctRun.id)).data.questions[0].background
  assert.match(nowSeen, /\$1,\d{3} per day|\$2,000 per day/)
  // put it back: the old answer is right again
  await syncText(acct.id, original)
  assert.equal(score().credit, 1)
  assert.equal(score().score, 2)
})

await test('round trip: the problems become text and back with nothing changed, ids and answers intact', async () => {
  const text = await textOf(acct.id)
  assert.match(text, /^Scenario: Hartwell Consulting\nid: /)
  assert.match(text, /type: journal\nentry: Dec 31\nDr Wages Expense \| rate \* days/)
  assert.match(text, /row: Net income \| \? rev - rent - rate \* days \| double/)
  const before = await editor(acct.id)
  const r = await syncText(acct.id, text)
  assert.deepEqual(r.data, { created: 0, updated: 3, deleted: 0 })
  const after = await editor(acct.id)
  assert.deepEqual(after.scenarios.map((s) => s.id), before.scenarios.map((s) => s.id), 'the scenario kept its id')
  assert.deepEqual(after.questions.map((q) => q.id), before.questions.map((q) => q.id))
  assert.equal(await textOf(acct.id), text)
})

await test('a problem that has answers can change its numbers and wording but not its structure', async () => {
  const text = await textOf(acct.id)
  // add a second entry to stage 1 (the journal problem)
  const twoEntries = text.replace('Cr Wages Payable | rate * days\npoints:', 'Cr Wages Payable | rate * days\nentry: Extra\nDr Rent Expense | 5\nCr Cash | 5\npoints:')
  assert.notEqual(twoEntries, text, 'the edit applied')
  const r = await syncText(acct.id, twoEntries)
  assert.equal(r.status, 409)
  assert.match(r.data.error, /can’t be added or removed/)
  assert.equal(await textOf(acct.id), text, 'nothing changed')
  const reworded = text.replace('Stage 1. Record', 'Stage 1: record')
  assert.equal((await syncText(acct.id, reworded)).status, 200)
})

await test('unbalanced entries are rejected with the numbers, and nothing is saved', async () => {
  const before = await textOf(acct.id)
  const r = await call('POST', `/instructor/sessions/${acct.id}/import`, {
    cookie: prof,
    body: { text: '1. Bad entry\ntype: journal\nentry: x\nDr Cash | 100\nCr Sales Revenue | 90' },
  })
  assert.equal(r.status, 400)
  assert.match(r.data.details[0].message, /doesn't balance/)
  assert.equal(await textOf(acct.id), before)
})

await test('an ordinary number question can use a formula, so every student gets a different right answer', async () => {
  const fs_ = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Interest', mode: 'live' } })).data.session
  await call('POST', `/instructor/sessions/${fs_.id}/import`, { cookie: prof, body: { text: tpl('formula') + '\n\n2. Same for everyone: what is 5 + 5?\nanswer: 10' } })
  const ed = await editor(fs_.id)
  const [fq, plain] = ed.questions
  assert.equal(fq.kind, 'numeric')
  assert.equal(typeof fq.correct.value, 'string', 'the key is a formula')
  await call('PATCH', `/instructor/runs/${run2.id}`, { cookie: prof, body: { status: 'ended' } }) // Section 2's earlier class
  const run = (await call('POST', `/instructor/sessions/${fs_.id}/runs`, { cookie: prof, body: { section_id: S.b.id } })).data.run
  await open(run.id, { question_ids: [fq.id], seconds: 0 })
  const dId = await idOf(people.dave)
  const env = envOf(fq, null, dId)
  const right = Math.round(env.principal * (env.rate / 100) * env.months / 12 * 100) / 100
  const st = (await state(people.dave, run.id)).data.questions[0]
  assert.ok(st.prompt.includes(sim.fmtNum(env.principal)) && st.prompt.includes(`${env.months} months`), 'prompt carries his numbers')
  const good = (await call('POST', `/runs/${run.id}/answers`, { cookie: people.dave, body: { answers: { [fq.id]: { value: right } } } })).data.results[fq.id]
  assert.equal(good.credit, 1)
  const off = (await call('POST', `/runs/${run.id}/answers`, { cookie: people.dave, body: { answers: { [fq.id]: { value: right + 5 } } } })).data.results[fq.id]
  assert.equal(off.credit, 0)
  const near = (await call('POST', `/runs/${run.id}/answers`, { cookie: people.dave, body: { answers: { [fq.id]: { value: right + 0.4 } } } })).data.results[fq.id]
  assert.equal(near.credit, 1, 'within the ±0.5 tolerance')
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${run.id}/questions/${fq.id}`, { cookie: prof, body: { reveal: true } })
  assert.equal((await state(people.dave, run.id)).data.keys[fq.id].value, right, 'the revealed answer is his own')
  // everyone's right answer differs, so the projector counts right/wrong instead of listing answers
  const shown = (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data.focus
  assert.deepEqual([shown.results.total, shown.results.full, shown.results.none], [1, 1, 0])
  assert.deepEqual(shown.results.top, [])
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('"numbers: same" gives every student identical numbers', async () => {
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Same numbers', mode: 'live' } })).data.session.id
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: '1. Revenue is ${x}.\nlet x = random 1000..99999\nnumbers: same\nanswer: x' } })
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Same-numbers section' } })).data.section
  for (const n of ['amy', 'bob', 'cat']) await call('PATCH', '/me', { cookie: people[n], body: { section_ids: [sec.id] } })
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  const q = (await editor(sid)).questions[0]
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  const prompts = []
  for (const n of ['amy', 'bob', 'cat']) prompts.push((await state(people[n], run.id)).data.questions[0].prompt)
  assert.equal(new Set(prompts).size, 1)
  for (const n of ['amy', 'bob', 'cat']) await call('PATCH', '/me', { cookie: people[n], body: { section_ids: [S.a.id] } })
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('the instructor’s own accounts appear in the account list', async () => {
  await call('PUT', '/instructor/settings', { cookie: prof, body: { extra_accounts: 'Unearned Service Revenue | Liabilities\nFranchise Fees' } })
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Accounts', mode: 'live' } })).data.session.id
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: '1. Record it.\nentry: x\nDr Cash | 5\nCr Brand New Account | 5' } })
  const ed = await editor(sid)
  const flat = Object.fromEntries(ed.chart.map((g) => [g.type, g.accounts]))
  assert.ok(flat.Liabilities.includes('Unearned Service Revenue'), 'the instructor’s account, under its type')
  assert.ok(flat.Other.includes('Franchise Fees'), 'a custom account with no type')
  assert.ok(flat.Other.includes('Brand New Account'), 'an account that only the answer key uses')
  assert.ok(flat.Assets.includes('Cash'))
  await call('PUT', '/instructor/settings', { cookie: prof, body: { extra_accounts: '' } })
  assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: { extra_accounts: 'x'.repeat(6000) } })).status, 400)
})

await test('deleting the last question of a scenario removes the scenario', async () => {
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Scenario cleanup', mode: 'live' } })).data.session.id
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: 'Scenario: S\nBackground {a}\nlet a = 5\n\n1. only stage\nanswer: a' } })
  let ed = await editor(sid)
  assert.equal(ed.scenarios.length, 1)
  await call('DELETE', `/instructor/questions/${ed.questions[0].id}`, { cookie: prof })
  ed = await editor(sid)
  assert.equal(ed.scenarios.length, 0)
})

await test('the gradebook carries partial credit', async () => {
  await call('PATCH', `/instructor/runs/${acctRun.id}`, { cookie: prof, body: { status: 'ended' } })
  const g = (await call('GET', `/instructor/sessions/${acct.id}/grades`, { cookie: prof })).data
  const by = Object.fromEntries(g.rows.map((r) => [r.username, r]))
  assert.equal(by.bob.scores[A.j.id], 1.5)
  assert.equal(by.amy.scores[A.j.id], 2)
  assert.equal(by.cat.scores[A.j.id], 1)
  assert.ok(by.bob.scores[A.s.id] > 1 && by.bob.scores[A.s.id] < 2)
})

// ===========================================================================
console.log('Live updates')
// ===========================================================================

await test('students are nudged on state changes; only instructors on activity; sections hear about new classes', async () => {
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Events section' } })).data.section
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Events', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'p', choices: ['a', 'b'] })).data.question
  await call('PATCH', '/me', { cookie: people.eve, body: { section_ids: [sec.id] } })

  const got = { sectionWatcher: [], student: [], instructor: [] }
  const u0 = subscribe([`section:${sec.id}`], false, (k) => got.sectionWatcher.push(k))
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  const u1 = subscribe([`run:${run.id}`], false, (k) => got.student.push(k))
  const u2 = subscribe([`run:${run.id}`], true, (k) => got.instructor.push(k))
  await open(run.id, { question_ids: [q.id] })
  await answer(people.eve, run.id, q.id, { index: 0 })
  await new Promise((r) => setTimeout(r, 450))
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  u0()
  u1()
  u2()
  assert.deepEqual(got.sectionWatcher, ['state', 'state'], 'class started, class ended')
  assert.deepEqual(got.student, ['state', 'state'], 'opened, then ended')
  assert.deepEqual(got.instructor, ['state', 'activity', 'state'])
})

await test('the event stream sends hello, requires sign-in, and rejects bad channels', async () => {
  assert.equal((await call('GET', `/events?ch=run:${run1.id}`)).status, 401)
  assert.equal((await call('GET', '/events?ch=nonsense', { cookie: people.amy })).status, 400)
  assert.equal((await call('GET', '/events', { cookie: people.amy })).status, 400)
  const ac = new AbortController()
  const req = new Request(`http://localhost/api/events?ch=run:${run1.id}&ch=section:${S.a.id}`, {
    headers: { cookie: people.amy, 'cf-connecting-ip': '10.0.0.1' },
    signal: ac.signal,
  })
  const res = await handle(req, ['events'])
  assert.equal(res.headers.get('content-type').startsWith('text/event-stream'), true)
  const reader = res.body.getReader()
  const { value } = await reader.read()
  assert.match(new TextDecoder().decode(value), /event: hello/)
  ac.abort()
  await reader.cancel().catch(() => {})
})

// ===========================================================================
console.log('Robustness')
// ===========================================================================

// ===========================================================================
console.log('A student’s own record')
// ===========================================================================

await test('attendance and scores across the semester, released only as answers are shown, and matching the gradebook', async () => {
  resetRateLimits()
  const H = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Record section' } })).data.section
  const hana = await signIn('hana@pitt.edu', '10.5.0.1')
  const hugo = await signIn('hugo@pitt.edu', '10.5.0.2')
  const hope = await signIn('hope@pitt.edu', '10.5.0.3') // not in the section
  for (const c of [hana, hugo]) await call('PATCH', '/me', { cookie: c, body: { section_ids: [H.id] } })
  const hanaId = await idOf(hana)
  const hugoId = await idOf(hugo)

  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Record session', mode: 'live' } })).data.session.id
  const q1 = (await add(sid, { kind: 'mc', prompt: 'Graded one', choices: ['a', 'b', 'c'], correct: { index: 1 }, points_participation: 1, points_correct: 2 })).data.question
  const q2 = (await add(sid, { kind: 'mc', prompt: 'A poll', choices: ['x', 'y'] })).data.question
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: tpl('journal') } })
  const q3 = (await editor(sid)).questions[2]
  assert.equal(q3.kind, 'journal')

  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: H.id } })).data.run
  const hist = async (c) => (await call('GET', '/my/history', { cookie: c })).data
  const detail = async (c, id = sid) => call('GET', `/my/history/${id}`, { cookie: c })
  const mine = (h) => h.sessions.find((x) => x.session_id === sid)
  const ans = (c, qid, a) => call('POST', `/runs/${run.id}/answers`, { cookie: c, body: { answers: { [qid]: a } } })
  const reveal = (qid) => call('PATCH', `/instructor/runs/${run.id}/questions/${qid}`, { cookie: prof, body: { reveal: true } })

  // class: attendance is taken (only Hana checks in), then three questions
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { attendance_open: true } })
  const code = (await call('POST', `/instructor/runs/${run.id}/attendance-code`, { cookie: prof })).data.code
  assert.equal((await call('POST', `/runs/${run.id}/checkin`, { cookie: hana, body: { code } })).status, 200)
  assert.equal((await call('POST', `/runs/${run.id}/vibe`, { cookie: hana, body: { mood: 'good' } })).status, 200) // checking in comes with the vibe check
  await open(run.id, { question_ids: [q1.id], seconds: 0 })
  await ans(hana, q1.id, { index: 1 }) // right: 1 + 2
  await ans(hugo, q1.id, { index: 0 }) // wrong: 1
  await open(run.id, { question_ids: [q2.id], seconds: 0 })
  await ans(hana, q2.id, { index: 0 })
  await ans(hugo, q2.id, { index: 1 })
  await open(run.id, { question_ids: [q3.id], seconds: 0 })
  await ans(hana, q3.id, perfect(q3, keyOf(q3, null, hanaId)))
  const wrong = perfect(q3, keyOf(q3, null, hugoId))
  wrong.entries[0] = wrong.entries[0].map((l) => ({ ...l, amount: l.amount + 1 }))
  await ans(hugo, q3.id, wrong)
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })

  // ---- nothing has been revealed yet ----
  let h = await hist(hana)
  assert.equal(h.mode, 'scores')
  assert.equal(h.sessions.length, 1)
  assert.deepEqual(
    { title: mine(h).title, attended: mine(h).attended, status: mine(h).status, sections: mine(h).sections, asked: mine(h).asked, released: mine(h).released, held_back: mine(h).held_back },
    { title: 'Record session', attended: true, status: 'live', sections: ['Record section'], asked: 3, released: 1, held_back: 2 }
  )
  assert.deepEqual([mine(h).earned, mine(h).possible, mine(h).percent], [1, 1, 100], 'only the poll counts: a total that included the graded questions would give the answers away')
  const hugoH = await hist(hugo)
  assert.equal(mine(hugoH).attended, false, 'attendance was taken and he was not there')
  assert.deepEqual(hugoH.totals.missed.map((x) => x.title), ['Record session'])
  assert.deepEqual([mine(hugoH).earned, mine(hugoH).possible], [1, 1], 'a student who got them wrong sees exactly what one who got them right sees')
  assert.deepEqual((await hist(hope)).sessions, [], 'someone not in the section has no record of it')

  let d = (await detail(hana)).data
  assert.deepEqual(d.questions.map((x) => x.question.prompt), ['A poll'], 'only the question with nothing to give away')
  assert.equal(d.held_back, 2)
  assert.equal(JSON.stringify(d).includes('"key"'), false)
  assert.equal((await detail(hope)).status, 404)

  // ---- the instructor shows the first answer ----
  await reveal(q1.id)
  h = await hist(hana)
  assert.deepEqual([mine(h).earned, mine(h).possible, mine(h).released, mine(h).held_back], [4, 4, 2, 1])
  const hh = await hist(hugo)
  assert.deepEqual([mine(hh).earned, mine(hh).possible], [2, 4], 'now his wrong answer shows')
  d = (await detail(hugo)).data
  const dq1 = d.questions.find((x) => x.question.id === q1.id)
  assert.deepEqual(dq1.key, { index: 1 })
  assert.equal(dq1.response.is_correct, false)
  assert.equal(dq1.response.score, 1)
  assert.deepEqual(dq1.response.answer, { index: 0 })
  assert.equal(d.questions.find((x) => x.question.id === q2.id).key, undefined, 'a poll has no key')
  assert.equal(d.held_back, 1, 'the journal entry is still held back')

  // ---- and the accounting problem: shown with THEIR numbers, marked line by line ----
  await reveal(q3.id)
  const dh = (await detail(hana)).data.questions.find((x) => x.question.id === q3.id)
  assert.equal(dh.question.kind, 'journal')
  assert.equal(dh.question.sim.entries.length, 1)
  assert.deepEqual(dh.key, keyOf(q3, null, hanaId), 'her own key')
  assert.equal(dh.review.entries[0].lines.every((l) => l.ok), true)
  assert.match(dh.question.prompt, new RegExp(`\\$${sim.fmtNum(envOf(q3, null, hanaId).rate)} per day`), 'the prompt carries her numbers')
  const dg = (await detail(hugo)).data.questions.find((x) => x.question.id === q3.id)
  assert.deepEqual(dg.key, keyOf(q3, null, hugoId), 'his own key, not hers')
  assert.equal(dg.review.entries[0].lines.every((l) => l.ok === false), true)

  // ---- it is exactly what the instructor's gradebook says ----
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  const book = (await call('GET', `/instructor/sessions/${sid}/grades`, { cookie: prof })).data
  const gb = Object.fromEntries(book.rows.map((r) => [r.username, r]))
  for (const [name, c] of [['hana', hana], ['hugo', hugo]]) {
    const m = mine(await hist(c))
    assert.deepEqual([m.earned, m.possible], [gb[name].earned, gb[name].possible], `${name}: record and gradebook agree`)
  }
  assert.equal(mine(await hist(hana)).status, 'ended')

  // ---- a class where attendance was never taken is not a class everyone "missed" ----
  const sidB = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'No attendance today', mode: 'live' } })).data.session.id
  const qb = (await add(sidB, { kind: 'mc', prompt: 'Poll B', choices: ['a', 'b'] })).data.question
  const runB = (await call('POST', `/instructor/sessions/${sidB}/runs`, { cookie: prof, body: { section_id: H.id } })).data.run
  await open(runB.id, { question_ids: [qb.id], seconds: 0 })
  await call('POST', `/runs/${runB.id}/answers`, { cookie: hugo, body: { answers: { [qb.id]: { index: 0 } } } })
  await call('POST', `/instructor/runs/${runB.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${runB.id}`, { cookie: prof, body: { status: 'ended' } })
  h = await hist(hugo)
  const b = h.sessions.find((x) => x.session_id === sidB)
  assert.equal(b.attended, null, 'attendance was not taken: neither present nor absent')
  assert.equal(h.totals.classes_with_attendance, 1)
  assert.equal(h.totals.attended, 0)
  assert.deepEqual(h.totals.missed.map((x) => x.title), ['Record session'], 'only the class where it was taken')
  assert.equal(h.sessions[0].session_id, sidB, 'newest first')
  assert.deepEqual([h.totals.earned, h.totals.possible], [mine(h).earned + b.earned, mine(h).possible + b.possible], 'the semester total adds up')

  // ---- the same session run again: best score per question, same as the gradebook ----
  const run2 = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: H.id } })).data.run
  await open(run2.id, { question_ids: [q1.id], seconds: 0 })
  assert.equal((await call('POST', `/runs/${run2.id}/answers`, { cookie: hugo, body: { answers: { [q1.id]: { index: 1 } } } })).data.results[q1.id].score, 3)
  await call('POST', `/instructor/runs/${run2.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${run2.id}/questions/${q1.id}`, { cookie: prof, body: { reveal: true } })
  const again = mine(await hist(hugo))
  const book2 = (await call('GET', `/instructor/sessions/${sid}/grades`, { cookie: prof })).data
  const hugoRow = book2.rows.find((r) => r.username === 'hugo')
  assert.deepEqual([again.earned, again.possible], [hugoRow.earned, hugoRow.possible], 'best of two runs, same as the gradebook')
  assert.ok(again.earned > mine(hh).earned)
  await call('PATCH', `/instructor/runs/${run2.id}`, { cookie: prof, body: { status: 'ended' } })

  // ---- changing sections does not erase what you did ----
  await call('PATCH', '/me', { cookie: hana, body: { section_ids: [S.a.id] } })
  assert.ok(mine(await hist(hana)), 'she attended, so it is still hers')

  // ---- what the instructor allows students to see ----
  const setMode = (m) => call('PUT', '/instructor/settings', { cookie: prof, body: { student_history_mode: m } })
  assert.equal((await setMode('attendance')).status, 200)
  const att = await hist(hugo)
  assert.equal(att.mode, 'attendance')
  assert.equal(mine(att).attended, false, 'attendance still shown')
  assert.deepEqual([mine(att).earned, mine(att).possible, att.totals.earned], [null, null, null], 'scores are not')
  assert.equal((await detail(hugo)).status, 403)
  assert.equal((await setMode('off')).status, 200)
  assert.deepEqual(await hist(hugo), { mode: 'off', sessions: [], totals: null })
  assert.equal((await detail(hugo)).status, 403)
  assert.equal((await setMode('everything')).status, 400)
  assert.equal((await call('PUT', '/instructor/settings', { cookie: hugo, body: { student_history_mode: 'scores' } })).status, 403, 'students cannot change it')
  await setMode('scores')
  assert.equal((await call('GET', '/my/history', {})).status, 401, 'signed-out visitors see nothing')
  await call('PATCH', '/me', { cookie: hugo, body: { section_ids: [S.a.id] } })
})

await test('an explanation reaches students, the projector and their record only once the answer is shown', async () => {
  resetRateLimits()
  const WHY = 'Because the wages are owed but not yet paid, a liability is recorded.'
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Explain section' } })).data.section
  const stu = await signIn('exp1@pitt.edu', '10.6.0.1')
  await call('PATCH', '/me', { cookie: stu, body: { section_ids: [sec.id] } })
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Explain', mode: 'live' } })).data.session.id

  // written from the form, and from the text format
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 }, explanation: `  ${WHY}  ` })).data.question
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: '1. Plain number?\nanswer: 5\nexplain: Five, because 2 + 3.' } })
  const listed = (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions
  assert.deepEqual(listed.map((x) => x.explanation), [WHY, 'Five, because 2 + 3.'], 'saved (trimmed) and visible to the instructor')
  const text = (await call('GET', `/instructor/sessions/${sid}/questions-text`, { cookie: prof })).data.text
  assert.match(text, /explain: Because the wages are owed/, 'and it is part of the text view')

  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  await call('POST', `/runs/${run.id}/answers`, { cookie: stu, body: { answers: { [q.id]: { index: 0 } } } })
  const state = async () => (await call('GET', `/runs/${run.id}/state`, { cookie: stu })).data
  const focus = async () => (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data.focus
  const record = async () => (await call('GET', `/my/history/${sid}`, { cookie: stu })).data

  // open: nowhere in what the student receives, and nothing on the projector
  assert.ok(!JSON.stringify(await state()).includes('liability'), 'not in the student state while open')
  assert.equal((await focus()).explanation, null)

  // closed but not revealed: still hidden everywhere
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  assert.ok(!JSON.stringify(await state()).includes('liability'), 'not once it has closed')
  assert.equal((await focus()).explanation, null)
  assert.ok(!JSON.stringify(await record()).includes('liability'), 'and not in the record')

  // a poll has no answer to show, so it appears in the record straight away, and its note must not come with it
  const poll = (await add(sid, { kind: 'mc', prompt: 'A poll', choices: ['x', 'y'], explanation: 'POLLNOTE-should-stay-hidden' })).data.question
  await open(run.id, { question_ids: [poll.id], seconds: 0 })
  await call('POST', `/runs/${run.id}/answers`, { cookie: stu, body: { answers: { [poll.id]: { index: 0 } } } })
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  assert.ok((await record()).questions.some((x) => x.question.id === poll.id), 'the poll is in the record')
  assert.ok(!JSON.stringify(await record()).includes('POLLNOTE'), 'without its note')
  assert.ok(!JSON.stringify(await state()).includes('POLLNOTE'))

  // revealed: now it arrives, in all three places (the instructor puts the question back on the projector first)
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { focus_question_id: q.id } })
  await call('PATCH', `/instructor/runs/${run.id}/questions/${q.id}`, { cookie: prof, body: { reveal: true } })
  assert.equal((await state()).explanations[q.id], WHY)
  assert.equal((await focus()).explanation, WHY)
  assert.equal((await record()).questions.find((x) => x.question.id === q.id).explanation, WHY)

  // hidden again if the instructor takes the answer back
  await call('PATCH', `/instructor/runs/${run.id}/questions/${q.id}`, { cookie: prof, body: { reveal: false } })
  assert.deepEqual((await state()).explanations, {})
  assert.equal((await focus()).explanation, null)

  // changing it (or clearing it) from the form
  assert.equal((await call('PUT', `/instructor/questions/${q.id}`, { cookie: prof, body: { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 }, explanation: 'A new reason.' } })).status, 200)
  assert.equal((await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions[0].explanation, 'A new reason.')
  await call('PUT', `/instructor/questions/${q.id}`, { cookie: prof, body: { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 }, explanation: '   ' } })
  assert.equal((await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions[0].explanation, null)

  // and the limits
  const tooLong = await add(sid, { kind: 'text', prompt: 'Long', explanation: 'x'.repeat(1001) })
  assert.equal(tooLong.status, 400)
  assert.match(tooLong.data.error, /1000 characters/)
  assert.equal((await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })).status, 200)
})

await test('a person chooses a style, it is remembered for their account, and bad choices are refused', async () => {
  resetRateLimits()
  const c = await signIn('stylish@pitt.edu', '10.7.0.1')
  assert.equal((await call('GET', '/me', { cookie: c })).data.user.style, 'bold', 'the default look')
  for (const style of ['around', 'hoot', 'trix', 'bold']) {
    const r = await call('PATCH', '/me', { cookie: c, body: { style } })
    assert.equal(r.status, 200)
    assert.equal(r.data.user.style, style)
    assert.equal((await call('GET', '/me', { cookie: c })).data.user.style, style, 'and it is still there on the next visit')
  }
  assert.equal((await call('PATCH', '/me', { cookie: c, body: { style: 'neon' } })).status, 400)
  assert.equal((await call('PATCH', '/me', { cookie: c, body: { style: 'clean' } })).status, 400, 'a look that has been retired is not accepted')
  assert.equal((await call('PATCH', '/me', { cookie: c, body: { style: '<script>' } })).status, 400)
  assert.equal((await call('GET', '/me', { cookie: c })).data.user.style, 'bold', 'a refused change changes nothing')
  // style is independent of light/dark and the accent color
  await call('PATCH', '/me', { cookie: c, body: { style: 'hoot', theme: 'dark', accent: 'teal' } })
  const me = (await call('GET', '/me', { cookie: c })).data.user
  assert.deepEqual([me.style, me.theme, me.accent], ['hoot', 'dark', 'teal'])
})

await test('"select all that apply" earns partial credit, never tells students which are right, and is counted pick by pick', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Select-all section' } })).data.section
  const who = {}
  for (const [name, ip] of [['sa1', '10.8.0.1'], ['sa2', '10.8.0.2'], ['sa3', '10.8.0.3'], ['sa4', '10.8.0.4'], ['sa5', '10.8.0.5']]) {
    who[name] = await signIn(`${name}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: who[name], body: { section_ids: [sec.id] } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Select all', mode: 'quiz' } })).data.session.id
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: `1. Which of these are current assets?
A. Cash *
B. Land
C. Accounts receivable *
D. Inventory *
points: 1 + 3

2. Which topics should we review? (any number)
type: multi
A. Accruals
B. Depreciation
C. Reconciliations` } })
  const [q, poll] = (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions
  assert.deepEqual(q.correct, { indexes: [0, 2, 3] })
  assert.equal(q.multi, true)
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { seconds: 0 }) // a quiz opens every question together
  const send = (name, qid, answer) => call('POST', `/runs/${run.id}/answers`, { cookie: who[name], body: { answers: { [qid]: answer } } })
  const score = async (name, qid, answer) => {
    const r = (await send(name, qid, answer)).data
    return r.results[qid] ? { credit: r.results[qid].credit, score: r.results[qid].score, ok: r.results[qid].is_correct } : { error: r.errors[qid] }
  }

  assert.deepEqual(await score('sa1', q.id, { indexes: [0, 2, 3] }), { credit: 1, score: 4, ok: true }, 'all three, nothing else: full marks')
  assert.deepEqual(await score('sa2', q.id, { indexes: [0, 2] }), { credit: 0.6667, score: 3, ok: false }, 'two of three: two thirds of the 3 points')
  assert.deepEqual(await score('sa3', q.id, { indexes: [0, 1] }), { credit: 0, score: 1, ok: false }, 'one right and one wrong cancel out')
  assert.deepEqual(await score('sa4', q.id, { indexes: [0, 1, 2, 3] }), { credit: 0.6667, score: 3, ok: false }, 'ticking everything is not rewarded')
  assert.equal((await score('sa5', q.id, { index: 0 })).credit, 0.3333, 'an answer in the one-choice shape still counts (as that single pick)')
  assert.match((await score('sa5', q.id, { indexes: [] })).error, /at least one/)
  assert.match((await score('sa5', q.id, { indexes: [9] })).error, /at least one/)
  assert.deepEqual((await send('sa1', q.id, { indexes: [3, 0, 2, 2, 0] })).data.results[q.id].answer, { indexes: [0, 2, 3] }, 'duplicates and order are tidied')

  // a poll that allows several has no key: answering earns participation only
  const p = (await send('sa1', poll.id, { indexes: [0, 2] })).data.results[poll.id]
  assert.deepEqual([p.is_correct, p.credit, p.score], [null, null, 1])

  // students are told it allows several, but never which ones are right
  const st = (await call('GET', `/runs/${run.id}/state`, { cookie: who.sa2 })).data
  const view = st.questions.find((x) => x.id === q.id)
  assert.equal(view.multi, true)
  assert.ok(!('correct' in view))
  assert.ok(!JSON.stringify(st).includes('"indexes":[0,2,3]'), 'the key is not in what students receive while it is open')

  // counted pick by pick
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${run.id}/questions/${q.id}`, { cookie: prof, body: { reveal: true, show_results: true } })
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { focus_question_id: q.id } })
  const results = (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data.focus.results
  assert.deepEqual(results.by_choice, { 0: 5, 1: 2, 2: 3, 3: 2 }, 'sa1 [0,2,3] + sa2 [0,2] + sa3 [0,1] + sa4 [0,1,2,3] + sa5 [0]: A five times, B twice, C three times, D twice')
  assert.equal(results.total, 5)
  assert.equal(results.correct, 1, 'only a perfect answer counts as correct')
  // after the reveal, a student's key lists all the right choices
  assert.deepEqual((await call('GET', `/runs/${run.id}/state`, { cookie: who.sa2 })).data.keys[q.id], { indexes: [0, 2, 3] })
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('students can say "Got it!" or "I\'m lost", it is saved with the answer, counted, and changes with the answer', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Confidence section' } })).data.section
  const c = {}
  for (const [name, ip] of [['cf1', '10.9.0.1'], ['cf2', '10.9.0.2'], ['cf3', '10.9.0.3']]) {
    c[name] = await signIn(`${name}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: c[name], body: { section_ids: [sec.id] } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Confidence', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  const send = (name, answer, confidences, revs) => call('POST', `/runs/${run.id}/answers`, { cookie: c[name], body: { answers: { [q.id]: answer }, confidences, revs } })
  const mine = async (name) => (await call('GET', `/runs/${run.id}/state`, { cookie: c[name] })).data.responses[q.id]
  const counts = async () => (await call('GET', `/instructor/runs/${run.id}/stage`, { cookie: prof })).data.focus.results.confidence

  // answering first, then saying how sure you are (the same answer sent again with the feeling attached)
  assert.equal((await send('cf1', { index: 1 }, undefined, { [q.id]: 100 })).data.results[q.id].confidence, null)
  assert.equal((await mine('cf1')).confidence, null)
  assert.equal((await send('cf1', { index: 1 }, { [q.id]: 'got' }, { [q.id]: 200 })).data.results[q.id].confidence, 'got')
  assert.equal((await mine('cf1')).confidence, 'got')
  assert.equal((await mine('cf1')).score, 2, 'saying how sure you are does not change the points (a right answer is worth 1 + 1)')

  await send('cf2', { index: 0 }, { [q.id]: 'lost' })
  await send('cf3', { index: 1 }, { [q.id]: 'maybe' }) // not a real value: ignored, not an error
  assert.equal((await mine('cf3')).confidence, null)
  assert.deepEqual(await counts(), { got: 1, lost: 1 })

  // changing the answer asks again: the old feeling does not carry over to a different answer
  await send('cf1', { index: 0 })
  assert.equal((await mine('cf1')).confidence, null)
  assert.deepEqual(await counts(), { got: 0, lost: 1 })
  // an older request arriving late cannot bring back an old feeling
  const late = (await send('cf1', { index: 1 }, { [q.id]: 'got' }, { [q.id]: 1 })).data.results[q.id]
  assert.equal(late.stale, true)
  assert.equal(late.confidence, null)
  assert.equal((await mine('cf1')).confidence, null)

  // ---- and it is in the gradebook, on screen and in the export ----
  await send('cf1', { index: 1 }, { [q.id]: 'got' })
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  const book = (await call('GET', `/instructor/sessions/${sid}/grades`, { cookie: prof })).data
  const row = (u) => book.rows.find((r) => r.username === u)
  assert.equal(book.has_confidence, true)
  assert.deepEqual([row('cf1').confidence[q.id], row('cf1').got, row('cf1').lost], ['got', 1, 0])
  assert.deepEqual([row('cf2').confidence[q.id], row('cf2').got, row('cf2').lost], ['lost', 0, 1])
  assert.deepEqual([row('cf3').confidence[q.id], row('cf3').got, row('cf3').lost], [null, 0, 0], 'no feeling given is blank, not "lost"')
  const m = toMatrix(book, { perQuestion: true })
  assert.deepEqual(m[0].slice(-3), ['Got it', 'Lost', 'Q1 confidence'])
  const line = (u) => m.find((r) => r[1] === u)
  assert.deepEqual(line('cf1').slice(-3), [1, 0, 'Got it'])
  assert.deepEqual(line('cf2').slice(-3), [0, 1, 'Lost'])
  assert.deepEqual(line('cf3').slice(-3), [0, 0, ''])
  assert.deepEqual(toMatrix(book, { perQuestion: false })[0].slice(-2), ['Got it', 'Lost'], 'the summary columns stay when the per-question ones are off')
  // a session where nobody said how sure they were has no such columns cluttering the export
  assert.equal(toMatrix({ columns: [{ id: 'a', label: 'Q1' }], rows: [], has_confidence: false })[0].includes('Got it'), false)
})

await test('open responses: counted into a word cloud, and the instructor can hide one without it counting against the student', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Open section' } })).data.section
  const w = {}
  for (const [n, ip] of [['op1', '10.10.0.1'], ['op2', '10.10.0.2'], ['op3', '10.10.0.3'], ['op4', '10.10.0.4']]) {
    w[n] = await signIn(`${n}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: w[n], body: { section_ids: [sec.id] } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Open', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'text', prompt: 'In a few words: what is accrual accounting?' })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  const say = (n, text) => call('POST', `/runs/${run.id}/answers`, { cookie: w[n], body: { answers: { [q.id]: { text } } } })
  await say('op1', 'Revenue is recorded when earned')
  await say('op2', 'Recording revenue when it is earned, not when cash arrives')
  await say('op3', 'Matching expenses to revenue')
  await say('op4', 'SPAM spam spam, something rude')
  const stage = async () => (await call('GET', `/instructor/runs/${run.id}/stage`, { cookie: prof })).data.focus.results
  let r = await stage()
  assert.equal(r.open.items.length, 4)
  const top = Object.fromEntries(r.open.words.map((x) => [x.word, x.n]))
  assert.equal(top.revenue, 3, 'a word said in three answers is counted three times')
  assert.equal(top.earned, 2)
  assert.equal(top.the, undefined, 'filler words are left out')
  assert.equal(top.is, undefined, 'and so are tiny ones')
  assert.equal(top.spam, 3, 'spam counted too, until the instructor hides it')
  const spam = r.open.items.find((x) => x.text.includes('SPAM'))
  assert.ok(!('student_id' in spam) && !JSON.stringify(r.open).includes('op4'), 'responses are anonymous')

  // hiding: gone from the cloud and the list shown to everyone, but the student still counts as having answered and keeps their points
  assert.equal((await call('PATCH', `/instructor/runs/${run.id}/responses/${spam.id}`, { cookie: prof, body: { hidden: true } })).status, 200)
  r = await stage()
  assert.equal(r.total, 4, 'still four answered')
  assert.equal(r.open.words.find((x) => x.word === 'spam'), undefined, 'out of the word cloud')
  assert.deepEqual(r.open.items.find((x) => x.id === spam.id).hidden, true, 'the instructor still sees it, marked hidden')
  assert.ok(!r.top.some((t) => String(t.answer).includes('spam')), 'and out of the common answers')
  assert.equal((await call('GET', `/runs/${run.id}/state`, { cookie: w.op4 })).data.responses[q.id].score, 1, 'the student keeps their point')
  await call('PATCH', `/instructor/runs/${run.id}/responses/${spam.id}`, { cookie: prof, body: { hidden: false } })
  assert.equal((await stage()).open.words.find((x) => x.word === 'spam')?.n, 3, 'and it can be brought back')

  assert.equal((await call('PATCH', `/instructor/runs/${run.id}/responses/${spam.id}`, { cookie: w.op1, body: { hidden: true } })).status, 403, 'students cannot')
  assert.equal((await call('PATCH', `/instructor/runs/${run.id}/responses/nope`, { cookie: prof, body: { hidden: true } })).status, 404)
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('a student sees their own rank, privately, and only from answers that have been shown', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Rank section' } })).data.section
  const w = {}
  for (const [n, ip] of [['rk1', '10.11.0.1'], ['rk2', '10.11.0.2'], ['rk3', '10.11.0.3'], ['rk4', '10.11.0.4'], ['rk5', '10.11.0.5']]) {
    w[n] = await signIn(`${n}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: w[n], body: { section_ids: [sec.id] } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Rank', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  for (const [n, i] of [['rk1', 1], ['rk2', 1], ['rk3', 0], ['rk4', 0]]) await call('POST', `/runs/${run.id}/answers`, { cookie: w[n], body: { answers: { [q.id]: { index: i } } } })
  const full = async (n) => (await call('GET', `/runs/${run.id}/state`, { cookie: w[n] })).data.rank
  // the four numbers; where they stand along the class (for the burn bar) is checked separately below
  const rank = async (n) => {
    const r = await full(n)
    return r && { place: r.place, of: r.of, points: r.points, possible: r.possible }
  }

  assert.equal(await rank('rk1'), null, 'nothing has been shown: no rank, which would give away who was right')
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  assert.equal(await rank('rk1'), null, 'closed is not enough')
  await call('PATCH', `/instructor/runs/${run.id}/questions/${q.id}`, { cookie: prof, body: { reveal: true } })

  assert.deepEqual(await rank('rk1'), { place: 1, of: 4, points: 2, possible: 2 })
  assert.deepEqual(await rank('rk2'), { place: 1, of: 4, points: 2, possible: 2 }, 'a tie shares the place')
  assert.deepEqual(await rank('rk3'), { place: 3, of: 4, points: 1, possible: 2 }, 'the next place skips, as in a race')
  assert.equal(await rank('rk5'), null, 'someone who has not answered has no rank')
  // private: what a student receives holds nobody else's points
  const mine = JSON.stringify((await call('GET', `/runs/${run.id}/state`, { cookie: w.rk3 })).data)
  assert.ok(!mine.includes('"place":1'), "another student's place is nowhere in it")
  assert.deepEqual(Object.keys((await call('GET', `/runs/${run.id}/state`, { cookie: w.rk3 })).data.rank).sort(), ['me', 'of', 'place', 'points', 'possible', 'spread'])
  // for the burn bar: 0 is furthest back, 1 is out in front, and the class's spread carries no names
  const lead = await full('rk1')
  const back = await full('rk3')
  assert.deepEqual([lead.me, back.me], [1, 0])
  assert.deepEqual(lead.spread, [0, 0, 1, 1])

  // the instructor can turn it off for everyone
  await call('PUT', '/instructor/settings', { cookie: prof, body: { show_rank: false } })
  assert.equal(await rank('rk1'), null)
  await call('PUT', '/instructor/settings', { cookie: prof, body: { show_rank: true } })
  assert.notEqual(await rank('rk1'), null)
  assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: { show_rank: 'yes' } })).status, 400)
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('the question wall: anonymous, upvoted, sealed at rest, and moderated by the instructor', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Wall section' } })).data.section
  const w = {}
  for (const [n, ip] of [['wl1', '10.12.0.1'], ['wl2', '10.12.0.2'], ['wl3', '10.12.0.3']]) {
    w[n] = await signIn(`${n}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: w[n], body: { section_ids: [sec.id] } })
  }
  const outsider = await signIn('wl-out@pitt.edu', '10.12.0.9') // in no section
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Wall', mode: 'live' } })).data.session.id
  await add(sid, { kind: 'text', prompt: 'Anything' })
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  const post = (n, text) => call('POST', `/runs/${run.id}/wall`, { cookie: w[n], body: { text } })
  const wall = async (n) => (await call('GET', `/runs/${run.id}/state`, { cookie: w[n] })).data.wall
  const SECRET = 'Why is depreciation not a cash expense?'

  const a = (await post('wl1', `   ${SECRET}  `)).data.id
  const b = (await post('wl2', 'Can you repeat the adjusting entry for wages?')).data.id
  const c = (await post('wl3', 'Will this be on the exam?')).data.id
  assert.equal((await post('wl1', '   ')).status, 400, 'empty')
  assert.equal((await post('wl1', 'x'.repeat(281))).status, 400, 'too long')
  assert.equal((await call('POST', `/runs/${run.id}/wall`, { cookie: outsider, body: { text: 'hi' } })).status, 403, 'someone from another section cannot post')

  // votes: one each, toggling, counted
  assert.deepEqual((await call('POST', `/runs/${run.id}/wall/${b}/vote`, { cookie: w.wl1 })).data, { voted: true })
  await call('POST', `/runs/${run.id}/wall/${b}/vote`, { cookie: w.wl3 })
  await call('POST', `/runs/${run.id}/wall/${c}/vote`, { cookie: w.wl2 })
  assert.deepEqual((await call('POST', `/runs/${run.id}/wall/${c}/vote`, { cookie: w.wl2 })).data, { voted: false }, 'voting again takes the vote back')
  let seen = await wall('wl1')
  assert.deepEqual(seen.map((p) => [p.text.slice(0, 10), p.votes]), [['Can you re', 2], ['Why is dep', 0], ['Will this ', 0]], 'most votes first, then oldest')
  assert.equal(seen[0].voted, true)
  assert.equal(seen.find((p) => p.id === a).mine, true, 'you know which is yours')
  assert.equal(seen.find((p) => p.id === b).mine, false)
  assert.equal(seen.find((p) => p.id === a).text, SECRET, 'trimmed')

  // anonymous: nothing in what anyone receives says who asked
  for (const n of ['wl1', 'wl2', 'wl3']) {
    const payload = JSON.stringify(await wall(n))
    for (const id of ['student_id', 'wl1@', 'wl2@', 'wl3@']) assert.ok(!payload.includes(id), `${id} must not appear`)
  }
  const ins = (await call('GET', `/instructor/runs/${run.id}`, { cookie: prof })).data
  assert.ok(!JSON.stringify(ins.wall).includes('student_id'), 'not even the instructor is told who asked')

  // sealed at rest
  const stored = dbmod.get('SELECT sealed FROM wall_posts WHERE id = ?', a).sealed
  assert.match(stored, /^s1:/)
  assert.ok(!stored.includes('depreciation'))

  // moderation: pin, answer, hide
  await call('PATCH', `/instructor/runs/${run.id}/wall/${c}`, { cookie: prof, body: { pinned: true } })
  await call('PATCH', `/instructor/runs/${run.id}/wall/${b}`, { cookie: prof, body: { answered: true } })
  seen = await wall('wl1')
  assert.deepEqual(seen.map((p) => [p.id === c ? 'c' : p.id === a ? 'a' : 'b', p.pinned, p.answered]), [['c', true, false], ['a', false, false], ['b', false, true]], 'pinned first, answered last')
  await call('PATCH', `/instructor/runs/${run.id}/wall/${a}`, { cookie: prof, body: { hidden: true } })
  assert.equal((await wall('wl2')).some((p) => p.id === a), false, 'students no longer see a hidden question')
  assert.equal((await call('GET', `/instructor/runs/${run.id}`, { cookie: prof })).data.wall.find((p) => p.id === a).hidden, true, 'the instructor does, marked')
  assert.equal((await call('POST', `/runs/${run.id}/wall/${a}/vote`, { cookie: w.wl2 })).status, 404, 'and cannot vote on it')
  assert.equal((await call('PATCH', `/instructor/runs/${run.id}/wall/${a}`, { cookie: w.wl1, body: { hidden: false } })).status, 403, 'students cannot moderate')
  assert.equal((await call('PATCH', `/instructor/runs/${run.id}/wall/nope`, { cookie: prof, body: { hidden: true } })).status, 404)
  assert.equal((await call('PATCH', `/instructor/runs/${run.id}/wall/${b}`, { cookie: prof, body: { pinned: 'yes' } })).status, 400)

  // you can take down your own, and only your own
  assert.equal((await call('DELETE', `/runs/${run.id}/wall/${c}`, { cookie: w.wl1 })).status, 404)
  assert.equal((await call('DELETE', `/runs/${run.id}/wall/${c}`, { cookie: w.wl3 })).status, 200)
  assert.equal((await wall('wl1')).some((p) => p.id === c), false)

  // slow down: five a minute, and no more than twenty in a class
  resetRateLimits()
  let status
  for (let i = 0; i < 6; i++) status = (await post('wl2', `question number ${i}`)).status
  assert.equal(status, 429, 'the sixth in a minute is refused')

  // the instructor can switch it off, and it stops with the class
  await call('PUT', '/instructor/settings', { cookie: prof, body: { wall_enabled: false } })
  assert.equal((await post('wl1', 'still there?')).status, 403)
  assert.deepEqual(await wall('wl1'), [])
  await call('PUT', '/instructor/settings', { cookie: prof, body: { wall_enabled: true } })
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  resetRateLimits()
  assert.equal((await post('wl1', 'after class')).status, 409)
})

await test('matching and sorting: graded part by part, and the answer is never in the order a student is shown', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Match section' } })).data.section
  const w = {}
  for (const [n, ip] of [['mt1', '10.13.0.1'], ['mt2', '10.13.0.2'], ['mt3', '10.13.0.3'], ['mt4', '10.13.0.4']]) {
    w[n] = await signIn(`${n}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: w[n], body: { section_ids: [sec.id] } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Structured', mode: 'quiz' } })).data.session.id
  const imp = await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: `1. Match each account to its type.
type: match
match: Cash | Asset
match: Accounts Payable | Liability
match: Service Revenue | Revenue
match: Accounts Receivable | Asset
option: Equity
points: 1 + 4
explain: Receivables are owed to us.

2. Put the accounting cycle in order.
step: Record transactions in the journal
step: Post to the ledger
step: Prepare a trial balance
step: Prepare the statements
points: 1 + 4` } })
  assert.equal(imp.status, 200, JSON.stringify(imp.data))
  const [qm, qs] = (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions

  // the instructor sees what they wrote, in the order they wrote it
  assert.deepEqual([qm.kind, qs.kind], ['match', 'sort'])
  assert.deepEqual(qm.items.map((x) => x.text), ['Cash', 'Accounts Payable', 'Service Revenue', 'Accounts Receivable'])
  assert.deepEqual(qm.options.map((x) => x.text), ['Asset', 'Liability', 'Revenue', 'Equity'])
  assert.deepEqual(qm.correct, { map: [0, 1, 2, 0] })
  assert.deepEqual(qs.items.map((x) => x.text), ['Record transactions in the journal', 'Post to the ledger', 'Prepare a trial balance', 'Prepare the statements'])

  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { seconds: 0 })
  const view = async (n) => (await call('GET', `/runs/${run.id}/state`, { cookie: w[n] })).data.questions
  const mine = async (n, id) => (await view(n)).find((x) => x.id === id)

  // students: their own order, never the authored one, and no answer in sight
  const orders = []
  for (const n of ['mt1', 'mt2', 'mt3', 'mt4']) {
    const sort = await mine(n, qs.id)
    const ids = sort.items.map((x) => x.i)
    assert.notDeepEqual(ids, [0, 1, 2, 3], `${n}'s sort does not start in the right order`)
    assert.deepEqual([...ids].sort(), [0, 1, 2, 3], 'but it has every item')
    assert.equal(sort.choices, null, 'the authored list is not sent')
    assert.ok(!('correct' in sort))
    orders.push(ids.join(''))
    assert.deepEqual((await mine(n, qs.id)).items.map((x) => x.i), ids, 'and it is the same every time they look')
    const match = await mine(n, qm.id)
    assert.deepEqual(match.items.map((x) => x.text), ['Cash', 'Accounts Payable', 'Service Revenue', 'Accounts Receivable'])
    assert.equal(new Set(match.options.map((x) => x.text)).size, 4)
    assert.equal(match.choices, null)
  }
  assert.ok(new Set(orders).size > 1, 'different students are shown different orders: ' + orders.join(' '))
  const optionOrders = new Set()
  for (const n of ['mt1', 'mt2', 'mt3', 'mt4']) optionOrders.add((await mine(n, qm.id)).options.map((x) => x.i).join(''))
  assert.ok(optionOrders.size > 1, 'the options are shuffled per student too: ' + [...optionOrders].join(' '))
  assert.ok(!JSON.stringify((await call('GET', `/runs/${run.id}/state`, { cookie: w.mt1 })).data).includes('"map":['), 'no key in what students receive')

  const send = (n, qid, answer) => call('POST', `/runs/${run.id}/answers`, { cookie: w[n], body: { answers: { [qid]: answer } } })
  const credit = async (n, qid, answer) => {
    const r = (await send(n, qid, answer)).data
    return r.results[qid] ? { credit: r.results[qid].credit, score: r.results[qid].score, ok: r.results[qid].is_correct } : { error: r.errors[qid] }
  }

  // matching: each item is worth the same
  assert.deepEqual(await credit('mt1', qm.id, { map: [0, 1, 2, 0] }), { credit: 1, score: 5, ok: true })
  assert.deepEqual(await credit('mt2', qm.id, { map: [0, 1, 0, 3] }), { credit: 0.5, score: 3, ok: false }, 'two of four')
  assert.deepEqual(await credit('mt3', qm.id, { map: [1, 0, 3, 2] }), { credit: 0, score: 1, ok: false })
  assert.equal((await credit('mt4', qm.id, { map: [0, null, 2, null] })).credit, 0.5, 'leaving some blank is allowed; they just do not score')
  assert.match((await credit('mt4', qm.id, { map: [0, 1] })).error, /Match every item/)
  assert.match((await credit('mt4', qm.id, { map: [0, 1, 2, 9] })).error, /Pick one of the options/)
  assert.match((await credit('mt4', qm.id, { map: [null, null, null, null] })).error, /at least one/)

  // sorting: each place in the order counts
  assert.deepEqual(await credit('mt1', qs.id, { order: [0, 1, 2, 3] }), { credit: 1, score: 5, ok: true })
  assert.deepEqual(await credit('mt2', qs.id, { order: [1, 0, 2, 3] }), { credit: 0.5, score: 3, ok: false }, 'two swapped: the other two places are right')
  assert.deepEqual(await credit('mt3', qs.id, { order: [3, 2, 1, 0] }), { credit: 0, score: 1, ok: false }, 'completely reversed')
  assert.match((await credit('mt4', qs.id, { order: [0, 1, 2] })).error, /every item in order/)
  assert.match((await credit('mt4', qs.id, { order: [0, 0, 1, 2] })).error, /every item in order/)
  assert.match((await credit('mt4', qs.id, { order: [0, 1, 2, 7] })).error, /every item in order/)
  assert.equal((await credit('mt4', qs.id, { order: [0, 1, 3, 2] })).credit, 0.5)

  // results: how many got each part right
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { focus_question_id: qm.id } })
  let focus = (await call('GET', `/instructor/runs/${run.id}/stage`, { cookie: prof })).data.focus
  assert.equal(focus.results.partsTotal, 4)
  assert.deepEqual(focus.results.parts.map((p) => [p.label, p.right]), [['Cash', 3], ['Accounts Payable', 2], ['Service Revenue', 2], ['Accounts Receivable', 1]], 'mt1 all; mt2 Cash+AP; mt3 none; mt4 Cash+Service Revenue')
  assert.equal(focus.results.correct, 1)
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { focus_question_id: qs.id } })
  focus = (await call('GET', `/instructor/runs/${run.id}/stage`, { cookie: prof })).data.focus
  assert.deepEqual(focus.results.parts.map((p) => p.right), [2, 2, 2, 2], 'every place was right for two students: mt1 got all four, mt2 places 3 and 4, mt3 none, mt4 places 1 and 2')

  // the answer arrives in words once shown, and the explanation with it
  assert.ok(!JSON.stringify((await call('GET', `/runs/${run.id}/state`, { cookie: w.mt1 })).data).includes('Receivables are owed'))
  await call('PATCH', `/instructor/runs/${run.id}/questions/${qm.id}`, { cookie: prof, body: { reveal: true } })
  await call('PATCH', `/instructor/runs/${run.id}/questions/${qs.id}`, { cookie: prof, body: { reveal: true } })
  const after = (await call('GET', `/runs/${run.id}/state`, { cookie: w.mt2 })).data
  assert.deepEqual(after.keys[qm.id].pairs[3], { item: 'Accounts Receivable', option: 'Asset' })
  assert.deepEqual(after.keys[qs.id].texts, ['Record transactions in the journal', 'Post to the ledger', 'Prepare a trial balance', 'Prepare the statements'])
  assert.match(after.explanations[qm.id], /owed to us/)
  // and it is in their record, with their own order
  const rec = (await call('GET', `/my/history/${sid}`, { cookie: w.mt2 })).data
  assert.equal(rec.questions.length, 2)
  assert.deepEqual(rec.questions.find((x) => x.question.id === qs.id).question.items.map((x) => x.i).join(''), (await mine('mt2', qs.id)).items.map((x) => x.i).join(''), 'the same order they saw in class')
  assert.deepEqual(rec.questions.find((x) => x.question.id === qs.id).key.order, [0, 1, 2, 3])

  // the projector has a (shared) shuffled order too, never the answer
  const proj = (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data.questions.find((x) => x.id === qs.id)
  assert.notDeepEqual(proj.items.map((x) => x.i), [0, 1, 2, 3])
  assert.equal(proj.choices, null)

  // once students have answered, the number of items and options is fixed (the wording can change)
  const text = (await call('GET', `/instructor/sessions/${sid}/questions-text`, { cookie: prof })).data.text
  assert.match(text, /match: Cash \| Asset/)
  assert.match(text, /step: Post to the ledger/)
  const fewer = await call('PUT', `/instructor/sessions/${sid}/questions-text`, { cookie: prof, body: { text: text.replace('match: Accounts Receivable | Asset\n', '') } })
  assert.equal(fewer.status, 409)
  assert.match(fewer.data.error, /can’t be added or removed/)
  const reworded = await call('PUT', `/instructor/sessions/${sid}/questions-text`, { cookie: prof, body: { text: text.replace('match: Cash | Asset', 'match: Cash on hand | Asset').replace('step: Post to the ledger', 'step: Post each entry to the ledger') } })
  assert.equal(reworded.status, 200, JSON.stringify(reworded.data))
  const reread = (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions
  assert.equal(reread[0].items[0].text, 'Cash on hand')
  assert.equal(reread[1].items[1].text, 'Post each entry to the ledger')
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
})

await test('the vibe check: required right after checking in, enforced by the server, private, sealed, and tracked', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Vibe section' } })).data.section
  const w = {}
  for (const [n, ip, name] of [['vb1', '10.14.0.1', 'Vera Bell'], ['vb2', '10.14.0.2', 'Wes Cole'], ['vb3', '10.14.0.3', 'Xia Dunn']]) {
    w[n] = await signIn(`${n}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: w[n], body: { section_ids: [sec.id], full_name: name } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Vibes', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { attendance_open: true } })
  const code = (await call('POST', `/instructor/runs/${run.id}/attendance-code`, { cookie: prof })).data.code
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  const state = async (n) => (await call('GET', `/runs/${run.id}/state`, { cookie: w[n] })).data
  const answer = (n) => call('POST', `/runs/${run.id}/answers`, { cookie: w[n], body: { answers: { [q.id]: { index: 1 } } } })
  const vibe = (n, body) => call('POST', `/runs/${run.id}/vibe`, { cookie: w[n], body })
  const NOTE = 'Honestly overwhelmed by the midterm and the job hunt'

  // not checked in: nothing to answer yet, and nothing in the way
  assert.equal((await state('vb1')).vibe_required, false)
  assert.equal((await vibe('vb1', { mood: 'good' })).status, 409, 'check in first')
  assert.equal((await answer('vb3')).data.results[q.id].score, 2, 'a student who did not check in is not held up')

  // checking in switches it on
  assert.equal((await call('POST', `/runs/${run.id}/checkin`, { cookie: w.vb1, body: { code } })).status, 200)
  assert.equal((await state('vb1')).vibe_required, true)
  const blocked = await answer('vb1')
  assert.equal(blocked.status, 409)
  assert.match(blocked.data.error, /vibe check first/, 'the server refuses answers, not just the screen')
  assert.deepEqual((await state('vb1')).vibe_required, true, 'and reloading does not get around it')

  // what is accepted
  assert.equal((await vibe('vb1', { mood: 'great' })).status, 400)
  assert.equal((await vibe('vb1', {})).status, 400)
  assert.equal((await vibe('vb1', { mood: 'bad', note: 'x'.repeat(501) })).status, 400)
  assert.equal((await state('vb1')).vibe_required, true, 'refused attempts do not count')
  assert.equal((await vibe('vb1', { mood: 'not_great', note: `   ${NOTE}  \n ` })).status, 200)
  assert.equal((await state('vb1')).vibe_required, false)
  assert.equal((await answer('vb1')).status, 200, 'now they can take part')

  // a second student, no note (it is optional)
  await call('POST', `/runs/${run.id}/checkin`, { cookie: w.vb2, body: { code } })
  assert.equal((await vibe('vb2', { mood: 'amazing' })).status, 200)
  assert.equal((await vibe('vb2', { mood: 'good', note: '' })).status, 200, 'changing it replaces it')

  // the instructor sees who said what, with the students who may need a word first
  const ins = (await call('GET', `/instructor/runs/${run.id}`, { cookie: prof })).data.vibes
  assert.deepEqual(ins.counts, { amazing: 0, good: 1, ok: 0, not_great: 1, bad: 0 })
  assert.equal(ins.total, 2)
  assert.deepEqual(ins.people.map((p) => [p.name, p.mood, p.note]), [['Vera Bell', 'not_great', NOTE], ['Wes Cole', 'good', '']])

  // private from other students, and sealed in the file
  const others = JSON.stringify(await state('vb2'))
  assert.ok(!others.includes('overwhelmed') && !others.includes('Vera'), 'nobody else sees it')
  const row = dbmod.get('SELECT sealed FROM vibe_checks WHERE student_id = (SELECT id FROM users WHERE email = ?)', rec.emailKey('vb1@pitt.edu'))
  assert.match(row.sealed, /^s1:/)
  assert.ok(!row.sealed.includes('overwhelmed'))
  assert.equal(JSON.stringify(dbmod.all('SELECT * FROM vibe_checks')).includes('not_great'), false, 'not even the mood is readable in the table')

  // the instructor can switch it off, and a student checking in then is not held
  await call('PUT', '/instructor/settings', { cookie: prof, body: { vibe_check_required: false } })
  const w4 = await signIn('vb4@pitt.edu', '10.14.0.4')
  await call('PATCH', '/me', { cookie: w4, body: { section_ids: [sec.id] } })
  await call('POST', `/runs/${run.id}/checkin`, { cookie: w4, body: { code } })
  assert.equal((await call('GET', `/runs/${run.id}/state`, { cookie: w4 })).data.vibe_required, false)
  assert.equal((await call('POST', `/runs/${run.id}/answers`, { cookie: w4, body: { answers: { [q.id]: { index: 1 } } } })).status, 200)
  await call('PUT', '/instructor/settings', { cookie: prof, body: { vibe_check_required: true } })
  assert.equal((await call('PUT', '/instructor/settings', { cookie: prof, body: { vibe_check_required: 'yes' } })).status, 400)

  // and it is in the gradebook and its export
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  const book = (await call('GET', `/instructor/sessions/${sid}/grades`, { cookie: prof })).data
  const gb = (u) => book.rows.find((r) => r.username === u)
  assert.equal(book.has_vibe, true)
  assert.deepEqual([gb('vb1').vibe, gb('vb1').vibe_note, gb('vb2').vibe, gb('vb3').vibe], ['not_great', NOTE, 'good', null])
  const m = toMatrix(book, { perQuestion: false })
  assert.deepEqual(m[0].slice(-2), ['Vibe', 'Vibe note'])
  assert.deepEqual(m.find((r) => r[1] === 'vb1').slice(-2), ['Not great', NOTE])
  assert.deepEqual(m.find((r) => r[1] === 'vb3').slice(-2), ['', ''])
})

await test('pictures and tables in a question: uploaded and checked, shown to students, kept in the text, and cleaned up', async () => {
  resetRateLimits()
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
  const up = (bytes, cookie = prof, type = 'image/png') => call('POST', '/instructor/images', { cookie, raw: bytes, contentType: type })
  const stu = await signIn('pics@pitt.edu', '10.80.0.1')

  // only the instructor uploads, and what is sent has to really be a picture
  assert.equal((await up(PNG, stu)).status, 403)
  assert.equal((await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), prof, 'image/svg+xml')).status, 400, 'no SVG: it can carry scripts')
  assert.equal((await up(Buffer.from('not a picture at all'), prof, 'image/png')).status, 400, 'a file that only claims to be a PNG is refused')
  assert.equal((await up(Buffer.concat([PNG, Buffer.alloc(2_100_000)]))).status, 413)
  const { id } = (await up(PNG)).data
  assert.match(id, /^[a-z0-9]+$/)

  // anyone signed in can view it; nobody else
  const seen = await call('GET', `/images/${id}`, { cookie: stu })
  assert.equal(seen.status, 200)
  assert.equal(seen.res.headers.get('content-type'), 'image/png')
  assert.match(seen.res.headers.get('cache-control'), /immutable/)
  assert.equal(seen.res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await call('GET', `/images/${id}`)).status, 401)
  assert.equal((await call('GET', '/images/nope', { cookie: stu })).status, 404)

  // in the text: a table is part of the stem, image: names the picture, and both survive an export and re-import
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Pictures', mode: 'live' } })).data.session.id
  const text = `1. Use the table.\n| Item | Amount |\n|---|---:|\n| Cash | 5 |\nimage: ${id}\nA. Yes *\nB. No`
  assert.equal((await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text } })).status, 200)
  const [q] = (await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions
  assert.equal(q.image, id)
  assert.match(q.prompt, /\| Item \| Amount \|\n\|---\|---:\|\n\| Cash \| 5 \|/)
  const out = (await call('GET', `/instructor/sessions/${sid}/questions-text`, { cookie: prof })).data.text
  assert.match(out, new RegExp(`image: ${id}`))
  assert.match(out, /\| Cash \| 5 \|/)
  assert.equal((await call('PUT', `/instructor/sessions/${sid}/questions-text`, { cookie: prof, body: { text: out } })).status, 200)
  assert.equal((await call('GET', `/instructor/sessions/${sid}`, { cookie: prof })).data.questions[0].image, id, 'still attached after a round trip')

  // a picture that isn't in this app is explained, not silently dropped
  const bad = await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: '1. Hello?\nimage: zzzzzz\nA. Yes *\nB. No' } })
  assert.equal(bad.status, 400)
  assert.match(JSON.stringify(bad.data), /isn’t in this app/)

  // the simple form can set and clear it
  const made = (await call('POST', `/instructor/sessions/${sid}/questions`, { cookie: prof, body: { kind: 'text', prompt: 'Name it', correct: { accepted: ['x'] }, image_id: id, points_participation: 1, points_correct: 1 } })).data.question
  assert.equal(made.image, id)

  // a picture nothing uses any more is cleared out (after an hour's grace for one not yet saved)
  await call('DELETE', `/instructor/questions/${made.id}`, { cookie: prof })
  await atOffset(2 * 3600_000, () => call('DELETE', `/instructor/questions/${q.id}`, { cookie: prof }))
  assert.equal((await call('GET', `/images/${id}`, { cookie: stu })).status, 404)
})

await test('Canvas: pair a section, bring the roster over, add students by hand, and send attendance and participation at the end of each class', async () => {
  resetRateLimits()
  const canvasMod = await imp('lib/server/canvas.js')
  process.env.CANVAS_RETRY_MS = '0'
  process.env.CANVAS_POLL_MS = '0'
  delete process.env.CANVAS_BASE_URL
  delete process.env.CANVAS_API_TOKEN

  // ---- a pretend Canvas that follows the documented API ----
  const BASE = 'https://canvas.test.edu'
  const fake = { assignments: [], grades: {}, calls: [], token: 'test-token', throttleOnce: true, nextId: 9000, rejectAll: false }
  const roster = [
    { id: 501, name: 'Ann Alpha', email: 'cv1@pitt.edu', login_id: 'cv1', enrollments: [{ course_section_id: 1001 }] },
    { id: 502, name: 'Bo Beta', email: 'bo@gmail.com', login_id: 'bbeta', enrollments: [{ course_section_id: 1001 }] },
    { id: 503, name: 'Cy Nothing', email: '', login_id: null, enrollments: [{ course_section_id: 1001 }] },
    { id: 504, name: 'Di Other', email: 'di@pitt.edu', login_id: 'di', enrollments: [{ course_section_id: 1002 }] },
  ]
  canvasMod.setCanvasTransport(async ({ method, url, headers, body }) => {
    const u = new URL(url)
    fake.calls.push(`${method} ${u.pathname}`)
    const reply = (status, json, link = null) => ({ status, json, link, text: JSON.stringify(json) })
    if (headers.Authorization !== `Bearer ${fake.token}` || fake.rejectAll) return reply(401, { errors: [{ message: 'Invalid access token.' }] })
    if (fake.throttleOnce && u.pathname === '/api/v1/courses') {
      fake.throttleOnce = false
      return { status: 403, json: null, link: null, text: '403 Forbidden (Rate Limit Exceeded)' }
    }
    const form = new URLSearchParams(body || '')
    const path = u.pathname.replace('/api/v1', '')
    if (path === '/users/self') return reply(200, { id: 1, name: 'Pat Prof' })
    if (path === '/courses') {
      return reply(200, [
        { id: 101, name: 'ACCT 0301 Fall 2026', course_code: 'ACCT0301', workflow_state: 'available', term: { name: 'Fall 2026', start_at: '2026-08-25T00:00:00Z', end_at: '2027-05-01T00:00:00Z' } },
        { id: 102, name: 'ACCT 0301 Fall 2019', workflow_state: 'available', term: { name: 'Fall 2019', start_at: '2019-08-25T00:00:00Z', end_at: '2019-12-20T00:00:00Z' } },
        { id: 103, name: 'ACCT 0302 Spring 2027', workflow_state: 'unpublished', term: { name: 'Spring 2027', start_at: '2027-01-10T00:00:00Z', end_at: '2027-05-01T00:00:00Z' } },
      ])
    }
    if (path === '/courses/101/sections') return reply(200, [{ id: 1001, name: 'MWF 9:00', total_students: 3 }, { id: 1002, name: 'MWF 10:00', total_students: 1 }])
    if (path === '/courses/101/users') {
      // two pages, to prove the next link is followed
      if (u.searchParams.get('page') === '2') return reply(200, roster.slice(2))
      return reply(200, roster.slice(0, 2), `<${BASE}/api/v1/courses/101/users?page=2>; rel="next"`)
    }
    if (path === '/courses/101/assignments' && method === 'GET') return reply(200, fake.assignments)
    if (path === '/courses/101/assignments' && method === 'POST') {
      const a = { id: ++fake.nextId, name: form.get('assignment[name]'), points_possible: Number(form.get('assignment[points_possible]')), published: true, submission_types: form.getAll('assignment[submission_types][]'), grading_type: form.get('assignment[grading_type]') }
      fake.assignments.push(a)
      return reply(200, a)
    }
    let m = path.match(/^\/courses\/101\/assignments\/(\d+)$/)
    if (m && method === 'PUT') {
      fake.assignments.find((a) => a.id === Number(m[1])).points_possible = Number(form.get('assignment[points_possible]'))
      return reply(200, {})
    }
    m = path.match(/^\/courses\/101\/assignments\/(\d+)\/submissions\/update_grades$/)
    if (m) {
      const g = (fake.grades[m[1]] ||= {})
      for (const [k, v] of form) {
        const mm = k.match(/^grade_data\[(\d+)\]\[posted_grade\]$/)
        if (mm) g[mm[1]] = Number(v)
      }
      return reply(200, { id: 77, workflow_state: 'queued' })
    }
    if (path === '/progress/77') return reply(200, { id: 77, workflow_state: 'completed' })
    return reply(404, { errors: [{ message: 'not found' }] })
  })
  const attendanceOf = () => fake.assignments.find((a) => a.name === 'Attendance')
  const participationOf = () => fake.assignments.find((a) => a.name.toLowerCase() === 'participation')

  // ---- not connected, then connected ----
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Canvas section' } })).data.section
  assert.equal((await call('GET', '/instructor/canvas', { cookie: people.amy })).status, 403)
  assert.deepEqual((await call('GET', '/instructor/canvas', { cookie: prof })).data.connection.configured, false)
  assert.equal((await call('GET', '/instructor/canvas/courses', { cookie: prof })).status, 409, 'a clear message, not a crash')
  process.env.CANVAS_BASE_URL = BASE
  process.env.CANVAS_API_TOKEN = 'test-token'
  const conn = (await call('GET', '/instructor/canvas', { cookie: prof })).data
  assert.deepEqual([conn.connection.configured, conn.connection.user, conn.connection.host], [true, 'Pat Prof', 'canvas.test.edu'])
  assert.ok(!JSON.stringify(conn).includes('test-token'), 'the token never leaves the server')

  // ---- pair with a section in a current or future term ----
  const courses = (await call('GET', '/instructor/canvas/courses', { cookie: prof })).data.courses
  assert.deepEqual(courses.map((c) => c.name), ['ACCT 0301 Fall 2026', 'ACCT 0302 Spring 2027'], 'the course from 2019 is not offered; the unpublished future one is')
  assert.equal((await call('PUT', `/instructor/sections/${sec.id}/canvas`, { cookie: prof, body: { course_id: '102', section_id: '1001' } })).status, 400)
  assert.equal((await call('PUT', `/instructor/sections/${sec.id}/canvas`, { cookie: prof, body: { course_id: '101', section_id: '9999' } })).status, 400)
  const paired = (await call('PUT', `/instructor/sections/${sec.id}/canvas`, { cookie: prof, body: { course_id: '101', section_id: '1001' } })).data.canvas
  assert.deepEqual([paired.course.name, paired.section.name], ['ACCT 0301 Fall 2026', 'MWF 9:00'])

  // ---- the roster: a preview first, then the real thing ----
  const cv1 = await signIn('cv1@pitt.edu', '10.90.0.1') // already has an account, and signed in before
  const preview = (await call('POST', `/instructor/sections/${sec.id}/canvas/roster`, { cookie: prof, body: { dry_run: true } })).data
  assert.deepEqual([preview.dry_run, preview.in_canvas, preview.added, preview.already_here, preview.skipped.length], [true, 3, 1, 1, 1])
  assert.equal((await call('GET', `/instructor/sections/${sec.id}/students`, { cookie: prof })).data.students.length, 0, 'a preview creates nothing')
  const imported = (await call('POST', `/instructor/sections/${sec.id}/canvas/roster`, { cookie: prof, body: {} })).data
  assert.deepEqual([imported.added, imported.already_here, imported.guessed_email, imported.skipped.map((x) => x.name)], [1, 1, 1, ['Cy Nothing']])
  const students = (await call('GET', `/instructor/sections/${sec.id}/students`, { cookie: prof })).data.students
  assert.deepEqual(students.map((x) => [x.name, x.email, x.canvas, x.signed_in]), [['Ann Alpha', 'cv1@pitt.edu', true, true], ['Bo Beta', 'bbeta@pitt.edu', true, false]])
  assert.equal((await call('GET', '/me', { cookie: cv1 })).data.user.full_name, 'Ann Alpha', 'a name Canvas knows fills a blank one')

  // ---- students added by hand ----
  assert.equal((await call('POST', `/instructor/sections/${sec.id}/students`, { cookie: prof, body: { email: 'manual@gmail.com' } })).status, 400)
  assert.equal((await call('POST', `/instructor/sections/${sec.id}/students`, { cookie: prof, body: { email: 'prof@pitt.edu' } })).status, 400)
  const hand = (await call('POST', `/instructor/sections/${sec.id}/students`, { cookie: prof, body: { email: 'Manual@Pitt.edu', name: 'Max Manual' } })).data.student
  assert.deepEqual([hand.email, hand.name, hand.canvas, hand.signed_in], ['manual@pitt.edu', 'Max Manual', false, false])
  // an account nobody has signed into yet can be claimed with the day-one class code, like a brand new one
  const code = (await call('POST', '/instructor/activation', { cookie: prof, body: { hours: 3 } })).data.code
  assert.equal((await call('POST', '/auth/activate', { body: { email: 'manual@pitt.edu', code }, ip: '10.90.0.5' })).status, 200)
  resetRateLimits()
  assert.equal((await call('POST', '/auth/activate', { body: { email: 'manual@pitt.edu', code }, ip: '10.90.0.5' })).status, 409, 'once it has been used, it is an ordinary account')
  await call('DELETE', '/instructor/activation', { cookie: prof })

  // ---- a class: attendance and one right answer, then it ends ----
  const bo = await signIn('bbeta@pitt.edu', '10.90.0.2')
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Canvas class', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 }, points_participation: 1, points_correct: 2 })).data.question
  const runClass = async (who) => {
    const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
    await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { attendance_open: true } })
    const ac = (await call('POST', `/instructor/runs/${run.id}/attendance-code`, { cookie: prof })).data.code
    for (const c of who) {
      await call('POST', `/runs/${run.id}/checkin`, { cookie: c, body: { code: ac } })
      await call('POST', `/runs/${run.id}/vibe`, { cookie: c, body: { mood: 'good' } })
    }
    await open(run.id, { question_ids: [q.id], seconds: 0 })
    await call('POST', `/runs/${run.id}/answers`, { cookie: cv1, body: { answers: { [q.id]: { index: 1 } } } })
    await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
    await call('PATCH', `/instructor/runs/${run.id}/questions/${q.id}`, { cookie: prof, body: { reveal: true } })
    const ended = await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
    assert.equal(ended.status, 200, 'ending a class is never held up by Canvas')
    for (let i = 0; i < 60; i++) {
      const info = (await call('GET', '/instructor/canvas', { cookie: prof })).data.sections.find((x) => x.id === sec.id).canvas
      if (info.last_sync && info.last_sync.at !== (runClass.prev || '')) return (runClass.prev = info.last_sync.at, info.last_sync)
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error('the sync after the class never happened')
  }
  fake.assignments.push({ id: 5000, name: 'participation', points_possible: 0, published: true }) // the instructor already made this one
  const first = await runClass([cv1]) // Ann attends and answers; Bo is absent
  assert.deepEqual([first.ok, first.trigger, first.attendance.created, first.participation.created], [true, 'class ended', true, false], 'attendance was made; the participation one that was already there was used')
  assert.deepEqual([attendanceOf().points_possible, attendanceOf().grading_type, attendanceOf().submission_types], [1, 'points', ['none']])
  assert.deepEqual(fake.grades[attendanceOf().id], { 501: 1, 502: 0 }, 'Ann was there, Bo was not; the student added by hand and the one Canvas has no email for are not sent')
  assert.deepEqual([participationOf().points_possible, fake.grades[participationOf().id]], [3, { 501: 3, 502: 0 }])
  assert.match(first.notes[0], /1 student isn’t linked to Canvas/)
  assert.ok(fake.calls.filter((c) => c === 'GET /api/v1/courses').length >= 2, 'it was rate limited once and waited, then carried on')

  // a second class adds to the totals; points per class and a fixed total are options
  await call('PATCH', `/instructor/sections/${sec.id}/canvas`, { cookie: prof, body: { attendance_points: 2, participation_scale: 100 } })
  const second = await runClass([cv1, bo])
  assert.equal(attendanceOf().points_possible, 4, '2 classes x 2 points')
  assert.deepEqual(fake.grades[attendanceOf().id], { 501: 4, 502: 2 })
  assert.equal(participationOf().points_possible, 100)
  assert.deepEqual(fake.grades[participationOf().id], { 501: 100, 502: 0 }, 'Ann earned everything available, so full marks out of 100')
  assert.equal(second.participation.points_possible, 100)

  // a preview sends nothing and creates nothing
  const calls0 = fake.calls.length
  fake.assignments.splice(0, fake.assignments.length) // someone deleted both assignments in Canvas
  const dry = (await call('POST', `/instructor/sections/${sec.id}/canvas/sync`, { cookie: prof, body: { dry_run: true } })).data
  assert.deepEqual([dry.dry_run, dry.attendance.created, dry.participation.created], [true, true, true], 'it says what it would create')
  assert.equal(fake.assignments.length, 0)
  assert.ok(!fake.calls.slice(calls0).some((c) => c.startsWith('POST') || c.startsWith('PUT')), 'a preview only reads')
  const real = (await call('POST', `/instructor/sections/${sec.id}/canvas/sync`, { cookie: prof, body: {} })).data
  assert.deepEqual([real.ok, fake.assignments.map((a) => a.name).sort()], [true, ['Attendance', 'participation']], 'put back automatically, under the names it had been using')

  // a Canvas problem is reported, not hidden, and does not stop a class from ending
  fake.rejectAll = true
  const failed = await call('POST', `/instructor/sections/${sec.id}/canvas/sync`, { cookie: prof, body: {} })
  assert.equal(failed.status, 502)
  assert.match(failed.data.error, /didn’t accept the API token/)
  assert.ok(!JSON.stringify(failed.data).includes('test-token'))
  const afterFail = (await call('GET', '/instructor/canvas', { cookie: prof })).data.sections.find((x) => x.id === sec.id).canvas
  assert.equal(afterFail.last_sync.ok, false)
  fake.rejectAll = false

  // auto sync can be switched off, and unpairing forgets the links but keeps the students
  await call('PATCH', `/instructor/sections/${sec.id}/canvas`, { cookie: prof, body: { auto_sync: false } })
  const n = fake.calls.length
  const run3 = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await call('PATCH', `/instructor/runs/${run3.id}`, { cookie: prof, body: { status: 'ended' } })
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(fake.calls.length, n, 'with auto sync off, ending a class does not touch Canvas')
  await call('DELETE', `/instructor/sections/${sec.id}/canvas`, { cookie: prof })
  assert.equal((await call('GET', `/instructor/sections/${sec.id}/students`, { cookie: prof })).data.students.length, 3)
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM canvas_links WHERE section_id = ?', sec.id).n, 0)
  assert.equal((await call('POST', `/instructor/sections/${sec.id}/canvas/sync`, { cookie: prof, body: {} })).status, 409)
  canvasMod.setCanvasTransport(null)
  delete process.env.CANVAS_BASE_URL
  delete process.env.CANVAS_API_TOKEN
})

await test('clearing a session wipes what students did and keeps the questions; deleting works even with a class running', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Clear section' } })).data.section
  const stu = await signIn('clearme@pitt.edu', '10.70.0.1')
  await call('PATCH', '/me', { cookie: stu, body: { section_ids: [sec.id] } })
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Test run', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { attendance_open: true } })
  const code = (await call('POST', `/instructor/runs/${run.id}/attendance-code`, { cookie: prof })).data.code
  await call('POST', `/runs/${run.id}/checkin`, { cookie: stu, body: { code } })
  await call('POST', `/runs/${run.id}/vibe`, { cookie: stu, body: { mood: 'good' } })
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  await call('POST', `/runs/${run.id}/answers`, { cookie: stu, body: { answers: { [q.id]: { index: 1 } } } })
  const row = async () => (await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.find((x) => x.id === sid)
  assert.deepEqual([(await row()).runs.length, (await row()).response_count, (await row()).checkin_count], [1, 1, 1], 'the list says what is there, so a confirmation can say what would be lost')

  // clear: the class, its answers, check-ins and vibes go; the session and its question stay
  assert.equal((await call('POST', `/instructor/sessions/${sid}/clear`, { cookie: stu })).status, 403)
  assert.equal((await call('POST', `/instructor/sessions/${sid}/clear`, { cookie: prof })).data.cleared, 1)
  const after = await row()
  assert.deepEqual([after.runs.length, after.response_count, after.checkin_count, after.question_count], [0, 0, 0, 1])
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM vibe_checks WHERE run_id = ?', run.id).n, 0)
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM attendance WHERE run_id = ?', run.id).n, 0)

  // it can be run again from scratch, and deleting with a class running needs the explicit say-so
  const run2 = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  assert.equal((await call('DELETE', `/instructor/sessions/${sid}`, { cookie: prof })).status, 409, 'not by accident')
  assert.equal((await call('DELETE', `/instructor/sessions/${sid}?force=1`, { cookie: prof })).status, 200)
  assert.equal((await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.some((x) => x.id === sid), false)
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM runs WHERE id = ?', run2.id).n, 0)
})

await test('a whole course as text: preview changes nothing, apply builds it, the export reads back in place, and mistakes name their line', async () => {
  resetRateLimits()
  const { COURSE_TEMPLATE } = await imp('lib/courseText.js')
  const post = (action, body, cookie = prof) => call('POST', `/instructor/course-text/${action}`, { cookie, body })
  const groupsNow = async () => (await call('GET', '/instructor/groups', { cookie: prof })).data.groups
  const before = (await groupsNow()).length

  // the template itself is a valid course. A preview shows what would happen and changes nothing.
  const pre = (await post('preview', { text: COURSE_TEMPLATE })).data
  assert.deepEqual([pre.dry_run, pre.group.created, pre.sessions.map((x) => [x.action, x.created])], [true, true, [['created', 8], ['created', 4], ['created', 3]]])
  assert.deepEqual(pre.sections_created, ['ACCT 0301 Section 1 (MWF 9:00)', 'ACCT 0301 Section 2 (MWF 10:00)'])
  assert.equal((await groupsNow()).length, before, 'a preview leaves no group behind')
  assert.equal((await call('GET', '/sections', { cookie: prof })).data.sections.some((x) => x.name.startsWith('ACCT 0301 Section 2')), false, 'and no sections')

  // apply it: the group, its sections, three sessions with their questions
  assert.equal((await post('apply', { text: COURSE_TEMPLATE }, people.amy)).status, 403, 'students cannot')
  const done = (await post('apply', { text: COURSE_TEMPLATE })).data
  const g = (await groupsNow()).find((x) => x.name === 'Managerial Accounting')
  assert.equal(g.section_ids.length, 2)
  const sessions = (await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.filter((x) => x.group_id === g.id)
  assert.deepEqual(sessions.map((x) => [x.title, x.mode, x.question_count]).sort(), [['Week 1: Everyday question types', 'live', 8], ['Week 2 Quiz: Hartwell Consulting', 'quiz', 3], ['Week 2: Accounting problems', 'live', 4]])
  assert.equal(done.sessions.length, 3)
  assert.equal((await post('apply', { text: COURSE_TEMPLATE })).status, 409, 'the same course name cannot be created twice')

  // the export reads straight back in, updating the same sessions and questions rather than adding copies
  const exported = (await call('GET', `/instructor/groups/${g.id}/text`, { cookie: prof })).data.text
  assert.match(exported, /^\/\/ Edit this text/)
  assert.match(exported, /=== SESSION: Week 1: Everyday question types ===\nmode: live\nid: /)
  const again = (await post('apply', { text: exported, group_id: g.id })).data
  assert.deepEqual(again.sessions.map((x) => [x.action, x.created, x.deleted]), [['updated', 0, 0], ['updated', 0, 0], ['updated', 0, 0]])
  assert.equal((await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.filter((x) => x.group_id === g.id).length, 3)

  // edit: reword a question, add a session, drop one (only removed when asked)
  const edited = exported
    .replace('Which account is debited when wages are accrued?', 'Which account is DEBITED when wages are accrued?')
    .replace(/=== SESSION: Week 2 Quiz[\s\S]*$/, '=== SESSION: Week 3: New topic ===\nmode: live\n\n1. What does a credit to Cash do?\nA. Increases it\nB. Decreases it *\npoints: 1 + 1\ntime: 30\n')
  const kept = (await post('preview', { text: edited, group_id: g.id })).data
  assert.deepEqual([kept.sessions.map((x) => x.action), kept.removed, kept.kept], [['updated', 'updated', 'created'], [], ['Week 2 Quiz: Hartwell Consulting']])
  const cut = (await post('apply', { text: edited, group_id: g.id, remove_missing: true })).data
  assert.deepEqual(cut.removed, ['Week 2 Quiz: Hartwell Consulting'])
  const now = (await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.filter((x) => x.group_id === g.id)
  assert.deepEqual(now.map((x) => x.title).sort(), ['Week 1: Everyday question types', 'Week 2: Accounting problems', 'Week 3: New topic'])
  const first = now.find((x) => x.title.startsWith('Week 1'))
  assert.match((await call('GET', `/instructor/sessions/${first.id}/questions-text`, { cookie: prof })).data.text, /DEBITED/)

  // a mistake is reported against the line it is on, and nothing is changed
  const lines = exported.split('\n')
  const at = lines.findIndex((l) => l.startsWith('answer: 540'))
  lines[at] = 'points: lots'
  const bad = await post('apply', { text: lines.join('\n'), group_id: g.id })
  assert.equal(bad.status, 400)
  assert.ok(bad.data.details.some((e) => Math.abs(e.line - (at + 1)) <= 2 && /Week 1/.test(e.message)), 'the problem is reported near the line that was changed: ' + JSON.stringify(bad.data.details))
  assert.equal((await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.filter((x) => x.group_id === g.id).length, 3)
  assert.equal((await post('apply', { text: 'just some questions\n1. Hello?' })).status, 400, 'text with no sessions is explained, not guessed at')
})

await test('sign-in codes for locked-out students, groups of sessions, the course gradebook, unlock, and the game total', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Course section' } })).data.section
  const stu = await signIn('locked@pitt.edu', '10.60.0.1')
  await call('PATCH', '/me', { cookie: stu, body: { section_ids: [sec.id], full_name: 'Lena Locked' } })
  const id = (await call('GET', '/me', { cookie: stu })).data.user.id
  const activate = (email, code) => call('POST', '/auth/activate', { body: { email, code }, ip: '10.60.0.2' })

  // a one-time code from the instructor: only the instructor can make it, it works once, and it runs out
  assert.equal((await call('POST', `/instructor/students/${id}/rescue-code`, { cookie: stu })).status, 403)
  const { code } = (await call('POST', `/instructor/students/${id}/rescue-code`, { cookie: prof })).data
  assert.match(code, /^\d{6}$/)
  assert.equal((await activate('locked@pitt.edu', code === '000000' ? '111111' : '000000')).status, 409, 'a wrong code does nothing')
  const ok = await activate('locked@pitt.edu', code)
  assert.equal(ok.status, 200)
  assert.equal((await call('GET', '/me', { cookie: ok.res.headers.get('set-cookie').split(';')[0] })).data.user.email, 'locked@pitt.edu')
  assert.equal((await activate('locked@pitt.edu', code)).status, 409, 'and only once')
  const again = (await call('POST', `/instructor/students/${id}/rescue-code`, { cookie: prof })).data.code
  resetRateLimits()
  assert.equal((await atOffset(31 * 60_000, () => activate('locked@pitt.edu', again))).status, 409, 'thirty minutes, no longer')
  assert.equal((await call('POST', '/instructor/students/nobody/rescue-code', { cookie: prof })).status, 404)
  assert.equal((await activate('someone-else@pitt.edu', again)).status, 400, 'a student code does not work for anyone else')

  // groups: sessions can be filed, each group has its sections, and deleting a group keeps the sessions
  const g = (await call('POST', '/instructor/groups', { cookie: prof, body: { name: 'Managerial', section_ids: [sec.id] } })).data.group
  assert.deepEqual(g.section_ids, [sec.id])
  assert.equal((await call('POST', '/instructor/groups', { cookie: prof, body: { name: 'Bad', section_ids: ['nope'] } })).status, 400)
  assert.equal((await call('POST', '/instructor/groups', { cookie: stu, body: { name: 'Sneaky' } })).status, 403)
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Filed', mode: 'live' } })).data.session.id
  await call('PATCH', `/instructor/sessions/${sid}`, { cookie: prof, body: { group_id: g.id } })
  const filed = (await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.find((x) => x.id === sid)
  assert.equal(filed.group_id, g.id)
  assert.equal((await call('PATCH', `/instructor/groups/${g.id}`, { cookie: prof, body: { name: 'Managerial II', section_ids: [] } })).data.group.section_ids.length, 0)
  await call('DELETE', `/instructor/groups/${g.id}`, { cookie: prof })
  assert.equal((await call('GET', '/instructor/sessions', { cookie: prof })).data.sessions.find((x) => x.id === sid).group_id, null)
  assert.equal((await call('GET', '/instructor/groups', { cookie: prof })).data.groups.some((x) => x.id === g.id), false)

  // the course gradebook lists the section's students with attendance, points and vibe
  const book = (await call('GET', `/instructor/course?section=${sec.id}`, { cookie: prof })).data
  const row = book.rows.find((r) => r.email === 'locked@pitt.edu')
  assert.deepEqual([row.name, row.attended, row.classes, row.percent, row.vibe], ['Lena Locked', 0, 0, null, null])
  assert.deepEqual((await call('GET', `/instructor/students/${id}/vibes`, { cookie: prof })).data.vibes, [])
  assert.equal((await call('GET', '/instructor/course', { cookie: stu })).status, 403)

  // the game total is editable, with whole-point splits
  const put = (body) => call('PUT', '/instructor/settings', { cookie: prof, body })
  assert.equal((await put({ game_total_points: 5 })).status, 400)
  const on = (await put({ game_mode: true, game_total_points: 100, game_participation_percent: 33 })).data.settings
  assert.deepEqual([on.default_points_participation, on.default_points_correct, on.game_total_points], [33, 67, 100])
  await put({ game_mode: false, game_total_points: 1000, game_participation_percent: 50 })

  // unlocking: take the lock off and the answer can be changed
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  const send = (answer, locks) => call('POST', `/runs/${run.id}/answers`, { cookie: stu, body: { answers: { [q.id]: answer }, locks } })
  await send({ index: 0 }, { [q.id]: true })
  assert.match((await send({ index: 1 })).data.errors[q.id], /locked in/)
  assert.equal((await send({ index: 0 }, { [q.id]: false })).data.results[q.id].locked, false)
  assert.equal((await send({ index: 1 })).data.results[q.id].score, 2, 'after unlocking, it can change')
})

await test('locking in, reactions, and game mode', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Game section' } })).data.section
  const w = {}
  for (const [n, ip] of [['gm1', '10.50.0.1'], ['gm2', '10.50.0.2']]) {
    w[n] = await signIn(`${n}@pitt.edu`, ip)
    await call('PATCH', '/me', { cookie: w[n], body: { section_ids: [sec.id] } })
  }
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Game', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })
  const send = (n, answer, extra = {}) => call('POST', `/runs/${run.id}/answers`, { cookie: w[n], body: { answers: { [q.id]: answer }, ...extra } })
  const mine = async (n) => Object.values((await call('GET', `/runs/${run.id}/state`, { cookie: w[n] })).data.responses)[0]

  // lock in: the answer stays, can't be changed, but how sure they are still can be
  assert.equal((await send('gm1', { index: 0 })).status, 200)
  assert.equal((await send('gm1', { index: 0 }, { locks: { [q.id]: true } })).data.results[q.id].locked, true)
  assert.match((await send('gm1', { index: 1 })).data.errors[q.id], /locked in your answer/)
  assert.equal((await send('gm1', { index: 0 }, { confidences: { [q.id]: 'lost' } })).data.results[q.id].confidence, 'lost')
  assert.deepEqual([(await mine('gm1')).locked, (await mine('gm1')).answer.index], [true, 0])
  assert.equal((await send('gm2', { index: 1 })).status, 200)
  assert.equal((await mine('gm2')).locked, false, 'others are not affected')

  // reactions: one of five emoji, and not in a flood
  assert.equal((await call('POST', `/runs/${run.id}/react`, { cookie: w.gm1, body: { emoji: '🔥' } })).status, 200)
  assert.equal((await call('POST', `/runs/${run.id}/react`, { cookie: w.gm1, body: { emoji: '💩' } })).status, 400)
  assert.equal((await call('POST', `/runs/${run.id}/react`, { cookie: w.gm1, body: { emoji: '😵‍💫' } })).status, 200, 'spiral eyes is one of the six')
  resetRateLimits()
  let last
  for (let i = 0; i < 11; i++) last = await call('POST', `/runs/${run.id}/react`, { cookie: w.gm2, body: { emoji: '👍' } })
  assert.equal(last.status, 429)

  // game mode: 1000 points a question, split by the weight; turning it off puts the old defaults back
  const put = (body) => call('PUT', '/instructor/settings', { cookie: prof, body })
  assert.equal((await put({ game_participation_percent: 101 })).status, 400)
  const on = (await put({ game_mode: true, game_participation_percent: 40 })).data.settings
  assert.deepEqual([on.default_points_participation, on.default_points_correct], [400, 600])
  assert.equal((await put({ game_mode: true, game_participation_percent: 50, apply_to_existing: true })).data.settings.default_points_correct, 500)
  const [wrong, right] = [await mine('gm1'), await mine('gm2')]
  assert.deepEqual([wrong.score, right.score], [500, 1000], 'every question and every answer was re-marked, 500 + 500')
  assert.equal(wrong.locked, true, 'and the lock and the confidence survived the re-marking')
  assert.equal(wrong.confidence, 'lost')
  const off = (await put({ game_mode: false })).data.settings
  assert.deepEqual([off.game_mode, off.default_points_participation, off.default_points_correct], [0, 1, 1])
})

await test('the class code signs new students in on day one, and can never be used to become someone else', async () => {
  resetRateLimits()
  const activate = (email, code, ip = '10.40.0.1') => call('POST', '/auth/activate', { body: { email, code }, ip })
  assert.equal((await activate('act0@pitt.edu', '123456')).status, 400, 'no code has been made yet')
  assert.equal((await call('POST', '/instructor/activation', { cookie: people.amy, body: {} })).status, 403, 'students cannot make one')

  const made = (await call('POST', '/instructor/activation', { cookie: prof, body: { hours: 24 } })).data
  assert.equal(made.active, true)
  assert.match(made.code, /^\d{6}$/)
  const stored = dbmod.get("SELECT value FROM settings WHERE key = 'activation_sealed'").value
  assert.ok(stored.startsWith('s1:') && !stored.includes(made.code), 'the code is sealed in the database')

  // a brand-new student: wrong code refused, right code signs them in on this device
  assert.equal((await activate('act1@pitt.edu', made.code === '000000' ? '111111' : '000000')).status, 400)
  const ok = await activate('act1@pitt.edu', ` ${made.code} `)
  assert.equal(ok.status, 200, JSON.stringify(ok.data))
  const cookie = ok.res.headers.get('set-cookie').split(';')[0]
  assert.match(ok.res.headers.get('set-cookie'), /Max-Age=12960000/, '150 days')
  assert.equal((await call('GET', '/me', { cookie })).data.user.email, 'act1@pitt.edu')
  assert.equal((await call('GET', '/instructor/activation', { cookie: prof })).data.activated, 1)

  // the narrow rules: nobody who already exists, no instructors, only the school's addresses
  assert.equal((await activate('act1@pitt.edu', made.code)).status, 409, 'a second device for the same email must use an emailed code')
  assert.equal((await activate('amy@pitt.edu', made.code)).status, 409, 'and so must anyone who has ever signed in')
  assert.equal((await activate('prof@pitt.edu', made.code)).status, 403, 'an instructor address can never be claimed with the room\'s code')
  assert.equal((await activate('someone@gmail.com', made.code)).status, 400)
  assert.equal(dbmod.get('SELECT activated_via FROM users WHERE email = ?', rec.emailKey('amy@pitt.edu')).activated_via, 'email')

  // later sign-ins use an emailed code, as before
  const again = await signIn('act1@pitt.edu', '10.40.0.2')
  assert.equal((await call('GET', '/me', { cookie: again })).data.user.email, 'act1@pitt.edu')

  // guessing is limited, and the code can be ended or can run out
  resetRateLimits()
  let last
  for (let i = 0; i < 9; i++) last = await activate('guess@pitt.edu', '000001')
  assert.equal(last.status, 429, 'too many tries for one email')
  resetRateLimits()
  assert.equal((await atOffset(25 * 3600_000, () => activate('late@pitt.edu', made.code))).status, 400, 'it has expired a day later')
  await call('DELETE', '/instructor/activation', { cookie: prof })
  assert.equal((await activate('late2@pitt.edu', made.code)).status, 400, 'ended by the instructor')
  assert.equal((await call('GET', '/instructor/activation', { cookie: prof })).data.active, false)
})

await test('a slow email does not trap the student: asking again keeps the earlier code working', async () => {
  const email = 'slowmail@pitt.edu'
  const ask = async (offsetMs = 0) => {
    resetRateLimits()
    const before = sent.length
    const r = await atOffset(offsetMs, () => call('POST', '/auth/request', { body: { email }, ip: '10.20.0.1' }))
    assert.equal(r.status, 200, JSON.stringify(r.data))
    return sent[sent.length - 1].text.match(/\b(\d{6})\b/)[1]
  }
  const tryCode = async (code, offsetMs = 0) => {
    resetRateLimits()
    return atOffset(offsetMs, () => call('POST', '/auth/verify', { body: { email, code }, ip: '10.20.0.1' }))
  }
  const MIN = 60_000

  // the first email is slow, so the student asks again; the first one then arrives and still works
  const first = await ask()
  const second = await ask()
  assert.notEqual(first, second)
  assert.equal((await tryCode(first)).status, 200, 'the slow first email works when it finally turns up')

  // signing in uses them all up (a code is good once)
  assert.equal((await tryCode(second)).status, 400, 'one sign-in, one use')

  // three are good at once; a fourth retires the oldest
  const a = await ask()
  const b = await ask()
  const c = await ask()
  const d = await ask()
  assert.equal((await tryCode(a)).status, 400, 'the oldest of four is retired')
  for (const x of [b, c]) {
    const w = await tryCode('000000')
    assert.equal(w.status, 400)
    void x
  }
  assert.equal((await tryCode(c)).status, 200, 'but the three newest all work')

  // each runs out on its own schedule, ten minutes after it was sent
  const e1 = await ask(0)
  const e2 = await ask(8 * MIN)
  assert.equal((await tryCode(e1, 11 * MIN)).status, 400, 'the first ran out after ten minutes')
  assert.equal((await tryCode(e2, 11 * MIN)).status, 200, 'the second, sent later, is still good')

  // wrong guesses are still counted across all of them, and still lock it
  const f1 = await ask()
  const f2 = await ask()
  for (let i = 0; i < 5; i++) assert.equal((await tryCode(i === 0 ? '111111' : '222222')).status, 400)
  assert.equal((await tryCode(f2)).status, 400, 'five wrong guesses lock every code for that address')
  assert.equal((await tryCode(f1)).status, 400)

  // and the safety limits are untouched: still a gap between requests
  resetRateLimits()
  await call('POST', '/auth/request', { body: { email }, ip: '10.20.0.1' })
  assert.equal((await call('POST', '/auth/request', { body: { email }, ip: '10.20.0.1' })).status, 429)
  // the list of codes holds only fingerprints
  const row = dbmod.get('SELECT * FROM login_codes WHERE email = ?', rec.emailKey(email))
  assert.ok(!row.older.includes(email.split('@')[0]))
  assert.ok(JSON.parse(row.older).every((c) => /^[0-9a-f]{20,}$/.test(c.h)))
})

await test('the instructor can send themselves a test email to see how fast email really is', async () => {
  resetRateLimits()
  const before = sent.length
  const r = await call('POST', '/instructor/test-email', { cookie: prof })
  assert.equal(r.status, 200, JSON.stringify(r.data))
  assert.equal(sent.length, before + 1)
  const m = sent[sent.length - 1]
  assert.equal(m.to, 'prof@pitt.edu', 'it goes to their own address, never anyone else\'s')
  assert.match(m.subject, /test email, sent \d/)
  assert.ok(!/\b\d{6}\b/.test(m.text.replace(/\d{1,2}:\d{2}:\d{2}/g, '')), 'and holds no sign-in code')
  assert.deepEqual(Object.keys(r.data).sort(), ['acceptedMs', 'from', 'host', 'port', 'response', 'sentAt'])
  assert.ok(Date.now() - Date.parse(r.data.sentAt) < 5000)
  // students cannot use it, and it cannot be used to flood
  assert.equal((await call('POST', '/instructor/test-email', { cookie: people.amy })).status, 403)
  for (let i = 0; i < 4; i++) await call('POST', '/instructor/test-email', { cookie: prof })
  assert.equal((await call('POST', '/instructor/test-email', { cookie: prof })).status, 429)
  // if the mail service refuses it, they are told so plainly
  resetRateLimits()
  setMailer(async () => { throw new Error('535 Authentication failed') })
  const bad = await call('POST', '/instructor/test-email', { cookie: prof })
  setMailer(async (mm) => sent.push(mm))
  assert.equal(bad.status, 502)
  assert.match(bad.data.error, /would not take it: 535 Authentication failed/)
})

await test('a delayed older answer cannot overwrite a newer one (a retry on bad Wi-Fi is safe)', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Bad wifi section' } })).data.section
  await call('PATCH', '/me', { cookie: people.zoe, body: { section_ids: [S.a.id, sec.id] } })
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Wifi', mode: 'quiz' } })).data.session.id
  const q1 = (await add(sid, { kind: 'mc', prompt: 'One', choices: ['a', 'b', 'c'], correct: { index: 1 } })).data.question
  const q2 = (await add(sid, { kind: 'mc', prompt: 'Two', choices: ['a', 'b', 'c'], correct: { index: 2 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, {})
  const send = (answers, revs) => call('POST', `/runs/${run.id}/answers`, { cookie: people.zoe, body: { answers, revs } })
  const stored = (q) => rec.openResponse(dbmod.get('SELECT * FROM responses WHERE run_id = ? AND question_id = ?', run.id, q.id))
  const idx = (q) => JSON.parse(stored(q).answer).index

  // the newer answer (rev 2000) arrives first, then the older one that was stuck on the way
  assert.equal((await send({ [q1.id]: { index: 1 } }, { [q1.id]: 2000 })).data.results[q1.id].stale, undefined)
  const late = (await send({ [q1.id]: { index: 0 } }, { [q1.id]: 1000 })).data.results[q1.id]
  assert.equal(late.stale, true, 'the old one is recognised as old')
  assert.deepEqual(late.answer, { index: 1 }, 'and the phone is told what is really saved')
  assert.equal(late.score, 2, 'with the real score')
  assert.equal(idx(q1), 1, 'nothing was overwritten')
  assert.equal(stored(q1).rev, 2000)

  // an answer that is genuinely newer does replace it; an identical revision does not
  assert.equal((await send({ [q1.id]: { index: 2 } }, { [q1.id]: 3000 })).data.results[q1.id].stale, undefined)
  assert.equal(idx(q1), 2)
  assert.equal((await send({ [q1.id]: { index: 0 } }, { [q1.id]: 3000 })).data.results[q1.id].stale, true, 'the same revision twice: first one stands')
  assert.equal(idx(q1), 2)

  // a request sent twice is harmless
  const once = (await send({ [q1.id]: { index: 2 } }, { [q1.id]: 3000 })).data.results[q1.id]
  assert.equal(once.stale, true)
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM responses WHERE run_id = ? AND question_id = ? AND student_id = ?', run.id, q1.id, ids.zoe).n, 1)

  // a quiz sends several answers at once; each is judged on its own revision
  const mixed = (await send({ [q1.id]: { index: 0 }, [q2.id]: { index: 2 } }, { [q1.id]: 500, [q2.id]: 600 })).data.results
  assert.equal(mixed[q1.id].stale, true, 'question one: stale')
  assert.equal(mixed[q2.id].stale, undefined, 'question two: new, so saved')
  assert.equal(idx(q1), 2)
  assert.equal(idx(q2), 2)

  // no revision at all (an older page) always counts as the newest, even twice in the same millisecond
  assert.equal((await send({ [q1.id]: { index: 0 } }, undefined)).data.results[q1.id].stale, undefined)
  assert.equal((await send({ [q1.id]: { index: 1 } }, undefined)).data.results[q1.id].stale, undefined)
  assert.equal(idx(q1), 1)
  // garbage revisions are ignored rather than rejected
  assert.equal((await send({ [q1.id]: { index: 2 } }, { [q1.id]: 'soon' })).data.results[q1.id].stale, undefined)
  assert.equal(idx(q1), 2)

  // a phone with its clock set to next year cannot lock itself out of changing its answer
  const future = Date.now() + 365 * 86400_000
  assert.equal((await send({ [q1.id]: { index: 0 } }, { [q1.id]: future })).data.results[q1.id].stale, undefined)
  assert.ok(stored(q1).rev < Date.now() + 700_000, 'the impossible revision was replaced')
  assert.equal((await send({ [q1.id]: { index: 1 } }, undefined)).data.results[q1.id].stale, undefined, 'and the next change still goes through')
  assert.equal(idx(q1), 1)

  // a late answer is NOT accepted just because it says it was made earlier: closed is closed
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  const tooLate = await send({ [q1.id]: { index: 2 } }, { [q1.id]: Date.now() - 60_000 })
  assert.match(tooLate.data.errors[q1.id], /closed/)
  assert.equal(idx(q1), 1)

  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  await call('PATCH', '/me', { cookie: people.zoe, body: { section_ids: [S.a.id] } })
})

await test('end to end: the phone’s retry queue against the real server, with the network failing at the worst moments', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Flaky wifi lecture' } })).data.section
  await call('PATCH', '/me', { cookie: people.cat, body: { section_ids: [S.a.id, sec.id] } })
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Flaky', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'Pick', choices: ['a', 'b', 'c'], correct: { index: 1 } })).data.question
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })

  const stored = () => dbmod.all('SELECT * FROM responses WHERE run_id = ? AND question_id = ?', run.id, q.id).map(rec.openResponse).map((r) => ({ index: JSON.parse(r.answer).index, score: r.score }))
  const netError = (msg = 'No connection.') => Object.assign(new Error(msg), { status: 0, retryable: true })

  // a phone: a retry queue whose "send" goes to the real server, and a network we can break on demand
  function phone(faults) {
    const timers = []
    const q_ = createAnswerQueue({
      key: 'e2e',
      now: () => Date.now(),
      random: () => 0.5,
      setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length),
      clearTimer: () => {},
      storage: null,
      send: async (answers, revs) => {
        const fault = faults.shift()
        if (fault === 'drop') throw netError() // never reached the server
        if (fault?.late) {
          // too slow for the phone, which gives up (a timeout)... but the request is still on its way
          fault.late.push(() => call('POST', `/runs/${run.id}/answers`, { cookie: people.cat, body: { answers, revs } }))
          throw netError('The connection is too slow.')
        }
        const r = await call('POST', `/runs/${run.id}/answers`, { cookie: people.cat, body: { answers, revs } })
        if (fault === 'lose-reply') throw netError() // the server saved it, but the reply never came back
        if (r.status >= 400) throw Object.assign(new Error(r.data.error), { status: r.status, retryable: r.status >= 500 })
        return r.data
      },
    })
    return {
      q: q_,
      timers,
      status: () => q_.getSnapshot().byQuestion[q.id],
      settle: async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) },
      async fire() { timers.shift().fn(); await this.settle() },
    }
  }
  const clearAnswers = () => dbmod.run('DELETE FROM responses WHERE run_id = ? AND question_id = ?', run.id, q.id)

  // 1. the request never reaches the server; the retry gets it there
  let p = phone(['drop', 'drop'])
  p.q.submit({ [q.id]: { index: 1 } })
  await p.settle()
  assert.equal(p.status().state, 'waiting')
  assert.deepEqual(stored(), [], 'nothing saved yet, and the student is told so')
  await p.fire()
  assert.equal(p.status().state, 'waiting', 'still failing')
  await p.fire()
  assert.equal(p.status().state, 'saved')
  assert.deepEqual(stored(), [{ index: 1, score: 2 }], 'saved exactly once')

  // 2. the server saved the answer but the reply was lost: the retry is recognised, nothing is duplicated
  clearAnswers()
  p = phone(['lose-reply'])
  p.q.submit({ [q.id]: { index: 0 } })
  await p.settle()
  assert.equal(p.status().state, 'waiting', 'as far as the phone knows, it failed')
  assert.deepEqual(stored(), [{ index: 0, score: 1 }], 'but the server did get it')
  await p.fire()
  assert.equal(p.status().state, 'saved', 'the retry is accepted as already done')
  assert.equal(p.status().stale, true)
  assert.deepEqual(stored(), [{ index: 0, score: 1 }])

  // 3. a request times out on the phone, the student changes her answer, and THEN the slow request lands
  clearAnswers()
  const late = []
  p = phone([{ late }])
  p.q.submit({ [q.id]: { index: 0 } }) // goes out, "times out"
  await p.settle()
  assert.equal(p.status().state, 'waiting')
  p.q.submit({ [q.id]: { index: 1 } }) // she changes her mind; this one gets through
  await p.settle()
  assert.equal(p.status().state, 'saved')
  assert.deepEqual(stored(), [{ index: 1, score: 2 }])
  await late[0]() // ...and now the old request finally arrives
  assert.deepEqual(stored(), [{ index: 1, score: 2 }], 'the late, older answer did not overwrite the newer one')

  // 4. offline until the question closes: the answer is refused, and she is told why
  clearAnswers()
  p = phone(['drop'])
  p.q.submit({ [q.id]: { index: 1 } })
  await p.settle()
  assert.equal(p.status().state, 'waiting')
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  await p.fire()
  assert.equal(p.status().state, 'rejected')
  assert.match(p.status().error, /closed/)
  assert.deepEqual(stored(), [], 'a late answer is not accepted')
  assert.equal(p.timers.length, 0, 'and it stops trying')

  await call('PATCH', `/instructor/runs/${run.id}`, { cookie: prof, body: { status: 'ended' } })
  await call('PATCH', '/me', { cookie: people.cat, body: { section_ids: [S.a.id] } })
})

await test('300 students answering a quiz at once', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Big lecture' } })).data.section
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Burst', mode: 'quiz' } })).data.session.id
  const qs = []
  for (let i = 0; i < 5; i++) {
    qs.push((await add(sid, { kind: 'mc', prompt: `Burst ${i}`, choices: ['A', 'B', 'C', 'D'], correct: { index: 2 } })).data.question)
  }
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, {})

  const cookies = []
  for (let i = 0; i < 300; i++) {
    const id = `user-${i}`
    const sealed = rec.sealUser(id, { email: `load${i}@pitt.edu` })
    dbmod.run('INSERT INTO users (id, email, created_at, sealed) VALUES (?, ?, ?, ?)', id, sealed.email, new Date().toISOString(), sealed.sealed)
    dbmod.run('INSERT INTO user_sections (user_id, section_id) VALUES (?, ?)', id, sec.id)
    cookies.push(`pc_session=${makeLogin(id)}`)
  }
  const t0 = performance.now()
  const results = await Promise.all(
    cookies.map((c, i) =>
      call('POST', `/runs/${run.id}/answers`, { cookie: c, body: { answers: Object.fromEntries(qs.map((q) => [q.id, { index: i % 4 }])) } })
    )
  )
  const ms = performance.now() - t0
  assert.equal(results.every((r) => r.status === 200 && Object.keys(r.data.results).length === 5), true)
  const st = (await call('GET', `/instructor/runs/${run.id}`, { cookie: prof })).data
  assert.equal(st.summary.students_answered, 300)
  assert.equal(st.summary.counts[qs[0].id], 300)
  await call('POST', `/instructor/runs/${run.id}/close`, { cookie: prof, body: {} })
  const p = (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data
  assert.equal(p.focus, null, 'quiz overview until a question is pinned')
  await call('PATCH', `/instructor/runs/${run.id}/questions/${qs[0].id}`, { cookie: prof, body: { show_results: true, focus: true } })
  const p2 = (await call('GET', `/instructor/runs/${run.id}/present`, { cookie: prof })).data
  assert.deepEqual(p2.focus.results.by_choice, { 0: 75, 1: 75, 2: 75, 3: 75 })
  console.log(`         300 students x 5 answers in ${ms.toFixed(0)} ms`)
  assert.ok(ms < 4000)
})

await test('300 students each answer a randomized financial statement, graded against their own numbers', async () => {
  resetRateLimits()
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Statement lecture' } })).data.section
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Statements', mode: 'live' } })).data.session.id
  await call('POST', `/instructor/sessions/${sid}/import`, { cookie: prof, body: { text: tpl('statement') } })
  const q = (await editor(sid)).questions[0]
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  await open(run.id, { question_ids: [q.id], seconds: 0 })

  const people_ = []
  for (let i = 0; i < 300; i++) {
    const id = `stmt-user-${i}`
    const sealed = rec.sealUser(id, { email: `stmt${i}@pitt.edu` })
    dbmod.run('INSERT INTO users (id, email, created_at, sealed) VALUES (?, ?, ?, ?)', id, sealed.email, new Date().toISOString(), sealed.sealed)
    dbmod.run('INSERT INTO user_sections (user_id, section_id) VALUES (?, ?)', id, sec.id)
    people_.push({ id, cookie: `pc_session=${makeLogin(id)}` })
  }
  const t0 = performance.now()
  const results = await Promise.all(
    people_.map((p) => call('POST', `/runs/${run.id}/answers`, { cookie: p.cookie, body: { answers: { [q.id]: perfect(q, keyOf(q, null, p.id)) } } }))
  )
  const ms = performance.now() - t0
  assert.equal(results.every((r) => r.data.results?.[q.id]?.credit === 1), true, 'every student fully correct against their own numbers')
  const wages = new Set(people_.map((p) => envOf(q, null, p.id).wages))
  assert.ok(wages.size > 10, `students had ${wages.size} different wage figures`)
  console.log(`         300 randomized statements graded in ${ms.toFixed(0)} ms`)
  assert.ok(ms < 4000)
})

await test('the daily backup is encrypted, and complete once decrypted with the key', async () => {
  process.env.BACKUP_DIR = path.join(work, 'backups')
  const target = dbmod.backupIfDue()
  assert.ok(target.endsWith('.db.enc'))
  assert.ok(fs.existsSync(target))
  const raw = fs.readFileSync(target)
  assert.ok(!raw.includes(Buffer.from('SQLite format 3')), 'the file does not even look like a database')
  assert.ok(!raw.includes(Buffer.from('@pitt.edu')), 'and holds no email addresses in the clear')
  const restored = path.join(work, 'restored.db')
  fs.writeFileSync(restored, cph.cipher().decryptBytes(raw))
  const copy = new DatabaseSync(restored, { readOnly: true })
  assert.ok(copy.prepare('SELECT COUNT(*) AS n FROM responses').get().n >= 1500)
  copy.close()
  fs.rmSync(restored)
  assert.equal(dbmod.backupIfDue(), target, 'second call the same day does nothing new')
  assert.ok(!fs.readdirSync(process.env.BACKUP_DIR).some((f) => !f.endsWith('.db.enc')), 'no plain working copy is left behind')
})

await test('deleting a session or a run cleans up after itself', async () => {
  const sid = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'Temp', mode: 'live' } })).data.session.id
  const q = (await add(sid, { kind: 'mc', prompt: 'p', choices: ['a', 'b'], correct: { index: 0 } })).data.question
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Temp section' } })).data.section
  const run = (await call('POST', `/instructor/sessions/${sid}/runs`, { cookie: prof, body: { section_id: sec.id } })).data.run
  assert.equal((await call('DELETE', `/instructor/sessions/${sid}`, { cookie: prof })).status, 409, 'a class is running')
  assert.equal((await call('DELETE', `/instructor/runs/${run.id}`, { cookie: prof })).status, 200)
  assert.equal((await call('DELETE', `/instructor/sessions/${sid}`, { cookie: prof })).status, 200)
  assert.equal(dbmod.get('SELECT COUNT(*) AS n FROM questions WHERE id = ?', q.id).n, 0)
  assert.equal(dbmod.all('PRAGMA foreign_key_check').length, 0)
})

await test('bad routes and bad JSON fail cleanly', async () => {
  assert.equal((await call('GET', '/nope')).status, 404)
  assert.equal((await call('GET', '/auth/verify')).status, 405)
  const res = await handle(
    new Request('http://localhost/api/auth/request', { method: 'POST', body: '{not json', headers: { origin: 'https://class.example.edu' } }),
    ['auth', 'request']
  )
  assert.equal(res.status, 400)
})

console.log(`\nAll ${passed} tests passed`)
dbmod.closeDb()
fs.rmSync(work, { recursive: true, force: true })
process.exit(0)
