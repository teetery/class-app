// Run with:  node tests/encryption.test.mjs      (needs Node 22.13 or newer)
//
// Starts the real server code as separate processes against real data folders and looks at the actual
// bytes on disk: student names, emails, answers and grades must not be readable in the database file,
// its journal, or any backup; the wrong key must be refused; an old unencrypted database must be
// upgraded without leaving readable copies behind; and the restore and key-rotation tools must work.

import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-enc-'))
fs.mkdirSync(path.join(work, 'lib/server'), { recursive: true })
for (const f of fs.readdirSync(path.join(root, 'lib/server'))) fs.copyFileSync(path.join(root, 'lib/server', f), path.join(work, 'lib/server', f))
for (const f of ['grading.js', 'format.js', 'prefs.js', 'questionText.js', 'sim.js', 'accounts.js', 'simTemplates.js', 'structured.js', 'vibe.js', 'courseText.js']) fs.copyFileSync(path.join(root, 'lib', f), path.join(work, 'lib', f))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
const KEY_A = crypto.randomBytes(32).toString('base64')
const KEY_B = crypto.randomBytes(32).toString('base64')
const KEY_C = crypto.randomBytes(32).toString('base64')

// what the child processes run: sign in, set a name, answer a question
fs.writeFileSync(path.join(work, 'helpers.mjs'), `
import fs from 'node:fs'
import path from 'node:path'
import { handle } from './lib/server/api.js'
import { setMailer } from './lib/server/mail.js'
const sent = []
setMailer(async (m) => sent.push(m))
export async function call(method, p, { body, cookie, ip = '10.0.0.1' } = {}) {
  const headers = { 'cf-connecting-ip': ip }
  if (cookie) headers.cookie = cookie
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (method !== 'GET') headers.origin = process.env.APP_ORIGIN
  const res = await handle(new Request('http://localhost/api' + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }), p.split('?')[0].split('/').filter(Boolean))
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data, res }
}
export async function signIn(email, ip) {
  const r = await call('POST', '/auth/request', { body: { email }, ip })
  if (r.status !== 200) throw new Error('request failed ' + r.status + JSON.stringify(r.data))
  const code = [...sent].reverse().find((m) => m.to === email).text.match(/\\b(\\d{6})\\b/)[1]
  const v = await call('POST', '/auth/verify', { body: { email, code }, ip })
  return v.res.headers.get('set-cookie').split(';')[0]
}
const state = path.join(process.env.DATA_DIR, 'seed.json')
export async function seed() {
  const prof = await signIn('prof@pitt.edu', '10.0.0.1')
  const sec = (await call('POST', '/instructor/sections', { cookie: prof, body: { name: 'Quokka section' } })).data.section
  const sess = (await call('POST', '/instructor/sessions', { cookie: prof, body: { title: 'S', mode: 'live' } })).data.session
  await call('POST', '/instructor/sessions/' + sess.id + '/import', { cookie: prof, body: { text: '1. Name the account for money in the bank.\\nanswer: Cash\\npoints: 1 + 2\\n' } })
  const q = (await call('GET', '/instructor/sessions/' + sess.id, { cookie: prof })).data.questions[0]
  const run = (await call('POST', '/instructor/sessions/' + sess.id + '/runs', { cookie: prof, body: { section_id: sec.id } })).data.run
  await call('POST', '/instructor/runs/' + run.id + '/open', { cookie: prof, body: { question_ids: [q.id] } })
  const zed = await signIn('zed.quokka@pitt.edu', '10.0.0.2')
  await call('PATCH', '/me', { cookie: zed, body: { full_name: 'Zed Quokka', section_ids: [sec.id] } })
  const r = await call('POST', '/runs/' + run.id + '/answers', { cookie: zed, body: { answers: { [q.id]: { text: 'ZEBRA-ANSWER-7731' } } } })
  fs.writeFileSync(state, JSON.stringify({ run: run.id, q: q.id }))
  return r.data.results[q.id]
}
export async function readBack() {
  const { run, q } = JSON.parse(fs.readFileSync(state, 'utf8'))
  const zed = await signIn('zed.quokka@pitt.edu', '10.0.0.3')
  const me = (await call('GET', '/me', { cookie: zed })).data.user
  const st = (await call('GET', '/runs/' + run + '/state', { cookie: zed })).data
  return { email: me.email, name: me.full_name, answer: st.responses[q].answer, score: st.responses[q].score }
}
`)

