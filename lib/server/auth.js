// Sign-in by emailed 6-digit code, and the sessions that follow.
//
// This is the only file that knows how people prove who they are. When Pitt
// Passport (SAML) is approved, replace requestLoginCode / verifyLoginCode with
// a SAML handler that ends by calling createSession(); everything else keeps
// working because it only sees the session cookie.
//
// Safeguards: codes are stored only as keyed hashes, expire in 10 minutes,
// lock after 5 wrong tries, and requests are throttled per email and per
// network address. Session cookies are random 256-bit values stored hashed.

import crypto from 'node:crypto'
import { get, run } from './db.js'
import { clock } from './clock.js'
import { cipher, userAad } from './cipher.js'
import { emailKey, openUser, sealUser } from './records.js'
import { HttpError } from './errors.js'
import { hit } from './ratelimit.js'
import { sendLoginCodeEmail } from './mail.js'
import { DEFAULT_PREFS, isAccent, isStyle, isTheme } from '../prefs.js'

export const COOKIE_NAME = 'pc_session'
const SESSION_DAYS = 150 // a phone stays signed in for five months (the clock restarts each time it's used)
const CODE_MINUTES = 10

// ---------- configuration ----------

function secret() {
  const s = process.env.APP_SECRET
  if (s && s.length >= 32) return s
  if (process.env.NODE_ENV === 'production') {
    throw new Error('APP_SECRET must be set to a random string of at least 32 characters.')
  }
  return 'development-only-secret-do-not-use-in-production'
}

export function emailDomain() {
  return (process.env.EMAIL_DOMAIN || 'pitt.edu').toLowerCase()
}

function instructorEmails() {
  return (process.env.INSTRUCTOR_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export const normalizeEmail = (raw) => String(raw ?? '').trim().toLowerCase()
export const roleFor = (email) => (instructorEmails().includes(email) ? 'instructor' : 'student')

// Students must use the school domain. Listed instructors may use any address.
function isAllowedEmail(email) {
  return email.endsWith('@' + emailDomain()) || instructorEmails().includes(email)
}

export function toUser(raw) {
  const row = openUser(raw)
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: roleFor(row.email),
    accent: isAccent(row.accent) ? row.accent : DEFAULT_PREFS.accent,
    theme: isTheme(row.theme) ? row.theme : DEFAULT_PREFS.theme,
    style: isStyle(row.style) ? row.style : DEFAULT_PREFS.style,
  }
}

// ---------- helpers ----------

const hmac = (value) => crypto.createHmac('sha256', secret()).update(value).digest('hex')
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex')
const hashCode = (email, code) => hmac(`${email}:${code}`)

function safeEqual(a, b) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

// ---------- sign-in codes ----------

const MAX_LIVE_CODES = 3

// The codes that still work for an email: the newest, then up to two earlier ones that haven't run out.
function liveCodes(row, now) {
  let older = []
  try {
    older = JSON.parse(row.older || '[]')
  } catch {
    /* a damaged list is the same as none */
  }
  return [{ h: row.code_hash, exp: row.expires_at }, ...older].filter((c) => c && typeof c.h === 'string' && c.exp >= now)
}

export async function requestLoginCode(emailRaw, ip) {
  const email = normalizeEmail(emailRaw)
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Enter a valid email address.')
  }
  if (!isAllowedEmail(email)) {
    throw new HttpError(400, `Use your @${emailDomain()} email address.`)
  }

  // Limits are per email, plus a generous per-network cap: a whole classroom
  // can share one campus address, so this must not be tight.
  if (!hit(`req-ip:${ip}`, 1500, 3600_000)) {
    throw new HttpError(429, 'Too many requests from this network. Try again in a few minutes.')
  }
  if (!hit(`req-gap:${email}`, 1, 30_000)) {
    throw new HttpError(429, 'Wait 30 seconds before asking for another code.')
  }
  if (!hit(`req-hour:${email}`, 8, 3600_000)) {
    throw new HttpError(429, 'Too many codes requested for this email. Try again in an hour.')
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  const t = clock.now()
  // A code that was already sent stays good. If the first email is slow and the student asks again, the first one
  // still works when it finally turns up (up to three at a time, each for its own ten minutes).
  const key = emailKey(email)
  const existing = get('SELECT * FROM login_codes WHERE email = ?', key)
  const older = existing ? liveCodes(existing, t).slice(0, MAX_LIVE_CODES - 1) : []
  run(
    `INSERT OR REPLACE INTO login_codes (email, code_hash, expires_at, attempts, created_at, older)
     VALUES (?, ?, ?, 0, ?, ?)`,
    key,
    hashCode(email, code),
    t + CODE_MINUTES * 60_000,
    t,
    JSON.stringify(older)
  )

  try {
    await sendLoginCodeEmail(email, code)
  } catch (err) {
    console.error('Could not send sign-in email:', err)
    throw new HttpError(502, 'We could not send the email. Try again in a minute.')
  }
}

export function verifyLoginCode(emailRaw, codeRaw, ip) {
  const email = normalizeEmail(emailRaw)
  const code = String(codeRaw ?? '').trim()
  const bad = () => new HttpError(400, 'That code is wrong or has expired. Request a new one.')

  if (!hit(`verify-ip:${ip}`, 3000, 600_000)) {
    throw new HttpError(429, 'Too many attempts from this network. Wait a few minutes.')
  }

  const key = emailKey(email)
  const row = get('SELECT * FROM login_codes WHERE email = ?', key)
  if (!row || row.expires_at < clock.now()) throw bad()
  if (row.attempts >= 5) {
    run('DELETE FROM login_codes WHERE email = ?', key)
    throw bad()
  }
  // Any code that has been sent and is still in date works. All are checked, so the time taken doesn't hint at which.
  const tried = hashCode(email, code)
  let ok = false
  if (/^\d{6}$/.test(code)) for (const c of liveCodes(row, clock.now())) if (safeEqual(c.h, tried)) ok = true
  if (!ok) {
    run('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?', key)
    throw bad()
  }

  run('DELETE FROM login_codes WHERE email = ?', key)
  if (!get('SELECT 1 AS x FROM users WHERE email = ?', key)) {
    const id = crypto.randomUUID()
    const sealed = sealUser(id, { email })
    run(
      "INSERT OR IGNORE INTO users (id, email, full_name, created_at, sealed, activated_via, activated_at) VALUES (?, ?, NULL, ?, ?, 'email', ?)",
      id,
      sealed.email,
      new Date(clock.now()).toISOString(),
      sealed.sealed,
      clock.now()
    )
  }
  let user = get('SELECT * FROM users WHERE email = ?', key)
  if (user.activated_via == null) {
    // the first real sign-in for an account made ahead of time (from a Canvas roster, or added by hand)
    run("UPDATE users SET activated_via = 'email', activated_at = ? WHERE id = ? AND activated_via IS NULL", clock.now(), user.id)
    user = get('SELECT * FROM users WHERE id = ?', user.id)
  }
  return { token: createSession(user.id), user: toUser(user) }
}

// ---------- sessions ----------

// ---------------------------------------------------------------------------
// The class activation code
// ---------------------------------------------------------------------------
//
// On the first day the instructor shares one six-digit code with the room. A student types their email and that code
// and is signed in on their own device at once, with no email to wait for. After that, signing in on a new device
// uses an emailed code as usual.
//
// A code that a whole room knows must not be a way to become someone else, so it is deliberately narrow:
//   * it only creates NEW accounts: an email that has ever signed in must use an emailed code
//   * it never works for an instructor's address
//   * it expires (the instructor chooses when) and can be ended at once
//   * guessing it is rate limited, per email, per network, and overall

const ACTIVATION_AAD = 'settings:activation'
const setting = (key) => get('SELECT value FROM settings WHERE key = ?', key)?.value ?? null
const putSetting = (key, value) => run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, String(value))

