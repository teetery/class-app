// Run with:  node tests/cipher.test.mjs
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-cipher-'))
fs.mkdirSync(path.join(work, 'lib/server'), { recursive: true })
fs.copyFileSync(path.join(root, 'lib/server/cipher.js'), path.join(work, 'lib/server/cipher.js'))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')
const { createCipher, parseKey, cipher, KeyError, userAad, responseAad } = await import(pathToFileURL(path.join(work, 'lib/server/cipher.js')).href)

const KEY_A = crypto.randomBytes(32)
const KEY_B = crypto.randomBytes(32)
const A = createCipher(KEY_A)
const B = createCipher(KEY_B)

let n = 0
const t = (name, fn) => (fn(), n++, console.log('  ok  ', name))

console.log('Encrypting values')

t('a sealed value opens again, and the stored text reveals nothing', () => {
  const grade = { answer: { index: 2 }, score: 2.5, credit: 0.83, is_correct: false, name: 'Ada Lovelace' }
  const text = A.seal(grade, 'responses:r:q:s')
  assert.deepEqual(A.unseal(text, 'responses:r:q:s'), grade)
  for (const secret of ['Ada', 'Lovelace', '2.5', 'score', 'answer', 'index']) assert.ok(!text.includes(secret), `"${secret}" must not be readable`)
  assert.ok(!Buffer.from(text.slice(3), 'base64url').toString('latin1').includes('Ada'))
})

t('sealing the same thing twice gives different text (an observer cannot tell two equal grades apart)', () => {
  assert.notEqual(A.seal({ score: 2 }, 'x'), A.seal({ score: 2 }, 'x'))
})

t('the wrong key cannot open it', () => {
  assert.throws(() => B.unseal(A.seal({ score: 2 }, 'x'), 'x'), /Could not decrypt/)
})

t('a value cannot be moved onto another record: it only opens for the record it was made for', () => {
  const mine = A.seal({ score: 0 }, responseAad('run1', 'q1', 'studentA'))
  assert.throws(() => A.unseal(mine, responseAad('run1', 'q1', 'studentB')), /Could not decrypt/)
  assert.throws(() => A.unseal(mine, responseAad('run1', 'q2', 'studentA')), /Could not decrypt/)
  assert.throws(() => A.unseal(mine, userAad('studentA')), /Could not decrypt/)
  assert.deepEqual(A.unseal(mine, responseAad('run1', 'q1', 'studentA')), { score: 0 })
})

t('changing even one character of the stored text is noticed', () => {
  const text = A.seal({ score: 1 }, 'x')
  for (const i of [5, 12, 20, text.length - 2]) {
    const bent = text.slice(0, i) + (text[i] === 'A' ? 'B' : 'A') + text.slice(i + 1)
    assert.throws(() => A.unseal(bent, 'x'), /Could not decrypt|too short|not encrypted/, `position ${i}`)
  }
  assert.throws(() => A.unseal('plain text', 'x'), /not encrypted/)
  assert.throws(() => A.unseal('s1:abc', 'x'), /too short/)
  assert.throws(() => A.unseal(null, 'x'), /not encrypted/)
})

console.log('Looking people up without storing who they are')

t('an email gets a fixed fingerprint (so sign-in can find it) that does not reveal it', () => {
  const h = A.blindIndex('ada@pitt.edu')
  assert.equal(h, A.blindIndex('ada@pitt.edu'))
  assert.notEqual(h, A.blindIndex('grace@pitt.edu'))
  assert.notEqual(h, B.blindIndex('ada@pitt.edu'), 'a different key gives different fingerprints, so a stolen list cannot be matched against a guess')
  assert.match(h, /^h:[0-9a-f]{64}$/)
  assert.ok(!h.includes('ada'))
})

console.log('Encrypting backups')

t('a backup file is unreadable without the key, and round-trips with it', () => {
  const file = Buffer.concat([Buffer.from('SQLite format 3\0'), crypto.randomBytes(5000), Buffer.from('ada@pitt.edu')])
  const enc = A.encryptBytes(file)
  assert.ok(!enc.includes(Buffer.from('SQLite format 3')), 'the file type is hidden too')
  assert.ok(!enc.includes(Buffer.from('ada@pitt.edu')))
  assert.ok(A.decryptBytes(enc).equals(file))
  assert.throws(() => B.decryptBytes(enc), KeyError)
  const bent = Buffer.from(enc); bent[bent.length - 3] ^= 1
  assert.throws(() => A.decryptBytes(bent), /Could not decrypt/)
  assert.throws(() => A.decryptBytes(Buffer.from('not a backup at all, just some text here')), /not an encrypted backup/)
})

t('a value sealed with one key is not a valid backup, and the other way round', () => {
  assert.throws(() => A.decryptBytes(Buffer.from(A.seal({ a: 1 }, 'x'))), /not an encrypted backup/)
})

console.log('The key itself')

t('a good key is accepted in hex or base64; anything else is refused with instructions', () => {
  assert.equal(parseKey(KEY_A.toString('hex')).length, 32)
  assert.equal(parseKey(KEY_A.toString('base64')).length, 32)
  assert.equal(parseKey('  ' + KEY_A.toString('base64url') + '\n').length, 32)
  for (const bad of ['', 'short', 'x'.repeat(64), 'a'.repeat(63), KEY_A.toString('hex') + '00', 'password123', undefined]) {
    assert.throws(() => parseKey(bad), /openssl rand -base64 32/, JSON.stringify(bad))
  }
})

t('a server will not start without a key, and a laptop gets a throwaway one', () => {
  const saved = { k: process.env.DB_ENCRYPTION_KEY, e: process.env.NODE_ENV, d: process.env.DATA_DIR }
  try {
    delete process.env.DB_ENCRYPTION_KEY
    process.env.NODE_ENV = 'production'
    assert.throws(() => cipher(), /DB_ENCRYPTION_KEY is not set/)
    process.env.NODE_ENV = 'development'
    process.env.DATA_DIR = path.join(work, 'devdata')
    const first = cipher().seal({ ok: 1 }, 'x')
    assert.ok(fs.existsSync(path.join(work, 'devdata/dev-encryption.key')))
    assert.deepEqual(cipher().unseal(first, 'x'), { ok: 1 })
    process.env.NODE_ENV = 'production'
    process.env.DB_ENCRYPTION_KEY = 'nonsense'
    assert.throws(() => cipher(), /openssl rand/)
    process.env.DB_ENCRYPTION_KEY = KEY_A.toString('base64')
    assert.deepEqual(cipher().unseal(A.seal({ hi: 1 }, 'y'), 'y'), { hi: 1 }, 'the environment key is the one in use')
  } finally {
    for (const [k, v] of [['DB_ENCRYPTION_KEY', saved.k], ['NODE_ENV', saved.e], ['DATA_DIR', saved.d]]) v === undefined ? delete process.env[k] : (process.env[k] = v)
  }
})

console.log(`\nAll ${n} encryption tests passed`)
fs.rmSync(work, { recursive: true, force: true })
