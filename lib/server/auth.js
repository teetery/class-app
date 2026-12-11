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
const SESSION_DAYS = 30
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
  run(
    `INSERT OR REPLACE INTO login_codes (email, code_hash, expires_at, attempts, created_at)
     VALUES (?, ?, ?, 0, ?)`,
    emailKey(email),
    hashCode(email, code),
    t + CODE_MINUTES * 60_000,
    t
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
  if (!/^\d{6}$/.test(code) || !safeEqual(row.code_hash, hashCode(email, code))) {
    run('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?', key)
    throw bad()
  }

  run('DELETE FROM login_codes WHERE email = ?', key)
  if (!get('SELECT 1 AS x FROM users WHERE email = ?', key)) {
    const id = crypto.randomUUID()
    const sealed = sealUser(id, { email })
    run(
      'INSERT OR IGNORE INTO users (id, email, full_name, created_at, sealed) VALUES (?, ?, NULL, ?, ?)',
      id,
      sealed.email,
      new Date(clock.now()).toISOString(),
      sealed.sealed
    )
  }
  const user = get('SELECT * FROM users WHERE email = ?', key)
  return { token: createSession(user.id), user: toUser(user) }
}

// ---------- sessions ----------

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
