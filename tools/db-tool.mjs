#!/usr/bin/env node
// Looking after the encrypted database. Needs Node 22.13 or newer.
//
//   DB_ENCRYPTION_KEY=...  node tools/db-tool.mjs check
//   DB_ENCRYPTION_KEY=...  node tools/db-tool.mjs decrypt-backup  backups/class-2026-12-11.db.enc  restored.db
//   DB_ENCRYPTION_KEY=OLD  node tools/db-tool.mjs rotate-key  NEW
//
// DATA_DIR says where class.db lives (default ./data). Stop the app before rotate-key.

import fs from 'node:fs'
import path from 'node:path'
import { createCipher, parseKey, responseAad, userAad } from '../lib/server/cipher.js'

const [command, ...args] = process.argv.slice(2)
const dataDir = process.env.DATA_DIR || path.join(process.cwd(), 'data')
const dbFile = path.join(dataDir, 'class.db')
const CHECK_AAD = 'settings:crypto_check'

function die(message) {
  console.error(message)
  process.exit(1)
}
const needKey = (raw, name) => {
  try {
    return createCipher(parseKey(raw))
  } catch (e) {
    return die(`${name}: ${e.message}`)
  }
}
const openDb = () => {
  if (!fs.existsSync(dbFile)) die(`There is no database at ${dbFile}. Set DATA_DIR to the folder that holds class.db.`)
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(dbFile)
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')
  return db
}
const keyMatches = (db, c) => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'crypto_check'").get()
  try {
    c.unseal(row.value, CHECK_AAD)
    return true
  } catch {
    return false
  }
}

if (command === 'check') {
  const c = needKey(process.env.DB_ENCRYPTION_KEY, 'DB_ENCRYPTION_KEY')
  const db = openDb()
  if (!keyMatches(db, c)) die('This key does NOT open the database.')
  const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n
  console.log(`The key is correct. The database holds ${n('users')} people and ${n('responses')} saved answers.`)
} else if (command === 'decrypt-backup') {
  const [from, to] = args
  if (!from || !to) die('Usage: decrypt-backup <backup.db.enc> <output.db>')
  const c = needKey(process.env.DB_ENCRYPTION_KEY, 'DB_ENCRYPTION_KEY')
  if (fs.existsSync(to)) die(`${to} already exists. Choose a new file name so nothing is overwritten.`)
  fs.writeFileSync(to, c.decryptBytes(fs.readFileSync(from)), { mode: 0o600 })
  console.log(`Decrypted to ${to}. It is a normal SQLite file (student names, emails and grades inside are still sealed). Delete it when you are done.`)
} else if (command === 'rotate-key') {
  const oldC = needKey(process.env.DB_ENCRYPTION_KEY, 'DB_ENCRYPTION_KEY (the current key)')
  const newC = needKey(args[0], 'the new key')
  const db = openDb()
  if (!keyMatches(db, oldC)) die('DB_ENCRYPTION_KEY does not open this database, so nothing was changed.')

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backups = path.join(dataDir, 'backups')
  fs.mkdirSync(backups, { recursive: true })
  const tmp = path.join(backups, `before-rekey-${stamp}.plain.tmp`)
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
  fs.writeFileSync(path.join(backups, `before-rekey-${stamp}.db.enc`), oldC.encryptBytes(fs.readFileSync(tmp)))
  fs.writeFileSync(tmp, Buffer.alloc(fs.statSync(tmp).size))
  fs.rmSync(tmp)

  db.exec('BEGIN IMMEDIATE')
  try {
    const setUser = db.prepare('UPDATE users SET email = ?, sealed = ? WHERE id = ?')
    for (const u of db.prepare('SELECT id, sealed FROM users').all()) {
      const data = oldC.unseal(u.sealed, userAad(u.id))
      setUser.run(newC.blindIndex(data.email), newC.seal(data, userAad(u.id)), u.id)
    }
    const setResponse = db.prepare('UPDATE responses SET sealed = ? WHERE id = ?')
    for (const r of db.prepare('SELECT id, run_id, question_id, student_id, sealed FROM responses').all()) {
      const aad = responseAad(r.run_id, r.question_id, r.student_id)
      setResponse.run(newC.seal(oldC.unseal(r.sealed, aad), aad), r.id)
    }
    db.exec('DELETE FROM login_codes') // filed under the old fingerprints; they only last ten minutes
    db.prepare("UPDATE settings SET value = ? WHERE key = 'crypto_check'").run(newC.seal({ ok: true }, CHECK_AAD))
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    die(`Nothing was changed. ${e.message}`)
  }
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.exec('VACUUM')
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()

  let moved = 0
  for (const f of fs.readdirSync(backups)) {
    if (!f.endsWith('.db.enc')) continue
    const file = path.join(backups, f)
    fs.writeFileSync(file + '.partial', newC.encryptBytes(oldC.decryptBytes(fs.readFileSync(file))))
    fs.renameSync(file + '.partial', file)
    moved++
  }
  console.log(`Done. Every name, email and grade, and ${moved} backup file(s), now use the new key.`)
  console.log('Set DB_ENCRYPTION_KEY to the NEW key in your stack, then start the app. The old key no longer opens anything.')
} else {
  die('Commands: check | decrypt-backup <in> <out> | rotate-key <new key>')
}