function node(script, dir, env = {}) {
  const clean = { ...process.env }
  delete clean.DB_ENCRYPTION_KEY
  delete clean.NODE_ENV
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script], {
    cwd: work,
    encoding: 'utf8',
    env: { ...clean, DATA_DIR: dir, APP_SECRET: 'x'.repeat(40), INSTRUCTOR_EMAILS: 'prof@pitt.edu', COOKIE_SECURE: '0', APP_ORIGIN: 'https://class.example.edu', DISABLE_BACKUPS: '1', NODE_ENV: 'test', ...env },
  })
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}
const json = (r) => {
  assert.equal(r.code, 0, r.err || r.out)
  return JSON.parse(r.out.split('\n').pop())
}
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath || e.path, e.name))
// every file in a folder that contains any of these strings
const leaks = (dir, secrets) => filesIn(dir).filter((f) => {
  const bytes = fs.readFileSync(f).toString('latin1')
  return secrets.some((s) => bytes.includes(s))
}).map((f) => path.relative(dir, f))
const SECRETS = ['zed.quokka', 'Zed Quokka', 'ZEBRA-ANSWER-7731', '@pitt.edu', 'prof@']

let n = 0
const t = (name, fn) => (fn(), n++, console.log('  ok  ', name))

// ===========================================================================
console.log('A fresh server')
// ===========================================================================
const FRESH = path.join(work, 'fresh')
const asKeyA = (script, extra) => node(script, FRESH, { DB_ENCRYPTION_KEY: KEY_A, ...extra })

t('students can sign in, set a name, and answer, and the app reads it all back', () => {
  const seeded = json(asKeyA(`import { seed } from './helpers.mjs'; console.log(JSON.stringify(await seed()))`))
  assert.equal(seeded.score, 1, 'a wrong answer still earns the 1 participation point')
  const back = json(asKeyA(`import { readBack } from './helpers.mjs'; console.log(JSON.stringify(await readBack()))`))
  assert.deepEqual(back, { email: 'zed.quokka@pitt.edu', name: 'Zed Quokka', answer: { text: 'ZEBRA-ANSWER-7731' }, score: 1 })
})

t('no name, email, answer, or email domain appears anywhere in the data folder (database, journal, anything)', () => {
  assert.deepEqual(leaks(FRESH, SECRETS).filter((f) => f !== 'dev-encryption.key'), [])
  assert.ok(filesIn(FRESH).some((f) => f.endsWith('class.db')), 'the database file was inspected')
})

t('in the table itself, identity and grades are sealed and the readable columns are empty', () => {
  const db = new DatabaseSync(path.join(FRESH, 'class.db'), { readOnly: true })
  const users = db.prepare('SELECT email, full_name, sealed FROM users').all()
  assert.ok(users.length >= 2)
  for (const u of users) {
    assert.match(u.email, /^h:[0-9a-f]{64}$/, 'the email column holds a fingerprint')
    assert.equal(u.full_name, null)
    assert.match(u.sealed, /^s1:/)
  }
  const resp = db.prepare('SELECT answer, is_correct, credit, score, sealed FROM responses').all()
  assert.equal(resp.length, 1)
  assert.deepEqual({ answer: resp[0].answer, is_correct: resp[0].is_correct, credit: resp[0].credit, score: resp[0].score }, { answer: '', is_correct: null, credit: null, score: 0 })
  assert.match(resp[0].sealed, /^s1:/)
  db.close()
})

t('the wrong key is refused with a clear message, and the right key still works afterwards', () => {
  const bad = node(`import * as db from './lib/server/db.js'; db.get('SELECT 1')`, FRESH, { DB_ENCRYPTION_KEY: KEY_B })
  assert.notEqual(bad.code, 0)
  assert.match(bad.err, /does not match this database/)
  const back = json(asKeyA(`import { readBack } from './helpers.mjs'; console.log(JSON.stringify(await readBack()))`))
  assert.equal(back.name, 'Zed Quokka', 'nothing was damaged by the failed attempt')
})