// For a student who can't get their email: the instructor makes a one-time code for that student from the gradebook.
// It works once, for thirty minutes, and only for that student (never for an instructor's address).
export function makeRescueCode(studentId) {
  const u = get('SELECT id FROM users WHERE id = ?', studentId)
  if (!u) throw new HttpError(404, 'Student not found.')
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  const t = clock.now()
  run('INSERT OR REPLACE INTO rescue_codes (user_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)', studentId, sha256(`${studentId}:${code}`), t + 30 * 60_000, t)
  return { code, expires_at: t + 30 * 60_000 }
}

export function activationStatus() {
  const expires = Number(setting('activation_expires') || 0)
  const started = Number(setting('activation_started') || 0)
  const sealed = setting('activation_sealed')
  const activated = started ? get("SELECT COUNT(*) AS n FROM users WHERE activated_via = 'code' AND activated_at >= ?", started).n : 0
  if (!sealed || expires <= clock.now()) return { active: false, activated }
  return { active: true, code: cipher().unseal(sealed, ACTIVATION_AAD).code, expires_at: expires, activated }
}

export function startActivation(hoursRaw) {
  const hours = Number(hoursRaw ?? 24)
  if (!Number.isFinite(hours) || hours < 1 || hours > 24 * 14) throw new HttpError(400, 'Choose between 1 hour and 14 days.')
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  const t = clock.now()
  putSetting('activation_sealed', cipher().seal({ code }, ACTIVATION_AAD))
  putSetting('activation_expires', t + hours * 3600_000)
  putSetting('activation_started', t)
  return activationStatus()
}

export function endActivation() {
  putSetting('activation_expires', 0)
  return activationStatus()
}

