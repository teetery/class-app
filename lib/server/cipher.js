// Encryption for student information at rest.
//
// What it protects: a copy of the database file or of a backup (a stolen disk, a leaked backup, someone
// else with read access to the data folder) is useless without the key, which lives in the server's
// settings and never in the database. What it does NOT protect against: someone who has taken over the
// running server, because the running app has to be able to read grades to show them.
//
// Everything uses AES-256-GCM, which both hides and tamper-proofs the data. Every value is tied to the
// record it belongs to, so a sealed grade can't be copied onto a different student without being noticed.
// Three separate keys are derived from the one secret, so one use can't weaken another.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const MAGIC = Buffer.from('PCDBENC1') // starts every encrypted backup file
const SEALED = 's1:'

export class KeyError extends Error {}

/** The secret must be 32 random bytes, written as 64 hex characters or as base64. */
export function parseKey(raw) {
  const s = String(raw ?? '').trim()
  let buf = null
  if (/^[0-9a-fA-F]{64}$/.test(s)) buf = Buffer.from(s, 'hex')
  else if (/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) buf = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  if (!buf || buf.length !== 32) {
    throw new KeyError(
      'DB_ENCRYPTION_KEY must be 32 random bytes, written as 64 hex characters or as base64 (44 characters). Make one with:  openssl rand -base64 32'
    )
  }
  return buf
}

export function createCipher(keyBytes) {
  const sub = (label) => Buffer.from(crypto.hkdfSync('sha256', keyBytes, Buffer.from('pitt-class-db-v1'), Buffer.from(label), 32))
  const dataKey = sub('data')
  const indexKey = sub('index')
  const fileKey = sub('files')

  return {
    /** Encrypt any JSON value. `aad` says which record it belongs to; it must be the same to open it again. */
    seal(value, aad) {
      const iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv('aes-256-gcm', dataKey, iv)
      c.setAAD(Buffer.from(String(aad)))
      const ct = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()])
      return SEALED + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url')
    },

    unseal(text, aad) {
      if (typeof text !== 'string' || !text.startsWith(SEALED)) throw new Error('This value is not encrypted data.')
      const buf = Buffer.from(text.slice(SEALED.length), 'base64url')
      if (buf.length < 29) throw new Error('Encrypted value is too short.')
      const d = crypto.createDecipheriv('aes-256-gcm', dataKey, buf.subarray(0, 12))
      d.setAAD(Buffer.from(String(aad)))
      d.setAuthTag(buf.subarray(12, 28))
      try {
        return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'))
      } catch {
        throw new Error('Could not decrypt a stored value (wrong key, or the data was changed).')
      }
    },

    /** A fixed fingerprint of a value (an email address) so it can be looked up without being stored readable. */
    blindIndex(value) {
      return 'h:' + crypto.createHmac('sha256', indexKey).update(String(value)).digest('hex')
    },

    /** Encrypt a whole file (a backup). */
    encryptBytes(buf) {
      const iv = crypto.randomBytes(12)
      const c = crypto.createCipheriv('aes-256-gcm', fileKey, iv)
      c.setAAD(MAGIC)
      const ct = Buffer.concat([c.update(buf), c.final()])
      return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct])
    },

    decryptBytes(buf) {
      if (buf.length < MAGIC.length + 28 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('This is not an encrypted backup made by this app.')
      }
      const o = MAGIC.length
      const d = crypto.createDecipheriv('aes-256-gcm', fileKey, buf.subarray(o, o + 12))
      d.setAAD(MAGIC)
      d.setAuthTag(buf.subarray(o + 12, o + 28))
      try {
        return Buffer.concat([d.update(buf.subarray(o + 28)), d.final()])
      } catch {
        throw new KeyError('Could not decrypt this backup: wrong DB_ENCRYPTION_KEY, or the file was damaged.')
      }
    },
  }
}

// ---------------------------------------------------------------------------
// The key the running app uses: from the environment, and only there.
// ---------------------------------------------------------------------------

let current = null
let currentRaw = null

export function cipher() {
  let raw = process.env.DB_ENCRYPTION_KEY
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new KeyError('DB_ENCRYPTION_KEY is not set. The database holds student grades and will not open without its encryption key. Make one with:  openssl rand -base64 32')
    }
    raw = developmentKey() // trying it on a laptop only; a real server must set its own
  }
  if (current && currentRaw === raw) return current
  current = createCipher(parseKey(raw))
  currentRaw = raw
  return current
}

function developmentKey() {
  const dir = process.env.DATA_DIR || path.join(process.cwd(), 'data')
  const file = path.join(dir, 'dev-encryption.key')
  fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600 })
    console.warn('No DB_ENCRYPTION_KEY set: made a throwaway key at ' + file + '. Set DB_ENCRYPTION_KEY on a real server.')
  }
  return fs.readFileSync(file, 'utf8').trim()
}

// ---------------------------------------------------------------------------
// Which record each sealed value belongs to (so one can't be moved onto another)
// ---------------------------------------------------------------------------

export const userAad = (id) => `users:${id}`
export const responseAad = (runId, questionId, studentId) => `responses:${runId}:${questionId}:${studentId}`