t('a server with no key will not open the database, and says how to make one', () => {
  const none = node(`import * as db from './lib/server/db.js'; db.get('SELECT 1')`, FRESH, { NODE_ENV: 'production' })
  assert.notEqual(none.code, 0)
  assert.match(none.err, /DB_ENCRYPTION_KEY is not set/)
  assert.match(none.err, /openssl rand -hex 32/)
  const junk = node(`import * as db from './lib/server/db.js'; db.get('SELECT 1')`, FRESH, { DB_ENCRYPTION_KEY: 'hunter2' })
  assert.match(junk.err, /32 random bytes/)
})

t('the health check fails loudly with the wrong key (so Portainer shows the container as unhealthy)', () => {
  const r = node(`import { handle } from './lib/server/api.js'; const res = await handle(new Request('http://localhost/api/health'), ['health']); console.log(res.status)`, FRESH, { DB_ENCRYPTION_KEY: KEY_B })
  assert.notEqual(r.out, '200')
})

// ===========================================================================
console.log('Upgrading a database from before encryption existed')
// ===========================================================================
const OLD = path.join(work, 'old')
{
  fs.mkdirSync(path.join(OLD, 'backups'), { recursive: true })
  const { MIGRATIONS } = await import(path.join(work, 'lib/server/db.js'))
  const db = new DatabaseSync(path.join(OLD, 'class.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF; PRAGMA legacy_alter_table = ON;')
  for (let v = 0; v < 5; v++) {
    db.exec(MIGRATIONS[v])
    db.exec(`PRAGMA user_version = ${v + 1}`)
  }
  db.exec(`
    INSERT INTO users (id, email, full_name, created_at) VALUES ('u1', 'olive.old@pitt.edu', 'Olive Oldname', '2026-09-01T00:00:00Z'), ('p1', 'prof@pitt.edu', 'Prof Plain', '2026-09-01T00:00:00Z');
    INSERT INTO sections (id, name, position, created_at) VALUES ('sec1', 'Old section', 0, '2026-09-01T00:00:00Z');
    INSERT INTO user_sections (user_id, section_id) VALUES ('u1', 'sec1');
    INSERT INTO sessions (id, title, mode, created_at) VALUES ('s1', 'Old session', 'live', '2026-09-02T00:00:00Z');
    INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct, points_participation, points_correct) VALUES ('q1', 's1', 0, 'text', 'Old question', NULL, '{"texts":["cash"]}', 1, 2);
    INSERT INTO runs (id, session_id, section_id, status, started_at) VALUES ('r1', 's1', 'sec1', 'ended', '2026-09-02T10:00:00Z');
    INSERT INTO responses (id, run_id, session_id, question_id, student_id, answer, is_correct, credit, score, submitted_at, rev)
      VALUES ('x1', 'r1', 's1', 'q1', 'u1', '{"text":"OLD-PLAIN-ANSWER-4242"}', 0, 0, 1, '2026-09-02T10:01:00Z', 5);
    INSERT INTO attendance (run_id, student_id, checked_in_at) VALUES ('r1', 'u1', '2026-09-02T10:00:30Z');
  `)
  db.exec(`VACUUM INTO '${path.join(OLD, 'backups', 'class-2026-09-02.db')}'`) // a backup an older version left lying around
  db.close()
}
const OLD_SECRETS = ['olive.old', 'Olive Oldname', 'OLD-PLAIN-ANSWER-4242', 'Prof Plain', '@pitt.edu']

t('before the upgrade the old files really do contain everything in the clear (so the test below means something)', () => {
  assert.ok(leaks(OLD, OLD_SECRETS).length >= 2, leaks(OLD, OLD_SECRETS).join(', '))
})

t('opening it with a key encrypts everything in place and the app still reads it', () => {
  const r = node(`
    import * as db from './lib/server/db.js'
    import * as rec from './lib/server/records.js'
    const u = rec.openUser(db.get("SELECT * FROM users WHERE id = 'u1'"))
    const x = rec.openResponse(db.get("SELECT * FROM responses WHERE id = 'x1'"))
    console.log(JSON.stringify({ email: u.email, name: u.full_name, answer: x.answer, score: x.score, version: db.get('PRAGMA user_version').user_version, found: db.get('SELECT id FROM users WHERE email = ?', rec.emailKey('olive.old@pitt.edu'))?.id }))
  `, OLD, { DB_ENCRYPTION_KEY: KEY_A })
  assert.deepEqual(json(r), { email: 'olive.old@pitt.edu', name: 'Olive Oldname', answer: '{"text":"OLD-PLAIN-ANSWER-4242"}', score: 1, version: 14, found: 'u1' })
})

t('and the old plain text is gone from every file: database, journal, backups, temporary copies', () => {
  const found = leaks(OLD, OLD_SECRETS).filter((f) => f !== 'dev-encryption.key')
  assert.deepEqual(found, [])
})

t('the backup an older version left lying around was encrypted and its readable original wiped', () => {
  const names = fs.readdirSync(path.join(OLD, 'backups'))
  assert.ok(!names.includes('class-2026-09-02.db'))
  assert.ok(names.includes('class-2026-09-02.db.enc'))
  assert.ok(names.some((f) => f.startsWith('before-v6-') && f.endsWith('.db.enc')), 'and a safety copy was made just before the upgrade: ' + names.join(','))
  assert.ok(!names.some((f) => !f.endsWith('.db.enc')))
})

// ===========================================================================
console.log('The tools')
// ===========================================================================
const tool = (args, key) => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(root, 'tools/db-tool.mjs'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATA_DIR: FRESH, DB_ENCRYPTION_KEY: key },
  })
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }
}