export function activateWithCode(emailRaw, codeRaw, ip) {
  const email = normalizeEmail(emailRaw)
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.')
  if (!isAllowedEmail(email)) throw new HttpError(400, `Use your @${emailDomain()} email address.`)
  if (!hit(`act-ip:${ip}`, 1500, 3600_000)) throw new HttpError(429, 'Too many tries from this network. Try again in a few minutes.')
  if (!hit(`act-email:${email}`, 8, 900_000)) throw new HttpError(429, 'Too many tries for this email. Wait a few minutes, or ask for an emailed code.')
  if (!hit('act-all', 1000, 3600_000)) throw new HttpError(429, 'Class codes are being tried too often right now. Ask for an emailed code instead.')

  // instructor access is decided by the email address, so a code the whole room knows can never be used for one
  if (roleFor(email) === 'instructor') throw new HttpError(403, 'Instructors sign in with an emailed code.')
  const key = emailKey(email)
  const code = String(codeRaw ?? '').trim()

  // Someone who has signed in before can only use a one-time code their instructor made for them
  const existing = get('SELECT * FROM users WHERE email = ?', key)
  // An account that came from a Canvas roster (or was added by hand) has never been signed into. Claiming it with the class code
  // is the same as making a new account: nobody has used it yet, so nobody can be impersonated.
  if (existing && existing.activated_via == null) {
    const status = activationStatus()
    if (!status.active) throw new HttpError(400, 'There is no class code right now. Ask for an emailed code instead.')
    if (!safeEqual(sha256(code), sha256(status.code))) {
      throw new HttpError(400, 'That class code didn’t work. Check it, or ask for an emailed code instead.')
    }
    run("UPDATE users SET activated_via = 'code', activated_at = ? WHERE id = ?", clock.now(), existing.id)
    return { token: createSession(existing.id), user: toUser(get('SELECT * FROM users WHERE id = ?', existing.id)) }
  }
  if (existing) {
    const rc = get('SELECT * FROM rescue_codes WHERE user_id = ?', existing.id)
    if (rc && rc.expires_at >= clock.now() && safeEqual(rc.code_hash, sha256(`${existing.id}:${code}`))) {
      run('DELETE FROM rescue_codes WHERE user_id = ?', existing.id)
      return { token: createSession(existing.id), user: toUser(existing) }
    }
    throw new HttpError(409, 'This email has signed in before. Use “Email me a code”, or ask your instructor for a sign-in code.')
  }

  const status = activationStatus()
  if (!status.active) throw new HttpError(400, 'There is no class code right now. Ask for an emailed code instead.')
  if (!safeEqual(sha256(code), sha256(status.code))) {
    throw new HttpError(400, 'That class code didn’t work. Check it, or ask for an emailed code instead.')
  }

  const id = crypto.randomUUID()
  const sealed = sealUser(id, { email })
  const t = clock.now()
  run(
    "INSERT INTO users (id, email, full_name, created_at, sealed, activated_via, activated_at) VALUES (?, ?, NULL, ?, ?, 'code', ?)",
    id,
    sealed.email,
    new Date(t).toISOString(),
    sealed.sealed,
    t
  )
  return { token: createSession(id), user: toUser(get('SELECT * FROM users WHERE id = ?', id)) }
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url')
  const t = clock.now()
  run(
    `INSERT INTO auth_sessions (token_hash, user_id, created_at, last_seen, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
    sha256(token),
    userId,
    t,
    t,
    t + SESSION_DAYS * 86400_000
  )
  return token
}

export function userFromToken(token) {
  if (!token) return null
  const hash = sha256(token)
  const row = get(
    `SELECT u.*, s.last_seen, s.expires_at FROM auth_sessions s
     JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    hash
  )
  const t = clock.now()
  if (!row || row.expires_at < t) return null
  // Keep active people signed in: renew at most once an hour.
  if (t - row.last_seen > 3600_000) {
    run(
      'UPDATE auth_sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?',
      t,
      t + SESSION_DAYS * 86400_000,
      hash
    )
  }
  return toUser(row)
}

export function destroySession(token) {
  if (token) run('DELETE FROM auth_sessions WHERE token_hash = ?', sha256(token))
}

// ---------- cookies ----------

function secureFlag() {
  if (process.env.COOKIE_SECURE === '0') return false
  if (process.env.COOKIE_SECURE === '1') return true
  return process.env.NODE_ENV === 'production'
}

export function sessionCookie(token) {
  return (
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}` +
    (secureFlag() ? '; Secure' : '')
  )
}

export function clearedCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` + (secureFlag() ? '; Secure' : '')
}

export function readCookie(request, name = COOKIE_NAME) {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

export function updateName(userId, nameRaw) {
  const name = String(nameRaw ?? '').replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 100) {
    throw new HttpError(400, 'Enter your full name (2 to 100 characters).')
  }
  const current = openUser(get('SELECT * FROM users WHERE id = ?', userId))
  run('UPDATE users SET sealed = ? WHERE id = ?', cipher().seal({ email: current.email, full_name: name }, userAad(userId)), userId)
  return toUser(get('SELECT * FROM users WHERE id = ?', userId))
}