t('"check" says whether a key is the right one', () => {
  assert.equal(tool(['check'], KEY_A).code, 0)
  assert.match(tool(['check'], KEY_A).out, /The key is correct/)
  const bad = tool(['check'], KEY_B)
  assert.notEqual(bad.code, 0)
  assert.match(bad.err, /does NOT open the database/)
})

t('a backup can be restored with the key (and only with it), and never overwrites an existing file', () => {
  const backup = json(asKeyA(`import * as db from './lib/server/db.js'; process.env.BACKUP_DIR = process.env.DATA_DIR + '/backups'; console.log(JSON.stringify(db.backupIfDue()))`))
  assert.ok(backup.endsWith('.db.enc'))
  const out = path.join(work, 'restored.db')
  const ok = tool(['decrypt-backup', backup, out], KEY_A)
  assert.equal(ok.code, 0, ok.err)
  assert.equal(fs.readFileSync(out).subarray(0, 15).toString(), 'SQLite format 3')
  const restored = new DatabaseSync(out, { readOnly: true })
  assert.equal(restored.prepare('SELECT COUNT(*) AS n FROM responses').get().n, 1)
  restored.close()
  assert.notEqual(tool(['decrypt-backup', backup, out], KEY_A).code, 0, 'refuses to overwrite')
  assert.notEqual(tool(['decrypt-backup', backup, path.join(work, 'nope.db')], KEY_B).code, 0, 'the wrong key cannot open it')
  assert.ok(!fs.existsSync(path.join(work, 'nope.db')))
  fs.rmSync(out)
})

t('rotating the key moves everything to the new key, including backups, and the old key stops working', () => {
  const r = tool(['rotate-key', KEY_C], KEY_A)
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /now use the new key/)
  assert.notEqual(tool(['check'], KEY_A).code, 0, 'the old key no longer opens the database')
  assert.equal(tool(['check'], KEY_C).code, 0)
  // the app, started with the new key, finds the same student and the same answer
  const back = json(node(`import { readBack } from './helpers.mjs'; console.log(JSON.stringify(await readBack()))`, FRESH, { DB_ENCRYPTION_KEY: KEY_C }))
  assert.deepEqual(back, { email: 'zed.quokka@pitt.edu', name: 'Zed Quokka', answer: { text: 'ZEBRA-ANSWER-7731' }, score: 1 })
  // every backup now needs the new key
  for (const f of fs.readdirSync(path.join(FRESH, 'backups')).filter((f) => f.endsWith('.db.enc'))) {
    assert.equal(tool(['decrypt-backup', path.join(FRESH, 'backups', f), path.join(work, 'x-' + f + '.db')], KEY_C).code, 0, f)
    assert.notEqual(tool(['decrypt-backup', path.join(FRESH, 'backups', f), path.join(work, 'y-' + f + '.db')], KEY_A).code, 0, f)
  }
  assert.deepEqual(leaks(FRESH, SECRETS).filter((f) => f !== 'dev-encryption.key'), [], 'and still nothing readable on disk')
})

console.log(`\nAll ${n} encryption checks passed`)
fs.rmSync(work, { recursive: true, force: true })
