// The rules of the class: who can see what, how answers are graded, how
// attendance codes and timers work. Nothing here trusts the browser to grade
// or to decide what it may see.
//
// Vocabulary
//   session   the content: a titled set of questions, either "live" (one
//             question at a time) or a "quiz" (all questions at once)
//   run       a session presented to one section, with its own answers,
//             attendance and per-question state (open, closed, revealed)
//   section   a group of students (a class meeting time) students sign up for

import crypto from 'node:crypto'
import { all, get, run as exec, tx } from './db.js'
import { clock } from './clock.js'
import { HttpError } from './errors.js'
import { publish, publishReaction } from './events.js'
import { hit } from './ratelimit.js'
import { emailDomain, roleFor } from './auth.js'
import * as canvas from './canvas.js'
import { emailKey, openResponse, openUser, sealResponse, sealUser } from './records.js'
import { isAccent, isStyle, isTheme } from '../prefs.js'
import { chosenIndexes } from '../format.js'
import { cipher, userAad } from './cipher.js'
import { formatCourseText, parseCourseText } from '../courseText.js'
import { VIBE_NOTE_MAX, isMood, moodOf } from '../vibe.js'
import { authoredView, cleanStructuredAnswer, describeKey, isStructured, partsOf, structuredCredit, studentView } from '../structured.js'
import { formatQuestions, parseQuestionText } from '../questionText.js'
import { buildChart, groupChart } from '../accounts.js'
import {
  SimError,
  buildEnv,
  cleanSimAnswer,
  evalExpr,
  gradeSim,
  isSimKind,
  keyFor as simKey,
  renderSim,
  renderText,
  round2 as roundCents,
  specAccountNames,
  structureSignature,
} from '../sim.js'

const parse = (s) => (s == null ? null : JSON.parse(s))
const iso = (ms = clock.now()) => new Date(ms).toISOString()

// A student's answer is still accepted this long after the on-screen clock hits
// zero, so a tap at 0:00 isn't lost to network delay.
const GRACE_MS = 1500

const ch = {
  run: (id) => `run:${id}`,
  section: (id) => `section:${id}`,
}

function shortId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('')
}

// ===========================================================================
// Settings (instructor defaults)
// ===========================================================================

const SETTING_DEFAULTS = {
  default_timer_seconds: 60,
  default_points_participation: 1,
  default_points_correct: 1,
  // A check-in code is shown for this many seconds, then stays valid for a short grace period
  // after the next one appears. A code is therefore usable for at most rotate + grace seconds,
  // which is the longest anyone could pass it along to a friend who isn't there.
  attendance_rotate_seconds: 20,
  attendance_grace_seconds: 10,
  // What a student's "My record" page shows: 'scores' (attendance, and points once an answer has
  // been shown), 'attendance' (attendance only), or 'off'.
  student_history_mode: 'scores',
  // Whether each student sees their own rank (privately, on their own phone) and whether the question wall is on.
  show_rank: 1,
  wall_enabled: 1,
  // Whether a student who has checked in must answer the quick "How are things going?" check before taking part.
  vibe_check_required: 1,
  // Game mode: every question is worth 1000 points, split between taking part and getting it right.
  game_mode: 0,
  game_participation_percent: 50,
  game_total_points: 1000,
}

export function getSettings() {
  const out = { ...SETTING_DEFAULTS }
  for (const r of all('SELECT key, value FROM settings')) {
    const n = Number(r.value)
    if (r.key in out && Number.isFinite(n)) out[r.key] = n
    if (r.key === 'extra_accounts') out.extra_accounts = r.value
    if (r.key === 'student_history_mode' && ['scores', 'attendance', 'off'].includes(r.value)) out.student_history_mode = r.value
  }
  out.extra_accounts ??= ''
  return out
}

export function saveSettings(patch) {
  const next = {}
  if (patch.default_timer_seconds !== undefined) {
    const t = patch.default_timer_seconds
    if (!Number.isInteger(t) || !(t === 0 || (t >= 5 && t <= 3600))) {
      throw new HttpError(400, 'The default timer must be 0 (no timer) or between 5 and 3600 seconds.')
    }
    next.default_timer_seconds = t
  }
  if (patch.attendance_rotate_seconds !== undefined) {
    const n = patch.attendance_rotate_seconds
    if (!Number.isInteger(n) || n < 8 || n > 120) {
      throw new HttpError(400, 'A check-in code should change every 8 to 120 seconds.')
    }
    next.attendance_rotate_seconds = n
  }
  if (patch.attendance_grace_seconds !== undefined) {
    const n = patch.attendance_grace_seconds
    if (!Number.isInteger(n) || n < 0 || n > 60) {
      throw new HttpError(400, 'The grace period for the previous code should be 0 to 60 seconds.')
    }
    next.attendance_grace_seconds = n
  }
  for (const key of ['default_points_participation', 'default_points_correct']) {
    if (patch[key] === undefined) continue
    const n = patch[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100000) {
      throw new HttpError(400, 'Points must be a number between 0 and 100000.')
    }
    next[key] = n
  }
  // ---- game mode ----
  // On, every new question is worth 1000 points, split by the weight chosen (50/50 is 500 + 500). Turning it off puts back
  // the points that were the defaults before. The instructor can also set every existing question to match.
  const cur = getSettings()
  const wasGame = Boolean(cur.game_mode)
  if (patch.game_mode !== undefined) {
    if (typeof patch.game_mode !== 'boolean') throw new HttpError(400, 'Game mode is on or off.')
    next.game_mode = patch.game_mode ? 1 : 0
  }
  if (patch.game_total_points !== undefined) {
    const n = patch.game_total_points
    if (!Number.isInteger(n) || n < 10 || n > 100000) throw new HttpError(400, 'A question can be worth between 10 and 100000 points in game mode.')
    next.game_total_points = n
  }
  if (patch.game_participation_percent !== undefined) {
    const n = patch.game_participation_percent
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new HttpError(400, 'The weight for taking part is between 0 and 100 percent.')
    next.game_participation_percent = n
  }
  const gameNow = next.game_mode !== undefined ? Boolean(next.game_mode) : wasGame
  if (gameNow) {
    if (!wasGame) {
      next.game_backup_pp = cur.default_points_participation
      next.game_backup_pc = cur.default_points_correct
    }
    const pct = next.game_participation_percent ?? cur.game_participation_percent
    const total = next.game_total_points ?? cur.game_total_points
    next.default_points_participation = Math.round((total * pct) / 100)
    next.default_points_correct = total - next.default_points_participation
  } else if (wasGame) {
    const was = (k, dflt) => Number(get('SELECT value FROM settings WHERE key = ?', k)?.value ?? dflt)
    next.default_points_participation = was('game_backup_pp', 1)
    next.default_points_correct = was('game_backup_pc', 1)
  }
  const applyToAll = patch.apply_to_existing === true && gameNow

  for (const key of ['show_rank', 'wall_enabled', 'vibe_check_required']) {
    if (patch[key] === undefined) continue
    if (typeof patch[key] !== 'boolean') throw new HttpError(400, 'That setting is on or off.')
    next[key] = patch[key] ? 1 : 0
  }
  if (patch.student_history_mode !== undefined) {
    if (!['scores', 'attendance', 'off'].includes(patch.student_history_mode)) {
      throw new HttpError(400, 'Choose what students can see: scores, attendance only, or nothing.')
    }
    next.student_history_mode = patch.student_history_mode
  }
  if (patch.extra_accounts !== undefined) {
    if (typeof patch.extra_accounts !== 'string' || patch.extra_accounts.length > 5000) {
      throw new HttpError(400, 'The list of extra accounts is too long.')
    }
    next.extra_accounts = patch.extra_accounts
  }
  tx(() => {
    for (const [k, v] of Object.entries(next)) {
      exec(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        k,
        String(v)
      )
    }
  })
  if (applyToAll) {
    const eff = getSettings()
    applyPointsToAll(eff.default_points_participation, eff.default_points_correct)
  }
  return getSettings()
}

// Sets every question's points (a poll, which has no right answer, keeps 0 for it) and re-marks everyone's answers.
function applyPointsToAll(pp, pc) {
  const rows = all('SELECT id, points_correct FROM questions')
  tx(() => {
    for (const q of rows) exec('UPDATE questions SET points_participation = ?, points_correct = ? WHERE id = ?', pp, q.points_correct > 0 ? pc : 0, q.id)
  })
  for (const q of rows) if (get('SELECT 1 AS x FROM responses WHERE question_id = ? LIMIT 1', q.id)) regrade(q.id)
}

// ===========================================================================
// People: preferences and sections
// ===========================================================================

export function updatePrefs(userId, { accent, theme, style }) {
  if (accent !== undefined && !isAccent(accent)) throw new HttpError(400, 'Pick one of the accent colors.')
  if (theme !== undefined && !isTheme(theme)) throw new HttpError(400, 'Pick light, dark, or match my device.')
  if (style !== undefined && !isStyle(style)) throw new HttpError(400, 'Pick one of the styles.')
  if (style !== undefined) exec('UPDATE users SET style = ? WHERE id = ?', style, userId)
  if (accent !== undefined) exec('UPDATE users SET accent = ? WHERE id = ?', accent, userId)
  if (theme !== undefined) exec('UPDATE users SET theme = ? WHERE id = ?', theme, userId)
}

const publicSection = (s) => ({ id: s.id, name: s.name, archived: !!s.archived, position: s.position })

export function listSections({ includeArchived = false } = {}) {
  return all(
    `SELECT * FROM sections ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY position, lower(name)`
  ).map(publicSection)
}

export function createSection(nameRaw) {
  const name = String(nameRaw ?? '').replace(/\s+/g, ' ').trim()
  if (!name || name.length > 60) throw new HttpError(400, 'Give the section a name (up to 60 characters).')
  const { next } = get('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM sections WHERE archived = 0')
  const id = shortId()
  try {
    exec('INSERT INTO sections (id, name, position, created_at) VALUES (?, ?, ?, ?)', id, name, next, iso())
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'A section with that name already exists.')
    throw e
  }
  return publicSection(get('SELECT * FROM sections WHERE id = ?', id))
}

export function updateSection(id, patch) {
  const s = get('SELECT * FROM sections WHERE id = ?', id)
  if (!s) throw new HttpError(404, 'Section not found.')
  if (patch.name !== undefined) {
    const name = String(patch.name).replace(/\s+/g, ' ').trim()
    if (!name || name.length > 60) throw new HttpError(400, 'Give the section a name (up to 60 characters).')
    try {
      exec('UPDATE sections SET name = ? WHERE id = ?', name, id)
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw new HttpError(409, 'A section with that name already exists.')
      throw e
    }
  }
  if (typeof patch.archived === 'boolean') {
    exec('UPDATE sections SET archived = ? WHERE id = ?', patch.archived ? 1 : 0, id)
  }
  return publicSection(get('SELECT * FROM sections WHERE id = ?', id))
}

export const userSectionIds = (userId) =>
  all('SELECT section_id FROM user_sections WHERE user_id = ?', userId).map((r) => r.section_id)

export function setUserSections(user, ids) {
  if (!Array.isArray(ids) || ids.length > 10 || ids.some((i) => typeof i !== 'string')) {
    throw new HttpError(400, 'Choose up to 10 sections.')
  }
  const unique = [...new Set(ids)]
  for (const id of unique) {
    if (!get('SELECT 1 AS ok FROM sections WHERE id = ? AND archived = 0', id)) {
      throw new HttpError(400, 'One of those sections is no longer available.')
    }
  }
  tx(() => {
    exec('DELETE FROM user_sections WHERE user_id = ?', user.id)
    for (const id of unique) exec('INSERT INTO user_sections (user_id, section_id) VALUES (?, ?)', user.id, id)
  })
  return unique
}

// ===========================================================================
// Sessions (the content)
// ===========================================================================

const publicSession = (s) => ({ id: s.id, title: s.title, mode: s.mode, created_at: s.created_at, group_id: s.group_id ?? null })

function mustGetSession(id) {
  const s = get('SELECT * FROM sessions WHERE id = ?', id)
  if (!s) throw new HttpError(404, 'Session not found.')
  return s
}

export function createSession(user, { title, mode }) {
  const clean = String(title ?? '').trim()
  if (!clean || clean.length > 120) throw new HttpError(400, 'Give the session a name (up to 120 characters).')
  if (!['live', 'quiz'].includes(mode)) throw new HttpError(400, 'Choose live questions or a quiz.')
  const id = shortId()
  exec('INSERT INTO sessions (id, title, mode, created_by, created_at) VALUES (?, ?, ?, ?, ?)', id, clean, mode, user.id, iso())
  return publicSession(mustGetSession(id))
}

export function renameSession(id, titleRaw) {
  mustGetSession(id)
  const title = String(titleRaw ?? '').trim()
  if (!title || title.length > 120) throw new HttpError(400, 'Give the session a name (up to 120 characters).')
  exec('UPDATE sessions SET title = ? WHERE id = ?', title, id)
}

// Deleting a session removes its questions and every class run of it (answers, check-ins, vibes, wall posts). A class that
// is running right now is only ended and removed when force is on, so it can't be done by accident.
export function deleteSession(id, { force = false } = {}) {
  mustGetSession(id)
  const live = get(`SELECT 1 AS x FROM runs WHERE session_id = ? AND status = 'live'`, id)
  if (live && !force) throw new HttpError(409, 'This session has a class running. End it first.')
  const runs = all('SELECT id FROM runs WHERE session_id = ?', id)
  exec('DELETE FROM sessions WHERE id = ?', id)
  purgeUnusedImages()
  for (const r of runs) publish(ch.run(r.id), 'state') // anyone watching that class finds out
}

// Wipes what students did in a session (every class run of it: answers, check-ins, vibe checks, wall posts) and keeps the
// questions, so it can be run again from scratch. Handy while testing.
export function clearSessionResponses(id) {
  mustGetSession(id)
  const runs = all('SELECT id FROM runs WHERE session_id = ?', id)
  exec('DELETE FROM runs WHERE session_id = ?', id)
  for (const r of runs) publish(ch.run(r.id), 'state')
  return { cleared: runs.length }
}

// ---------------------------------------------------------------------------
// Canvas LMS
// ---------------------------------------------------------------------------
//
// A section here can be paired with a section of a Canvas course. Then:
//   * its roster (names and emails) comes over, so students needn't sign up and choose a section themselves
//   * when a class ends, attendance and participation scores are sent to two Canvas assignments
// Students added by hand are never touched in Canvas. Nothing here ever deletes anything in Canvas or here.

function canvasSection(sectionId) {
  const s = get('SELECT * FROM sections WHERE id = ?', sectionId)
  if (!s) throw new HttpError(404, 'Section not found.')
  return s
}
function pairedSection(sectionId) {
  const s = canvasSection(sectionId)
  if (!s.canvas_course_id) throw new HttpError(409, 'Pair this section with a Canvas section first.')
  return s
}

function lastSync(s) {
  try {
    return s.canvas_last_sync ? JSON.parse(s.canvas_last_sync) : null
  } catch {
    return null
  }
}

/** What the screen needs to know about a section's Canvas pairing (never anything secret). */
export function canvasInfo(s) {
  if (!s.canvas_course_id) return null
  const linked = get('SELECT COUNT(*) AS n FROM canvas_links WHERE section_id = ?', s.id).n
  const students = get('SELECT COUNT(*) AS n FROM user_sections WHERE section_id = ?', s.id).n
  return {
    course: { id: s.canvas_course_id, name: s.canvas_course_name },
    section: { id: s.canvas_section_id, name: s.canvas_section_name },
    attendance: { id: s.canvas_attendance_id, name: s.canvas_attendance_name || 'Attendance', per_class: s.canvas_attendance_points },
    participation: { id: s.canvas_participation_id, name: s.canvas_participation_name || 'Participation', scale: s.canvas_participation_scale },
    auto_sync: Boolean(s.canvas_auto_sync),
    last_sync: lastSync(s),
    students,
    linked,
  }
}

/** Is Canvas connected, and as whom? Checks with Canvas, so a wrong token shows up here. */
export async function canvasConnection() {
  const c = canvas.canvasConfig()
  if (!c.configured) return { configured: false, problem: c.problem, host: c.host || null }
  try {
    const me = await canvas.whoAmI()
    return { configured: true, host: c.host, user: me.name }
  } catch (e) {
    return { configured: true, host: c.host, error: e.message }
  }
}

export function canvasSections() {
  return all('SELECT * FROM sections WHERE archived = 0 ORDER BY position, lower(name)').map((s) => ({ ...publicSection(s), canvas: canvasInfo(s) }))
}

export async function pairWithCanvas(sectionId, { course_id, section_id }) {
  canvasSection(sectionId)
  const courseId = String(course_id ?? '')
  const csId = String(section_id ?? '')
  if (!/^\d+$/.test(courseId) || !/^\d+$/.test(csId)) throw new HttpError(400, 'Choose a Canvas course and section.')
  // names come from Canvas itself, not from the browser, and this proves the token can see the section
  const course = (await canvas.listCourses()).find((c) => c.id === courseId)
  if (!course) throw new HttpError(400, 'That course isn’t one you teach in a current or future term.')
  const sec = (await canvas.listSections(courseId)).find((x) => x.id === csId)
  if (!sec) throw new HttpError(400, 'That section isn’t in that Canvas course.')
  exec(
    `UPDATE sections SET canvas_course_id = ?, canvas_course_name = ?, canvas_section_id = ?, canvas_section_name = ?,
       canvas_attendance_id = NULL, canvas_participation_id = NULL, canvas_last_sync = NULL WHERE id = ?`,
    courseId,
    course.name,
    csId,
    sec.name,
    sectionId
  )
  exec('DELETE FROM canvas_links WHERE section_id = ?', sectionId)
  return canvasInfo(canvasSection(sectionId))
}

export function unpairFromCanvas(sectionId) {
  canvasSection(sectionId)
  exec(
    `UPDATE sections SET canvas_course_id = NULL, canvas_course_name = NULL, canvas_section_id = NULL, canvas_section_name = NULL,
       canvas_attendance_id = NULL, canvas_attendance_name = NULL, canvas_participation_id = NULL, canvas_participation_name = NULL,
       canvas_last_sync = NULL WHERE id = ?`,
    sectionId
  )
  exec('DELETE FROM canvas_links WHERE section_id = ?', sectionId)
  return null
}

/**
 * Which assignments carry the scores, and how. An assignment id of null means "find one by that name in the course, or make
 * it", which happens at the next sync.
 */
export function updateCanvasSettings(sectionId, b) {
  const s = pairedSection(sectionId)
  const idOrNull = (v) => (v === null || v === undefined || v === '' ? null : /^\d+$/.test(String(v)) ? String(v) : (() => { throw new HttpError(400, 'That assignment isn’t valid.') })())
  const nameOf = (v, dflt) => String(v ?? dflt).replace(/\s+/g, ' ').trim().slice(0, 100) || dflt
  const per = b.attendance_points === undefined ? s.canvas_attendance_points : Number(b.attendance_points)
  if (!Number.isFinite(per) || per <= 0 || per > 1000) throw new HttpError(400, 'Points per class should be a number above 0.')
  const scale = b.participation_scale === undefined ? s.canvas_participation_scale : b.participation_scale === null || b.participation_scale === '' ? null : Number(b.participation_scale)
  if (scale !== null && (!Number.isFinite(scale) || scale <= 0 || scale > 100000)) throw new HttpError(400, 'The participation total should be a number above 0, or left blank to send raw points.')
  exec(
    `UPDATE sections SET canvas_attendance_id = ?, canvas_attendance_name = ?, canvas_attendance_points = ?,
       canvas_participation_id = ?, canvas_participation_name = ?, canvas_participation_scale = ?, canvas_auto_sync = ? WHERE id = ?`,
    b.attendance_id === undefined ? s.canvas_attendance_id : idOrNull(b.attendance_id),
    nameOf(b.attendance_name, s.canvas_attendance_name || 'Attendance'),
    per,
    b.participation_id === undefined ? s.canvas_participation_id : idOrNull(b.participation_id),
    nameOf(b.participation_name, s.canvas_participation_name || 'Participation'),
    scale,
    b.auto_sync === undefined ? s.canvas_auto_sync : b.auto_sync ? 1 : 0,
    sectionId
  )
  return canvasInfo(canvasSection(sectionId))
}

// ----- students -----

function cleanPersonName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim()
  return name.length >= 2 && name.length <= 100 ? name : null
}

// Creates an account that has never been signed into. The student signs in with an emailed code, or with the day-one class code.
function createWaitingUser(email, name) {
  const id = crypto.randomUUID()
  const sealed = sealUser(id, { email, full_name: name })
  exec(
    'INSERT INTO users (id, email, full_name, created_at, sealed, activated_via, activated_at) VALUES (?, ?, NULL, ?, ?, NULL, NULL)',
    id,
    sealed.email,
    iso(),
    sealed.sealed
  )
  return id
}

function giveName(userId, name) {
  if (!name) return false
  const u = openUser(get('SELECT * FROM users WHERE id = ?', userId))
  if (u.full_name) return false
  exec('UPDATE users SET sealed = ? WHERE id = ?', cipher().seal({ email: u.email, full_name: name }, userAad(userId)), userId)
  return true
}

function validStudentEmail(raw) {
  const email = String(raw ?? '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'Enter a valid email address.')
  if (!email.endsWith('@' + emailDomain())) throw new HttpError(400, `Use a @${emailDomain()} address.`)
  if (roleFor(email) === 'instructor') throw new HttpError(400, 'That address is an instructor’s, not a student’s.')
  return email
}

export function listSectionStudents(sectionId) {
  canvasSection(sectionId)
  const links = new Set(all('SELECT user_id FROM canvas_links WHERE section_id = ?', sectionId).map((x) => x.user_id))
  return all('SELECT u.* FROM users u JOIN user_sections us ON us.user_id = u.id WHERE us.section_id = ?', sectionId)
    .map((u) => {
      const o = openUser(u)
      return { id: u.id, name: o.full_name || '', email: o.email, canvas: links.has(u.id), signed_in: u.activated_via != null }
    })
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
}

/** Add a student to a section by hand (they're not in Canvas, so their scores are not sent there). */
export function addSectionStudent(sectionId, { email, name }) {
  canvasSection(sectionId)
  const addr = validStudentEmail(email)
  const row = get('SELECT * FROM users WHERE email = ?', emailKey(addr))
  const id = row ? row.id : createWaitingUser(addr, cleanPersonName(name))
  if (row) giveName(id, cleanPersonName(name))
  exec('INSERT OR IGNORE INTO user_sections (user_id, section_id) VALUES (?, ?)', id, sectionId)
  return listSectionStudents(sectionId).find((x) => x.id === id)
}

/** Take a student out of a section. Their answers and scores stay. */
export function removeSectionStudent(sectionId, userId) {
  canvasSection(sectionId)
  exec('DELETE FROM user_sections WHERE section_id = ? AND user_id = ?', sectionId, userId)
  exec('DELETE FROM canvas_links WHERE section_id = ? AND user_id = ?', sectionId, userId)
}

// The email for a student on a Canvas roster: the one Canvas gives if it is a school address, else the username Canvas knows
// them by plus the school's domain (for Pitt, a username is what comes before @pitt.edu).
function rosterEmail(u, domain) {
  const given = String(u.email || '').trim().toLowerCase()
  if (given.endsWith('@' + domain)) return { email: given, guessed: false }
  const login = String(u.login || '').trim().toLowerCase()
  if (/^[a-z0-9][a-z0-9._-]{1,40}$/.test(login)) return { email: `${login}@${domain}`, guessed: true }
  return null
}

/** Bring the Canvas section's students over: make their accounts, put them in this section, and remember who is who. */
export async function importCanvasRoster(sectionId, { dryRun = false } = {}) {
  const s = pairedSection(sectionId)
  const roster = await canvas.listRoster(s.canvas_course_id, s.canvas_section_id)
  const domain = emailDomain()
  const out = { dry_run: dryRun, in_canvas: roster.length, added: 0, already_here: 0, enrolled: 0, names_filled: 0, guessed_email: 0, skipped: [], not_in_canvas: 0 }
  const seen = new Set()
  const work = () => {
    for (const u of roster) {
      const found = rosterEmail(u, domain)
      if (!found || roleFor(found.email) === 'instructor') {
        out.skipped.push({ name: u.name, reason: found ? 'that address is an instructor’s' : 'Canvas has no school email or username for them' })
        continue
      }
      const name = cleanPersonName(u.name)
      const row = get('SELECT * FROM users WHERE email = ?', emailKey(found.email))
      const id = row ? row.id : createWaitingUser(found.email, name)
      if (row) {
        out.already_here++
        if (giveName(id, name)) out.names_filled++
      } else out.added++
      if (found.guessed) out.guessed_email++
      seen.add(id)
      if (!get('SELECT 1 AS x FROM user_sections WHERE user_id = ? AND section_id = ?', id, sectionId)) out.enrolled++
      exec('INSERT OR IGNORE INTO user_sections (user_id, section_id) VALUES (?, ?)', id, sectionId)
      exec('INSERT OR REPLACE INTO canvas_links (section_id, user_id, canvas_user_id) VALUES (?, ?, ?)', sectionId, id, u.id)
    }
    // students who were on the roster before and aren't now: told about, never removed
    out.not_in_canvas = all('SELECT user_id FROM canvas_links WHERE section_id = ?', sectionId).filter((l) => !seen.has(l.user_id)).length
  }
  if (!dryRun) tx(work)
  else {
    // carried out and then undone, so the preview is exactly what would happen
    try {
      tx(() => {
        work()
        throw new DryRun(null)
      })
    } catch (e) {
      if (!(e instanceof DryRun)) throw e
    }
  }
  return out
}

// ----- sending scores -----

const syncing = new Map()

/**
 * Sends this section's attendance and participation totals to Canvas.
 *   Attendance: the points possible become (classes where attendance was taken) x (points per class), and each student's score
 *   is (classes they attended) x (points per class).
 *   Participation: the points possible become everything that could have been earned so far (or a fixed total you chose), and
 *   each student's score is what they earned, counting only answers that have been shown, as in the gradebook.
 * If an assignment doesn't exist in the course yet, it is created. With dryRun nothing is sent or created.
 */
export function syncCanvas(sectionId, { dryRun = false, trigger = 'manual' } = {}) {
  const run = async () => {
    const prior = syncing.get(sectionId)
    if (prior) await prior.catch(() => {})
    const job = doSync(sectionId, { dryRun, trigger })
    syncing.set(sectionId, job)
    try {
      return await job
    } finally {
      if (syncing.get(sectionId) === job) syncing.delete(sectionId)
    }
  }
  return run()
}

async function doSync(sectionId, { dryRun, trigger }) {
  const s = pairedSection(sectionId)
  const report = { at: iso(), trigger, dry_run: dryRun, ok: true, attendance: null, participation: null, sent_to: 0, without_canvas: 0, notes: [] }
  try {
    const book = courseGradebook(sectionId)
    const links = new Map(all('SELECT user_id, canvas_user_id FROM canvas_links WHERE section_id = ?', sectionId).map((l) => [l.user_id, l.canvas_user_id]))
    report.without_canvas = book.rows.filter((r) => !links.has(r.id)).length
    const assignments = await canvas.listAssignments(s.canvas_course_id)

    // finds the paired assignment, or one with the right name, or makes it
    const ensure = async (kind, points) => {
      const idCol = `canvas_${kind}_id`
      const name = s[`canvas_${kind}_name`] || (kind === 'attendance' ? 'Attendance' : 'Participation')
      let hit = s[idCol] ? assignments.find((a) => a.id === s[idCol]) : null
      let created = false
      if (!hit) hit = assignments.find((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase())
      if (!hit) {
        created = true
        if (!dryRun) hit = await canvas.createAssignment(s.canvas_course_id, { name, points })
        else hit = { id: null, name }
      }
      if (!dryRun && hit.id && hit.id !== s[idCol]) exec(`UPDATE sections SET ${idCol} = ?, canvas_${kind}_name = ? WHERE id = ?`, hit.id, hit.name, sectionId)
      return { id: hit.id, name: hit.name, created, points: hit.points ?? null }
    }
    const send = async (a, possible, scores) => {
      if (dryRun) return
      if (a.points === null || round2(a.points) !== round2(possible)) await canvas.setAssignmentPoints(s.canvas_course_id, a.id, possible)
      await canvas.postGrades(s.canvas_course_id, a.id, scores)
    }
    const forLinked = (fn) => Object.fromEntries(book.rows.filter((r) => links.has(r.id)).map((r) => [links.get(r.id), round2(fn(r))]))

    // attendance
    const classes = Math.max(0, ...book.rows.map((r) => r.classes))
    if (classes > 0) {
      const per = s.canvas_attendance_points
      const possible = round2(classes * per)
      const a = await ensure('attendance', possible)
      const scores = forLinked((r) => r.attended * per)
      await send(a, possible, scores)
      report.attendance = { assignment: a.name, created: a.created, points_possible: possible, classes, students: Object.keys(scores).length }
    } else report.attendance = { skipped: 'No class with attendance taken yet.' }

    // participation
    const possibleAll = Math.max(0, ...book.rows.map((r) => r.possible))
    if (possibleAll > 0) {
      const scale = s.canvas_participation_scale
      const total = scale ?? round2(possibleAll)
      const a = await ensure('participation', total)
      const scores = forLinked((r) => (scale ? (r.earned / possibleAll) * scale : r.earned))
      await send(a, total, scores)
      report.participation = { assignment: a.name, created: a.created, points_possible: total, students: Object.keys(scores).length }
    } else report.participation = { skipped: 'No answers have been shown yet, so there are no participation points to send.' }

    report.sent_to = Math.max(report.attendance.students || 0, report.participation.students || 0)
    if (report.without_canvas > 0) report.notes.push(`${report.without_canvas} ${report.without_canvas === 1 ? 'student isn’t' : 'students aren’t'} linked to Canvas (added by hand, or not on its roster), so their scores were not sent.`)
  } catch (e) {
    report.ok = false
    report.error = e instanceof HttpError ? e.message : 'Something went wrong talking to Canvas.'
    if (!(e instanceof HttpError)) console.error('[canvas] sync failed:', e)
  }
  if (!dryRun) exec('UPDATE sections SET canvas_last_sync = ? WHERE id = ?', JSON.stringify(report), sectionId)
  if (!report.ok && report.trigger === 'manual') throw new HttpError(502, report.error)
  return report
}

// At the end of a class. Nothing here can hold the class up or throw into it.
function scheduleCanvasSync(sectionId) {
  try {
    const s = get('SELECT canvas_course_id, canvas_auto_sync FROM sections WHERE id = ?', sectionId)
    if (!s?.canvas_course_id || !s.canvas_auto_sync || !canvas.canvasConfig().configured) return
    syncCanvas(sectionId, { trigger: 'class ended' }).catch((e) => console.error('[canvas] sync after class failed:', e?.message))
  } catch (e) {
    console.error('[canvas] could not start a sync:', e?.message)
  }
}

// ---------------------------------------------------------------------------
// Groups of sessions
// ---------------------------------------------------------------------------
//
// A group (a course, a unit) holds sessions and is taught to chosen sections. Sessions with no group are listed under
// "Ungrouped".

function cleanSectionIds(ids) {
  if (ids === undefined) return undefined
  if (!Array.isArray(ids)) throw new HttpError(400, 'Sections should be a list.')
  const known = new Set(all('SELECT id FROM sections').map((x) => x.id))
  const out = [...new Set(ids.map(String))]
  if (out.some((id) => !known.has(id))) throw new HttpError(400, 'One of those sections does not exist.')
  return out
}

export function listGroups() {
  const links = all('SELECT * FROM session_group_sections')
  return all('SELECT * FROM session_groups ORDER BY position, created_at').map((g) => ({
    id: g.id,
    name: g.name,
    section_ids: links.filter((l) => l.group_id === g.id).map((l) => l.section_id),
  }))
}

function setGroupSections(groupId, ids) {
  exec('DELETE FROM session_group_sections WHERE group_id = ?', groupId)
  for (const sectionId of ids) exec('INSERT INTO session_group_sections (group_id, section_id) VALUES (?, ?)', groupId, sectionId)
}

function cleanGroupName(raw) {
  const name = String(raw ?? '').trim()
  if (!name || name.length > 80) throw new HttpError(400, 'Give the group a name (up to 80 characters).')
  return name
}

export function createGroup({ name, section_ids }) {
  const clean = cleanGroupName(name)
  const ids = cleanSectionIds(section_ids) ?? []
  const id = crypto.randomUUID()
  const position = (get('SELECT MAX(position) AS m FROM session_groups').m ?? -1) + 1
  tx(() => {
    exec('INSERT INTO session_groups (id, name, position, created_at) VALUES (?, ?, ?, ?)', id, clean, position, iso())
    setGroupSections(id, ids)
  })
  return listGroups().find((g) => g.id === id)
}

export function updateGroup(id, { name, section_ids }) {
  if (!get('SELECT 1 AS x FROM session_groups WHERE id = ?', id)) throw new HttpError(404, 'Group not found.')
  const ids = cleanSectionIds(section_ids)
  tx(() => {
    if (name !== undefined) exec('UPDATE session_groups SET name = ? WHERE id = ?', cleanGroupName(name), id)
    if (ids !== undefined) setGroupSections(id, ids)
  })
  return listGroups().find((g) => g.id === id)
}

export function deleteGroup(id) {
  tx(() => {
    exec('UPDATE sessions SET group_id = NULL WHERE group_id = ?', id) // the sessions are kept, just ungrouped
    exec('DELETE FROM session_groups WHERE id = ?', id)
  })
}

export function moveSession(id, groupId) {
  mustGetSession(id)
  if (groupId !== null && !get('SELECT 1 AS x FROM session_groups WHERE id = ?', groupId)) throw new HttpError(404, 'Group not found.')
  exec('UPDATE sessions SET group_id = ? WHERE id = ?', groupId, id)
}

// ---------------------------------------------------------------------------
// The gradebook for the whole course
// ---------------------------------------------------------------------------

const roundTo = (n, places) => Math.round(n * 10 ** places) / 10 ** places

// One row per student: who they are, how many classes they attended out of the classes where attendance was taken, the
// share of the points they've had a chance to earn (only from answers that have been shown), and their latest vibe.
export function courseGradebook(sectionId) {
  const sections = all('SELECT id, name FROM sections ORDER BY name')
  const wanted = sectionId ? [sectionId] : sections.map((s) => s.id)
  const runs = all('SELECT id, section_id FROM runs').filter((r) => wanted.includes(r.section_id))
  const runIds = new Set(runs.map((r) => r.id))
  const taken = new Set(all('SELECT DISTINCT run_id FROM attendance').map((a) => a.run_id).filter((id) => runIds.has(id)))
  const attended = new Set(all('SELECT run_id, student_id FROM attendance').filter((a) => taken.has(a.run_id)).map((a) => `${a.run_id}|${a.student_id}`))

  // what was available to earn in each run: the questions that have been closed and shown
  const shown = all(
    `SELECT rq.run_id, rq.question_id, q.points_participation AS pp, q.points_correct AS pc
     FROM run_questions rq JOIN questions q ON q.id = rq.question_id
     WHERE rq.reveal = 1 AND rq.status = 'closed'`
  ).filter((x) => runIds.has(x.run_id))
  const possiblePerRun = new Map()
  for (const x of shown) possiblePerRun.set(x.run_id, (possiblePerRun.get(x.run_id) || 0) + x.pp + x.pc)
  const shownKey = new Set(shown.map((x) => `${x.run_id}|${x.question_id}`))
  const earned = new Map()
  for (const r of all('SELECT * FROM responses')) {
    if (!shownKey.has(`${r.run_id}|${r.question_id}`)) continue
    earned.set(r.student_id, (earned.get(r.student_id) || 0) + (openResponse(r).score || 0))
  }

  const latest = new Map()
  for (const v of all('SELECT * FROM vibe_checks')) {
    if (!runIds.has(v.run_id)) continue
    if (!latest.has(v.student_id) || v.created_at > latest.get(v.student_id).at) {
      const d = cipher().unseal(v.sealed, `vibe:${v.run_id}:${v.student_id}`)
      latest.set(v.student_id, { mood: d.mood, note: d.note || '', at: v.created_at })
    }
  }

  const enrolled = all('SELECT user_id, section_id FROM user_sections').filter((e) => wanted.includes(e.section_id))
  const mine = new Map()
  for (const e of enrolled) mine.set(e.user_id, [...(mine.get(e.user_id) || []), e.section_id])
  const users = all('SELECT * FROM users').filter((u) => mine.has(u.id)).map((u) => ({ row: u, ...openUser(u) }))
  const sectionName = new Map(sections.map((s) => [s.id, s.name]))

  const rows = users.map((u) => {
    const mySections = mine.get(u.row.id)
    const myRuns = runs.filter((r) => mySections.includes(r.section_id))
    const classes = myRuns.filter((r) => taken.has(r.id))
    const possible = myRuns.reduce((n, r) => n + (possiblePerRun.get(r.id) || 0), 0)
    const got = earned.get(u.row.id) || 0
    return {
      id: u.row.id,
      name: u.full_name || '',
      email: u.email,
      sections: mySections.map((id) => sectionName.get(id)).filter(Boolean),
      attended: classes.filter((r) => attended.has(`${r.id}|${u.row.id}`)).length,
      classes: classes.length,
      earned: roundTo(got, 2),
      possible: roundTo(possible, 2),
      percent: possible > 0 ? roundTo((got / possible) * 100, 1) : null,
      vibe: latest.get(u.row.id) ?? null,
    }
  })
  rows.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
  return { sections, section_id: sectionId || null, rows }
}

// Every vibe check one student has given, newest first.
export function studentVibes(studentId) {
  if (!get('SELECT 1 AS x FROM users WHERE id = ?', studentId)) throw new HttpError(404, 'Student not found.')
  return all(
    `SELECT v.*, r.started_at, s.title, sec.name AS section_name FROM vibe_checks v
     JOIN runs r ON r.id = v.run_id JOIN sessions s ON s.id = r.session_id JOIN sections sec ON sec.id = r.section_id
     WHERE v.student_id = ? ORDER BY v.created_at DESC`,
    studentId
  ).map((v) => {
    const d = cipher().unseal(v.sealed, `vibe:${v.run_id}:${v.student_id}`)
    return { mood: d.mood, note: d.note || '', at: v.created_at, class_title: v.title, section: v.section_name, started_at: v.started_at }
  })
}

// ---------------------------------------------------------------------------
// A whole course as text (see lib/courseText.js)
// ---------------------------------------------------------------------------

export function courseTextForGroup(groupId) {
  const g = listGroups().find((x) => x.id === groupId)
  if (!g) throw new HttpError(404, 'Group not found.')
  const names = new Map(all('SELECT id, name FROM sections').map((x) => [x.id, x.name]))
  const sessions = all('SELECT * FROM sessions WHERE group_id = ? ORDER BY created_at, rowid', groupId)
  return formatCourseText({
    groupName: g.name,
    sectionNames: g.section_ids.map((id) => names.get(id)).filter(Boolean),
    sessions: sessions.map((s) => ({ id: s.id, title: s.title, mode: s.mode, text: questionsAsText(s.id) })),
  })
}

class DryRun extends Error {
  constructor(result) {
    super('dry run')
    this.result = result
  }
}

/**
 * Reads a course text and creates or updates the group, its sections, and its sessions and questions to match it.
 * Sessions are matched by their id: line, or failing that by title within the group; a session that isn't there is created.
 * A session in the group but not in the text is left alone unless removeMissing is on (and even then, a session that has
 * been run is kept). With dryRun the whole thing is carried out and then undone, so the preview is exactly what will happen.
 */
export function importCourseText(user, text, { groupId = null, removeMissing = false, dryRun = false } = {}) {
  const parsed = parseCourseText(text)
  const settings = getSettings()
  const defaults = { participation: settings.default_points_participation, correct: settings.default_points_correct }
  const errors = [...parsed.errors]
  for (const s of parsed.sessions) {
    const r = parseQuestionText(s.body, defaults)
    for (const e of r.errors) errors.push({ line: s.bodyStart + e.line - 1, message: `“${s.title}”: ${e.message}` })
    s.count = r.questions.length
  }
  if (errors.length) {
    throw new HttpError(400, `${errors.length} ${errors.length === 1 ? 'problem' : 'problems'} found in the course text. Nothing was changed.`, errors)
  }

  const work = () => {
    const result = { group: null, sections_created: [], sessions: [], removed: [], kept: [] }
    const known = all('SELECT id, name FROM sections WHERE archived = 0')
    const idsFor = (names) =>
      names.map((n) => {
        const hit = known.find((x) => x.name.toLowerCase() === n.toLowerCase())
        if (hit) return hit.id
        const made = createSection(n)
        known.push({ id: made.id, name: made.name })
        result.sections_created.push(made.name)
        return made.id
      })

    let group
    if (groupId) {
      group = get('SELECT * FROM session_groups WHERE id = ?', groupId)
      if (!group) throw new HttpError(404, 'Group not found.')
      if (parsed.group.name && parsed.group.name !== group.name) exec('UPDATE session_groups SET name = ? WHERE id = ?', cleanGroupName(parsed.group.name), group.id)
      if (parsed.group.sections) setGroupSections(group.id, cleanSectionIds(idsFor(parsed.group.sections)))
      result.group = { id: group.id, name: parsed.group.name || group.name, created: false }
    } else {
      const name = parsed.group.name
      if (!name) throw new HttpError(400, 'Add a line at the top like  GROUP: Managerial Accounting  to name the course.')
      if (all('SELECT name FROM session_groups').some((g) => g.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, `A group called “${name}” already exists. Open its Import / export to update it, or choose another name.`)
      }
      group = createGroup({ name, section_ids: idsFor(parsed.group.sections || []) })
      result.group = { id: group.id, name: group.name, created: true }
    }

    const inGroup = all('SELECT * FROM sessions WHERE group_id = ?', group.id)
    const touched = new Set()
    for (const s of parsed.sessions) {
      let found = s.id ? get('SELECT * FROM sessions WHERE id = ?', s.id) : null
      if (!found) found = inGroup.find((x) => x.title.toLowerCase() === s.title.toLowerCase() && !touched.has(x.id)) || null
      try {
        if (found) {
          touched.add(found.id)
          if (found.mode !== s.mode) {
            if (get('SELECT 1 AS x FROM runs WHERE session_id = ?', found.id)) throw new HttpError(409, 'It has been run, so its type (live or quiz) can’t be changed.')
            exec('UPDATE sessions SET mode = ? WHERE id = ?', s.mode, found.id)
          }
          if (found.title !== s.title) renameSession(found.id, s.title)
          if (found.group_id !== group.id) exec('UPDATE sessions SET group_id = ? WHERE id = ?', group.id, found.id)
          const r = syncQuestionsFromText(found.id, s.body)
          result.sessions.push({ id: found.id, title: s.title, action: 'updated', ...r })
        } else {
          const made = createSession(user, { title: s.title, mode: s.mode })
          exec('UPDATE sessions SET group_id = ? WHERE id = ?', group.id, made.id)
          const n = s.count ? importQuestions(made.id, s.body).created : 0
          result.sessions.push({ id: made.id, title: s.title, action: 'created', created: n, updated: 0, deleted: 0 })
        }
      } catch (e) {
        if (e instanceof HttpError) throw new HttpError(e.status, `“${s.title}”: ${e.message}`, e.details)
        throw e
      }
    }
    for (const x of inGroup) {
      if (touched.has(x.id)) continue
      if (!removeMissing) result.kept.push(x.title)
      else if (get('SELECT 1 AS x FROM runs WHERE session_id = ?', x.id)) result.kept.push(`${x.title} (it has been run, so it was kept)`)
      else {
        deleteSession(x.id)
        result.removed.push(x.title)
      }
    }
    return result
  }

  if (!dryRun) return tx(work)
  try {
    tx(() => {
      throw new DryRun(work())
    })
  } catch (e) {
    if (e instanceof DryRun) return { ...e.result, dry_run: true }
    throw e
  }
  return null
}

export function listSessions() {
  const sessions = all(
    `SELECT s.*, (SELECT COUNT(*) FROM questions q WHERE q.session_id = s.id) AS question_count
     FROM sessions s ORDER BY s.created_at DESC`
  )
  const runs = all(
    `SELECT r.id, r.session_id, r.status, r.started_at, sec.name AS section_name
     FROM runs r JOIN sections sec ON sec.id = r.section_id ORDER BY r.started_at`
  )
  // what students have done in each session, so a confirmation can say what would be lost
  const answers = new Map(all('SELECT r.session_id AS sid, COUNT(*) AS n FROM responses x JOIN runs r ON r.id = x.run_id GROUP BY r.session_id').map((x) => [x.sid, x.n]))
  const checkins = new Map(all('SELECT r.session_id AS sid, COUNT(*) AS n FROM attendance a JOIN runs r ON r.id = a.run_id GROUP BY r.session_id').map((x) => [x.sid, x.n]))
  return sessions.map((s) => ({
    ...publicSession(s),
    question_count: s.question_count,
    response_count: answers.get(s.id) || 0,
    checkin_count: checkins.get(s.id) || 0,
    runs: runs.filter((r) => r.session_id === s.id),
  }))
}

// ===========================================================================
// Questions (content)
// ===========================================================================

const varsOf = (row) => (row.vars ? JSON.parse(row.vars) : { defs: [], same: false })

const publicQuestion = (q) => ({
  id: q.id,
  session_id: q.session_id,
  position: q.position,
  kind: q.kind,
  prompt: q.prompt,
  image: q.image_id ?? null,
  choices: isStructured(q) ? null : parse(q.choices), // a sort's choices ARE its answer; a match's options follow its items
  points_participation: q.points_participation,
  points_correct: q.points_correct,
  points: q.points_participation + q.points_correct,
  timer_seconds: q.timer_seconds,
  scenario_id: q.scenario_id ?? null,
  multi: q.kind === 'mc' && parse(q.spec)?.multi === true,
  defs: varsOf(q).defs,
  same: varsOf(q).same,
})

// Instructors also get the answer key and the full definition of an accounting problem.
// the parsed pieces of a matching or sorting question
const structuredFields = (q) => ({ id: q.id, kind: q.kind, choices: parse(q.choices), spec: parse(q.spec), correct: parse(q.correct) })

// The instructor sees the authored order. Students never do (see studentView).
const withKey = (q) => ({
  ...publicQuestion(q),
  correct: parse(q.correct),
  spec: parse(q.spec),
  explanation: q.explanation ?? null,
  ...(isStructured(q) ? { choices: parse(q.choices), ...authoredView(structuredFields(q)) } : {}),
})

function mustGetQuestion(id) {
  const q = get('SELECT * FROM questions WHERE id = ?', id)
  if (!q) throw new HttpError(404, 'Question not found.')
  return q
}

// ---- scenarios: a shared story and set of numbers that several questions use ----

const toScenario = (s) => ({ id: s.id, title: s.title, background: s.background, defs: varsOf(s).defs, same: varsOf(s).same })

function sessionScenarios(sessionId) {
  return new Map(all('SELECT * FROM scenarios WHERE session_id = ? ORDER BY position', sessionId).map((s) => [s.id, toScenario(s)]))
}

function insertScenario(sessionId, sc, position) {
  const id = shortId()
  exec(
    'INSERT INTO scenarios (id, session_id, position, title, background, vars) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    sessionId,
    position,
    sc.title,
    sc.background,
    JSON.stringify({ defs: sc.defs, same: !!sc.same })
  )
  return id
}

// Validates one question from the editor form (or the API) and fills in defaults.
// Accounting problems are written as text instead; see syncQuestionsFromText.
function cleanQuestion(body, settings) {
  const kind = body.kind
  if (!['mc', 'numeric', 'text'].includes(kind)) throw new HttpError(400, 'Pick an answer type.')
  const prompt = String(body.prompt ?? '').trim()
  if (!prompt || prompt.length > 4000) throw new HttpError(400, 'Write the question (up to 4000 characters, including any table).')

  let choices = null
  if (kind === 'mc') {
    choices = (Array.isArray(body.choices) ? body.choices : []).map((c) => String(c ?? '').trim()).filter(Boolean)
    if (choices.length < 2 || choices.length > 8 || choices.some((c) => c.length > 300)) {
      throw new HttpError(400, 'Add 2 to 8 answer choices.')
    }
  }

  let correct = null
  const k = body.correct
  if (k != null) {
    if (kind === 'mc') {
      if (!Number.isInteger(k.index) || k.index < 0 || k.index >= choices.length) {
        throw new HttpError(400, 'Mark which choice is correct.')
      }
      correct = { index: k.index }
    } else if (kind === 'numeric') {
      const value = Number(k.value)
      const tolerance = k.tolerance == null ? 0 : Number(k.tolerance)
      if (!Number.isFinite(value) || !Number.isFinite(tolerance) || tolerance < 0) {
        throw new HttpError(400, 'Enter the correct number, and a tolerance of zero or more.')
      }
      correct = { value, tolerance }
    } else {
      const accepted = (Array.isArray(k.accepted) ? k.accepted : []).map((a) => String(a ?? '').trim()).filter(Boolean)
      if (accepted.length === 0 || accepted.length > 50) throw new HttpError(400, 'Enter at least one accepted answer.')
      correct = { accepted }
    }
  }

  const pp = body.points_participation ?? settings.default_points_participation
  const pcWanted = body.points_correct ?? (correct ? settings.default_points_correct : 0)
  if ([pp, pcWanted].some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100000)) {
    throw new HttpError(400, 'Points must be numbers between 0 and 100000.')
  }
  if (!correct && pcWanted > 0) {
    throw new HttpError(400, 'Mark the correct answer, or set the points for a correct answer to 0.')
  }

  let timer = body.timer_seconds ?? null
  if (timer !== null && !(Number.isInteger(timer) && (timer === 0 || (timer >= 5 && timer <= 3600)))) {
    throw new HttpError(400, 'The time limit must be 0 (none) or between 5 and 3600 seconds.')
  }

  const explanation = cleanExplanation(body.explanation)
  const image = body.image_id === undefined || body.image_id === null || body.image_id === '' ? null : String(body.image_id)
  return { kind, prompt, choices, correct, pp, pc: pcWanted, timer, explanation, image }
}

// The note students see after the answer is shown. Optional; plain text.
function cleanExplanation(raw) {
  const text = String(raw ?? '').trim()
  if (text.length > 1000) throw new HttpError(400, 'The explanation can be up to 1000 characters.')
  return text || null
}

const responseCount = (questionId) =>
  get('SELECT COUNT(*) AS n FROM responses WHERE question_id = ?', questionId).n

export function createQuestion(sessionId, body) {
  mustGetSession(sessionId)
  const q = cleanQuestion(body, getSettings())
  const id = shortId()
  tx(() => {
    const { next } = get('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM questions WHERE session_id = ?', sessionId)
    insertQuestion(id, sessionId, next, q)
  })
  return withKey(mustGetQuestion(id))
}

function insertQuestion(id, sessionId, position, q) {
  exec(
    `INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct,
                            points_participation, points_correct, timer_seconds, spec, vars, scenario_id, explanation, image_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    sessionId,
    position,
    q.kind,
    q.prompt,
    q.choices ? JSON.stringify(q.choices) : null,
    q.correct ? JSON.stringify(q.correct) : null,
    q.pp,
    q.pc,
    q.timer,
    q.spec ? JSON.stringify(q.spec) : null,
    q.defs?.length || q.same ? JSON.stringify({ defs: q.defs || [], same: !!q.same }) : null,
    q.scenario_id ?? null,
    q.explanation ?? null,
    imageFor(q.image)
  )
}

// ---------------------------------------------------------------------------
// Pictures shown with a question
// ---------------------------------------------------------------------------

const IMAGE_MAX_BYTES = 2_000_000

// What the file really is, from its first bytes (what the sender says it is can't be trusted). No SVG: it can carry scripts.
function sniffImage(b) {
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif'
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

export function saveImage(bytes) {
  const b = Buffer.from(bytes)
  if (b.length === 0) throw new HttpError(400, 'That file was empty.')
  if (b.length > IMAGE_MAX_BYTES) throw new HttpError(413, 'That picture is too large (2 MB at most).')
  const mime = sniffImage(b)
  if (!mime) throw new HttpError(400, 'Use a PNG, JPEG, GIF, or WebP picture.')
  const id = shortId()
  exec('INSERT INTO images (id, mime, bytes, size, created_at) VALUES (?, ?, ?, ?, ?)', id, mime, b, b.length, clock.now())
  return { id }
}

export function getImage(id) {
  const row = get('SELECT mime, bytes FROM images WHERE id = ?', id)
  if (!row) throw new HttpError(404, 'Picture not found.')
  return { mime: row.mime, bytes: row.bytes }
}

// An id from the text or the form must name a picture that exists here (an id from another copy of the app would show nothing).
function imageFor(id) {
  if (id === null || id === undefined || id === '') return null
  if (!get('SELECT 1 AS x FROM images WHERE id = ?', id)) {
    throw new HttpError(400, `The picture “${id}” isn’t in this app. Upload it again with Add image, or delete the image: line.`)
  }
  return id
}

// Pictures no question uses any more (a question was deleted, or its picture was replaced). A recent upload is given an hour,
// so one that was uploaded but not yet saved with its question isn't swept away.
function purgeUnusedImages() {
  exec(
    'DELETE FROM images WHERE created_at < ? AND id NOT IN (SELECT image_id FROM questions WHERE image_id IS NOT NULL)',
    clock.now() - 3600_000
  )
}

// Changing a question after students have answered it is allowed, within limits:
// stored answers are indexes into the choices, or positions in an entry, account
// or statement, so those can be reworded and re-numbered but not rearranged.
function assertEditable(existing, q) {
  if (responseCount(existing.id) === 0) return
  if (existing.kind !== q.kind) {
    throw new HttpError(409, 'This question already has answers, so its type can’t be changed.')
  }
  if (isStructured(existing) && (parse(existing.choices).length !== q.choices?.length || (parse(existing.spec)?.items?.length ?? 0) !== (q.spec?.items?.length ?? 0))) {
    throw new HttpError(409, 'This question already has answers, so items and options can’t be added or removed. You can reword them.')
  }
  if (q.kind === 'mc' && parse(existing.choices).length !== q.choices.length) {
    throw new HttpError(409, 'This question already has answers, so choices can’t be added or removed. You can reword them.')
  }
  if (isSimKind(q.kind) && structureSignature(q.kind, parse(existing.spec)) !== structureSignature(q.kind, q.spec)) {
    throw new HttpError(
      409,
      'This problem already has answers, so its entries, T-accounts, or blank cells can’t be added or removed. You can change the numbers, wording, and answers.'
    )
  }
}

function applyQuestionUpdate(existing, q, position) {
  const head = `UPDATE questions SET position = ?, kind = ?, prompt = ?, choices = ?, correct = ?,
            points_participation = ?, points_correct = ?, timer_seconds = ?, explanation = ?, image_id = ?`
  const base = [
    position,
    q.kind,
    q.prompt,
    q.choices ? JSON.stringify(q.choices) : null,
    q.correct ? JSON.stringify(q.correct) : null,
    q.pp,
    q.pc,
    q.timer,
    q.explanation ?? null,
    imageFor(q.image),
  ]
  if ('spec' in q) {
    // from the text editor: the whole definition is replaced
    exec(
      `${head}, spec = ?, vars = ?, scenario_id = ? WHERE id = ?`,
      ...base,
      q.spec ? JSON.stringify(q.spec) : null,
      q.defs?.length || q.same ? JSON.stringify({ defs: q.defs || [], same: !!q.same }) : null,
      q.scenario_id ?? null,
      existing.id
    )
  } else {
    // from the simple form: leave any variables, scenario and definition alone
    exec(`${head} WHERE id = ?`, ...base, existing.id)
  }
}

// Everything that decides how an answer is graded. If this changes, answers are re-scored.
function fingerprint(questionId) {
  return JSON.stringify(
    get(
      `SELECT q.kind, q.correct, q.spec, q.vars, q.points_participation, q.points_correct, s.vars AS scenario_vars
       FROM questions q LEFT JOIN scenarios s ON s.id = q.scenario_id WHERE q.id = ?`,
      questionId
    ) ?? null
  )
}

export function updateQuestion(questionId, body) {
  const existing = mustGetQuestion(questionId)
  const q = cleanQuestion(body, getSettings())
  assertEditable(existing, q)
  const before = fingerprint(questionId)
  tx(() => applyQuestionUpdate(existing, q, existing.position))
  if (fingerprint(questionId) !== before) regrade(questionId)
  purgeUnusedImages()
  return withKey(mustGetQuestion(questionId))
}

export function deleteQuestion(questionId) {
  const q = mustGetQuestion(questionId)
  exec('DELETE FROM questions WHERE id = ?', questionId)
  purgeUnusedImages()
  if (q.scenario_id) {
    exec('DELETE FROM scenarios WHERE id = ? AND NOT EXISTS (SELECT 1 FROM questions WHERE scenario_id = ?)', q.scenario_id, q.scenario_id)
  }
}

// Re-scores every stored answer to a question, using each student's own numbers. Runs when
// the key, points, formulas or a scenario's variables change, so fixing a mistake fixes
// everyone's grade.
function regrade(questionId) {
  rankEpoch++
  const q = mustGetQuestion(questionId)
  const scenarios = sessionScenarios(q.session_id)
  tx(() => {
    for (const row of all('SELECT * FROM responses WHERE question_id = ?', questionId)) {
      try {
        const r = openResponse(row)
        const g = gradeResponse(q, renderFor(q, scenarios, r.student_id), JSON.parse(r.answer))
        exec(
          'UPDATE responses SET sealed = ? WHERE id = ?',
          sealResponse(r.run_id, r.question_id, r.student_id, { answer: r.answer, is_correct: g.ok === null ? null : g.ok ? 1 : 0, credit: g.credit, score: g.score, confidence: r.confidence, locked: r.locked }),
          r.id
        )
      } catch {
        /* an answer that no longer fits the question keeps its old score */
      }
    }
  })
}

// ---------------------------------------------------------------------------
// Question text: copy/paste in, edit everything as one block
// ---------------------------------------------------------------------------

export function questionsAsText(sessionId) {
  mustGetSession(sessionId)
  const rows = all('SELECT * FROM questions WHERE session_id = ? ORDER BY position', sessionId)
  return formatQuestions(rows.map(withKey), [...sessionScenarios(sessionId).values()])
}

function parseOrThrow(text) {
  const settings = getSettings()
  const { questions, scenarios, errors } = parseQuestionText(text, {
    participation: settings.default_points_participation,
    correct: settings.default_points_correct,
  })
  if (errors.length) {
    throw new HttpError(
      400,
      `${errors.length} ${errors.length === 1 ? 'problem' : 'problems'} in the question text. Nothing was saved.`,
      errors
    )
  }
  return { questions, scenarios }
}

const toStored = (p, scenarioIds) => ({
  kind: p.kind,
  prompt: p.prompt,
  choices: p.choices,
  correct: p.correct,
  pp: p.points_participation,
  pc: p.points_correct,
  timer: p.timer_seconds,
  explanation: p.explanation ?? null,
  image: p.image ?? null,
  spec: p.spec,
  defs: p.defs,
  same: p.same,
  scenario_id: p.scenario === null || p.scenario === undefined ? null : scenarioIds[p.scenario],
})

// "append": every block becomes a new question at the end.
export function importQuestions(sessionId, text) {
  mustGetSession(sessionId)
  const parsed = parseOrThrow(text)
  if (parsed.questions.length === 0) throw new HttpError(400, 'No questions found in that text.')
  tx(() => {
    let { next: scenarioNext } = get('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM scenarios WHERE session_id = ?', sessionId)
    const scenarioIds = parsed.scenarios.map((sc) => insertScenario(sessionId, sc, scenarioNext++))
    let { next } = get('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM questions WHERE session_id = ?', sessionId)
    for (const p of parsed.questions) insertQuestion(shortId(), sessionId, next++, toStored(p, scenarioIds))
  })
  return { created: parsed.questions.length }
}

// "sync": the text IS the question list. Blocks with an id: line update that
// question; blocks without one are new; questions missing from the text are removed
// (unless students have answered them, in which case nothing is saved).
export function syncQuestionsFromText(sessionId, text) {
  mustGetSession(sessionId)
  const parsed = parseOrThrow(text)
  const existing = new Map(all('SELECT * FROM questions WHERE session_id = ?', sessionId).map((q) => [q.id, q]))
  const existingScenarios = new Map(all('SELECT * FROM scenarios WHERE session_id = ?', sessionId).map((s) => [s.id, s]))

  const seen = new Set()
  for (const p of parsed.questions) {
    if (p.id && existing.has(p.id)) {
      if (seen.has(p.id)) throw new HttpError(400, `Two questions share the same id (${p.id}). Delete one id: line.`)
      seen.add(p.id)
      assertEditable(existing.get(p.id), toStored(p, []))
    }
  }
  const removed = [...existing.values()].filter((q) => !seen.has(q.id))
  const answered = removed.filter((q) => responseCount(q.id) > 0)
  if (answered.length) {
    const nums = answered.map((q) => `“${q.prompt.slice(0, 40)}${q.prompt.length > 40 ? '…' : ''}”`).join(', ')
    throw new HttpError(
      409,
      `These questions have answers and can’t be removed this way: ${nums}. Put them back in the text, or delete them one at a time.`
    )
  }

  const before = new Map([...existing.keys()].map((id) => [id, fingerprint(id)]))
  const result = { created: 0, updated: 0, deleted: removed.length }
  tx(() => {
    // scenarios first, so questions can point at them
    const usedScenarios = new Set()
    const scenarioIds = parsed.scenarios.map((sc, i) => {
      if (sc.id && existingScenarios.has(sc.id) && !usedScenarios.has(sc.id)) {
        usedScenarios.add(sc.id)
        exec(
          'UPDATE scenarios SET title = ?, background = ?, vars = ?, position = ? WHERE id = ?',
          sc.title,
          sc.background,
          JSON.stringify({ defs: sc.defs, same: !!sc.same }),
          i,
          sc.id
        )
        return sc.id
      }
      return insertScenario(sessionId, sc, i)
    })

    for (const q of removed) exec('DELETE FROM questions WHERE id = ?', q.id)
    parsed.questions.forEach((p, i) => {
      const stored = toStored(p, scenarioIds)
      if (p.id && existing.has(p.id)) {
        applyQuestionUpdate(existing.get(p.id), stored, i)
        result.updated++
      } else {
        insertQuestion(shortId(), sessionId, i, stored)
        result.created++
      }
    })
    for (const id of existingScenarios.keys()) {
      if (!usedScenarios.has(id)) exec('DELETE FROM scenarios WHERE id = ?', id)
    }
  })

  // anything whose grading inputs changed (including through its scenario) is re-scored
  for (const [id, was] of before) {
    if (existing.has(id) && !removed.some((q) => q.id === id) && fingerprint(id) !== was) regrade(id)
  }
  purgeUnusedImages()
  return result
}

// ===========================================================================
// Grading an answer
// ===========================================================================

// What ONE student sees for one question, with their own numbers filled in, plus
// everything needed to grade them. The same student always gets the same numbers.
function renderFor(q, scenarios, studentId) {
  const scenario = q.scenario_id ? scenarios.get(q.scenario_id) || null : null
  const v = varsOf(q)
  const spec = parse(q.spec)
  let env = {}
  try {
    env = buildEnv({ id: q.id, defs: v.defs, same: v.same }, scenario, studentId)
  } catch {
    /* a broken definition leaves the question without numbers; grading then fails safely */
  }
  const withVars = v.defs.length > 0 || (scenario && scenario.defs.length > 0)
  let sim = null
  if (isSimKind(q.kind)) {
    try {
      sim = renderSim(q.kind, spec, env)
    } catch {
      sim = null
    }
  }
  return {
    env,
    spec,
    key: parse(q.correct),
    prompt: withVars ? renderText(q.prompt, env) : q.prompt,
    background: scenario ? renderText(scenario.background, env) : null,
    scenarioTitle: scenario ? scenario.title : null,
    sim,
  }
}

// The answer key for one student: formulas worked out from their numbers.
function resolvedKey(q, r) {
  if (isSimKind(q.kind)) return simKey(q.kind, r.spec, r.env)
  if (isStructured(q)) return describeKey(structuredFields(q))
  if (q.kind === 'numeric' && r.key && typeof r.key.value === 'string') {
    return { value: roundCents(evalExpr(r.key.value, r.env)), tolerance: r.key.tolerance }
  }
  return r.key
}

function cleanAnswer(q, answer, spec) {
  const a = answer && typeof answer === 'object' ? answer : {}
  if (isSimKind(q.kind)) {
    try {
      return cleanSimAnswer(q.kind, spec, a)
    } catch (e) {
      if (e instanceof SimError) throw new HttpError(400, e.message)
      throw e
    }
  }
  if (isStructured(q)) {
    try {
      return cleanStructuredAnswer(structuredFields(q), a)
    } catch (e) {
      throw new HttpError(400, e.message)
    }
  }
  if (q.kind === 'mc') {
    const n = (parse(q.choices) || []).length
    if (spec?.multi === true || Array.isArray(parse(q.correct)?.indexes)) {
      const picked = [...new Set(Array.isArray(a.indexes) ? a.indexes : Number.isInteger(a.index) ? [a.index] : [])]
      if (picked.length === 0 || picked.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) {
        throw new HttpError(400, 'Pick at least one of the answer choices.')
      }
      return { indexes: picked.sort((x, y) => x - y) }
    }
    if (!Number.isInteger(a.index) || a.index < 0 || a.index >= n) {
      throw new HttpError(400, 'Pick one of the answer choices.')
    }
    return { index: a.index }
  }
  if (q.kind === 'numeric') {
    const value = typeof a.value === 'number' ? a.value : NaN
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) throw new HttpError(400, 'Enter a number.')
    return { value }
  }
  const text = String(a.text ?? '').replace(/\s+/g, ' ').trim()
  if (!text) throw new HttpError(400, 'Type your answer first.')
  if (text.length > 500) throw new HttpError(400, 'Keep your answer under 500 characters.')
  return { text }
}

// How much of a question was right, from 0 to 1. For "select all that apply" it is the right picks minus the wrong ones,
// out of how many were right (so ticking everything earns nothing). Anything else is all or nothing.
function creditOf(kind, key, answer, multi) {
  if (kind === 'match' || kind === 'sort') return structuredCredit(kind, key, answer)
  if (kind === 'mc') {
    const want = chosenIndexes(key)
    const got = chosenIndexes(answer)
    if (multi || want.length > 1) {
      const right = got.filter((i) => want.includes(i)).length
      return want.length ? Math.max(0, right - (got.length - right)) / want.length : 0
    }
    return got.length === 1 && got[0] === want[0] ? 1 : 0
  }
  return isCorrect(kind, key, answer) ? 1 : 0
}

function isCorrect(kind, key, answer) {
  if (kind === 'numeric') return Math.abs(answer.value - key.value) <= Number(key.tolerance || 0) + 1e-7
  const typed = String(answer.text).toLowerCase()
  return (key.accepted || []).some((a) => String(a).replace(/\s+/g, ' ').trim().toLowerCase() === typed)
}

const round4 = (n) => Math.round(n * 10000) / 10000

// Points for answering, plus points for being correct scaled by how much was right.
// Everyday questions are all or nothing (credit 0 or 1); accounting problems earn partial
// credit. No answer key means nobody is "wrong": is_correct stays null.
function gradeResponse(q, r, answer) {
  let raw = null // the exact fraction right; points are worked out from this, not from the rounded copy that is stored
  let detail = null
  try {
    if (isSimKind(q.kind)) {
      const g = gradeSim(q.kind, r.spec, r.env, answer)
      raw = g.credit
      detail = g.detail
    } else if (r.key) {
      raw = creditOf(q.kind, resolvedKey(q, r), answer, r.spec?.multi === true)
    }
  } catch (e) {
    throw new HttpError(500, 'This question has a problem and can’t be graded. Please tell your instructor.')
  }
  const credit = raw === null ? null : round4(raw)
  const ok = credit === null ? null : credit > 1 - 1e-9
  const score = q.points_participation + (raw ? q.points_correct * raw : 0)
  // in game mode every score is a whole number of points
  return { ok, credit, detail, score: getSettings().game_mode ? Math.round(score) : round4(score) }
}

// ===========================================================================
// Runs
// ===========================================================================

function mustGetRun(id) {
  const r = get(
    `SELECT r.*, sec.name AS section_name, s.title AS session_title, s.mode AS mode
     FROM runs r JOIN sections sec ON sec.id = r.section_id JOIN sessions s ON s.id = r.session_id
     WHERE r.id = ?`,
    id
  )
  if (!r) throw new HttpError(404, 'Class not found.')
  return r
}

const publicRun = (r) => ({
  id: r.id,
  session_id: r.session_id,
  title: r.session_title,
  mode: r.mode,
  section: { id: r.section_id, name: r.section_name },
  status: r.status,
  attendance_open: !!r.attendance_open,
  show_attendance: !!r.show_attendance && !!r.attendance_open,
  started_at: r.started_at,
  ended_at: r.ended_at,
})

export function startRun(sessionId, sectionId) {
  const session = mustGetSession(sessionId)
  const section = get('SELECT * FROM sections WHERE id = ?', sectionId)
  if (!section || section.archived) throw new HttpError(400, 'Choose a section.')
  const clash = get(
    `SELECT r.id, s.title FROM runs r JOIN sessions s ON s.id = r.session_id
     WHERE r.section_id = ? AND r.status = 'live'`,
    sectionId
  )
  if (clash) {
    throw new HttpError(409, `${section.name} already has a class running (“${clash.title}”). End it first.`, {
      run_id: clash.id,
    })
  }
  const id = shortId()
  exec(`INSERT INTO runs (id, session_id, section_id, started_at) VALUES (?, ?, ?, ?)`, id, session.id, sectionId, iso())
  publish(ch.section(sectionId), 'state')
  return publicRun(mustGetRun(id))
}

export function updateRun(runId, patch) {
  const r = mustGetRun(runId)
  tx(() => {
    if (patch.status === 'ended' && r.status === 'live') {
      exec(
        `UPDATE run_questions SET status = 'closed', closed_at = ? WHERE run_id = ? AND status = 'open'`,
        iso(),
        runId
      )
      exec(`UPDATE runs SET status = 'ended', attendance_open = 0, ended_at = ? WHERE id = ?`, iso(), runId)
    } else if (typeof patch.attendance_open === 'boolean') {
      if (patch.attendance_open && r.status !== 'live') throw new HttpError(409, 'This class has ended.')
      // Opening attendance puts the check-in code on the big screen; closing it takes it down.
      exec('UPDATE runs SET attendance_open = ?, show_attendance = ? WHERE id = ?', patch.attendance_open ? 1 : 0, patch.attendance_open ? 1 : 0, runId)
    }
    if (typeof patch.show_attendance === 'boolean') {
      if (patch.show_attendance && !get('SELECT attendance_open AS o FROM runs WHERE id = ?', runId).o) {
        throw new HttpError(409, 'Open attendance first.')
      }
      exec('UPDATE runs SET show_attendance = ? WHERE id = ?', patch.show_attendance ? 1 : 0, runId)
    }
    if (patch.focus_question_id !== undefined) {
      const fq = patch.focus_question_id
      if (fq !== null && !get('SELECT 1 AS x FROM questions WHERE id = ? AND session_id = ?', fq, r.session_id)) {
        throw new HttpError(400, 'That question is not in this session.')
      }
      exec('UPDATE runs SET focus_question_id = ?, show_attendance = CASE WHEN ? IS NULL THEN show_attendance ELSE 0 END WHERE id = ?', fq, fq, runId)
    }
  })
  publish(ch.run(runId), 'state')
  if (patch.status === 'ended') publish(ch.section(r.section_id), 'state')
  // When a class ends, its attendance and participation go to Canvas (in the background; a Canvas problem never holds up ending a class).
  if (patch.status === 'ended' && r.status === 'live') scheduleCanvasSync(r.section_id)
}

export function deleteRun(runId) {
  const r = mustGetRun(runId)
  exec('DELETE FROM runs WHERE id = ?', runId)
  publish(ch.section(r.section_id), 'state')
}

// --- timers ---------------------------------------------------------------

// Closes any question whose timer has run out. Called before every read and
// every answer, so correctness never depends on a background timer surviving.
function expireDue(runId) {
  const cutoff = clock.now() - GRACE_MS
  const due = get(
    `SELECT COUNT(*) AS n FROM run_questions
     WHERE run_id = ? AND status = 'open' AND closes_at IS NOT NULL AND closes_at <= ?`,
    runId,
    cutoff
  ).n
  if (!due) return false
  exec(
    `UPDATE run_questions SET status = 'closed', closed_at = ?
     WHERE run_id = ? AND status = 'open' AND closes_at IS NOT NULL AND closes_at <= ?`,
    iso(),
    runId,
    cutoff
  )
  publish(ch.run(runId), 'state')
  return true
}

// Best-effort push when a timer ends; reads above are what guarantee correctness.
function scheduleExpiry(runId, closesAt) {
  if (!closesAt) return
  const wait = Math.max(0, closesAt - clock.now()) + GRACE_MS + 100
  const t = setTimeout(() => {
    try {
      expireDue(runId)
    } catch {
      /* the database may have been closed */
    }
  }, wait)
  t.unref?.()
}

// --- opening, closing, revealing -------------------------------------------

export function openQuestions(runId, questionIds, { seconds } = {}) {
  expireDue(runId)
  const r = mustGetRun(runId)
  if (r.status !== 'live') throw new HttpError(409, 'This class has ended.')
  const settings = getSettings()
  const all_ = all('SELECT * FROM questions WHERE session_id = ? ORDER BY position', r.session_id)
  if (all_.length === 0) throw new HttpError(409, 'Add some questions first.')

  let ids = questionIds
  if (r.mode === 'quiz') ids = all_.map((q) => q.id) // a quiz always opens every question together
  if (!Array.isArray(ids) || ids.length === 0) throw new HttpError(400, 'Choose a question to open.')
  if (r.mode === 'live' && ids.length !== 1) throw new HttpError(400, 'Open one question at a time.')
  const byId = new Map(all_.map((q) => [q.id, q]))
  if (ids.some((id) => !byId.has(id))) throw new HttpError(400, 'That question is not in this session.')
  if (seconds !== undefined && !(Number.isInteger(seconds) && (seconds === 0 || (seconds >= 5 && seconds <= 14400)))) {
    throw new HttpError(400, 'The time limit must be 0 (none) or between 5 seconds and 4 hours.')
  }

  const t = clock.now()
  let closesAtForSchedule = null
  tx(() => {
    if (r.mode === 'live') {
      exec(
        `UPDATE run_questions SET status = 'closed', closed_at = ?
         WHERE run_id = ? AND status = 'open' AND question_id <> ?`,
        iso(t),
        runId,
        ids[0]
      )
    }
    // A quiz has ONE timer for the whole thing: the default for each question, added up.
    const quizSeconds =
      seconds ?? all_.reduce((sum, q) => sum + (q.timer_seconds ?? settings.default_timer_seconds), 0)
    for (const id of ids) {
      const q = byId.get(id)
      const secs = r.mode === 'quiz' ? quizSeconds : (seconds ?? q.timer_seconds ?? settings.default_timer_seconds)
      const closesAt = secs > 0 ? t + secs * 1000 : null
      closesAtForSchedule = closesAt
      exec(
        `INSERT INTO run_questions (run_id, question_id, status, opened_at, closes_at)
         VALUES (?, ?, 'open', ?, ?)
         ON CONFLICT (run_id, question_id) DO UPDATE SET
           status = 'open', opened_at = excluded.opened_at,
           closed_at = NULL, closes_at = excluded.closes_at, reveal = 0, show_results = 0`,
        runId,
        id,
        iso(t),
        closesAt
      )
    }
    exec('UPDATE runs SET focus_question_id = ?, show_attendance = 0 WHERE id = ?', r.mode === 'live' ? ids[0] : null, runId)
  })
  scheduleExpiry(runId, closesAtForSchedule)
  publish(ch.run(runId), 'state')
}

export function closeQuestions(runId, questionIds) {
  mustGetRun(runId)
  const t = iso()
  if (Array.isArray(questionIds) && questionIds.length) {
    for (const id of questionIds) {
      exec(`UPDATE run_questions SET status = 'closed', closed_at = ? WHERE run_id = ? AND question_id = ? AND status = 'open'`, t, runId, id)
    }
  } else {
    exec(`UPDATE run_questions SET status = 'closed', closed_at = ? WHERE run_id = ? AND status = 'open'`, t, runId)
  }
  publish(ch.run(runId), 'state')
}

// reveal: students see the correct answer. show_results: the projector shows the chart.
export function setQuestionDisplay(runId, questionId, patch) {
  expireDue(runId)
  const r = mustGetRun(runId)
  const rq = get('SELECT * FROM run_questions WHERE run_id = ? AND question_id = ?', runId, questionId)
  if (!rq || rq.status === 'pending') throw new HttpError(409, 'That question has not been asked yet.')

  if (typeof patch.reveal === 'boolean') {
    if (patch.reveal && rq.status !== 'closed') throw new HttpError(409, 'Close the question before showing the answer.')
    exec('UPDATE run_questions SET reveal = ? WHERE run_id = ? AND question_id = ?', patch.reveal ? 1 : 0, runId, questionId)
  }
  if (typeof patch.show_results === 'boolean') {
    exec('UPDATE run_questions SET show_results = ? WHERE run_id = ? AND question_id = ?', patch.show_results ? 1 : 0, runId, questionId)
  }
  if (patch.extend_seconds !== undefined) {
    const n = patch.extend_seconds
    if (!Number.isInteger(n) || n < 5 || n > 3600) throw new HttpError(400, 'Add between 5 and 3600 seconds.')
    if (rq.status !== 'open') throw new HttpError(409, 'Only an open question can be extended.')
    const base = rq.closes_at ?? clock.now()
    const next = Math.max(base, clock.now()) + n * 1000
    // In a quiz every question shares one deadline, so extend them together.
    if (r.mode === 'quiz') {
      exec(`UPDATE run_questions SET closes_at = ? WHERE run_id = ? AND status = 'open'`, next, runId)
    } else {
      exec('UPDATE run_questions SET closes_at = ? WHERE run_id = ? AND question_id = ?', next, runId, questionId)
    }
    scheduleExpiry(runId, next)
  }
  if (patch.focus === true) exec('UPDATE runs SET focus_question_id = ?, show_attendance = 0 WHERE id = ?', questionId, runId)
  publish(ch.run(runId), 'state')
}

// Quiz review: show or hide every closed question's answer at once.
export function setRevealAll(runId, reveal) {
  expireDue(runId)
  mustGetRun(runId)
  exec(`UPDATE run_questions SET reveal = ? WHERE run_id = ? AND status = 'closed'`, reveal ? 1 : 0, runId)
  publish(ch.run(runId), 'state')
}

// ===========================================================================
// Answers and attendance (students)
// ===========================================================================

// Students may only take part in a class for a section they belong to.
function assertAccess(user, r) {
  if (user.role === 'instructor') return
  if (!get('SELECT 1 AS x FROM user_sections WHERE user_id = ? AND section_id = ?', user.id, r.section_id)) {
    throw new HttpError(403, 'This class is for another section. You can change your section in Settings.')
  }
}

export function submitAnswers(user, runId, answers, revs = {}, confidences = {}, locks = {}) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new HttpError(400, 'No answers were sent.')
  }
  const entries = Object.entries(answers)
  if (entries.length === 0 || entries.length > 200) throw new HttpError(400, 'No answers were sent.')

  expireDue(runId)
  const r = mustGetRun(runId)
  assertAccess(user, r)
  if (r.status !== 'live') throw new HttpError(409, 'This class has ended.')
  if (needsVibe(user, runId)) throw new HttpError(409, 'Answer the quick vibe check first.')
  const scenarios = sessionScenarios(r.session_id)

  const results = {}
  const errors = {}
  tx(() => {
    for (const [qid, raw] of entries) {
      try {
        const q = get(
          `SELECT q.*, rq.status AS run_status FROM questions q
           JOIN run_questions rq ON rq.question_id = q.id AND rq.run_id = ?
           WHERE q.id = ? AND q.session_id = ?`,
          runId,
          qid,
          r.session_id
        )
        if (!q || q.run_status === 'pending') throw new HttpError(409, 'That question is not open.')
        if (q.run_status !== 'open') throw new HttpError(409, 'Time’s up: this question is closed.')
        const rendered = renderFor(q, scenarios, user.id)
        const answer = cleanAnswer(q, raw, rendered.spec)
        const g = gradeResponse(q, rendered, answer)
        const submittedAt = iso()
        // A locked-in answer can't be changed (how sure they are of it still can), and locking needs an answer to lock.
        const prior = get('SELECT * FROM responses WHERE run_id = ? AND question_id = ? AND student_id = ?', runId, qid, user.id)
        const before = prior ? openResponse(prior) : null
        const unlocking = locks?.[qid] === false
        if (before?.locked && !unlocking && JSON.stringify(parse(before.answer)) !== JSON.stringify(answer)) {
          throw new HttpError(409, 'You locked in your answer, so it can’t be changed.')
        }
        const locked = unlocking ? false : Boolean(before?.locked || locks?.[qid] === true)
        // The phone's revision number, unless it's missing or from the future (a wrong clock must
        // not be able to lock a student out of changing their answer later).
        const nowMs = clock.now()
        const storedRev = get(
          'SELECT rev FROM responses WHERE run_id = ? AND question_id = ? AND student_id = ?',
          runId,
          qid,
          user.id
        )?.rev ?? 0
        // With no revision from the phone, this request is simply the newest thing the server has seen.
        let rev = Number.isFinite(revs?.[qid]) ? Math.floor(revs[qid]) : Math.max(nowMs, storedRev + 1)
        if (rev > nowMs + 600_000 || rev < 0) rev = Math.max(nowMs, storedRev + 1)
        // The readable columns stay empty: the answer and how it was marked are sealed together.
        const sealed = sealResponse(runId, qid, user.id, {
          answer: JSON.stringify(answer),
          is_correct: g.ok === null ? null : g.ok ? 1 : 0,
          credit: g.credit,
          score: g.score,
          confidence: confidences?.[qid] === 'got' || confidences?.[qid] === 'lost' ? confidences[qid] : null,
          locked,
        })
        const wrote = exec(
          `INSERT INTO responses (id, run_id, session_id, question_id, student_id, answer, is_correct, credit, score, submitted_at, rev, sealed)
           VALUES (?, ?, ?, ?, ?, '', NULL, NULL, 0, ?, ?, ?)
           ON CONFLICT (run_id, question_id, student_id) DO UPDATE SET
             sealed = excluded.sealed, submitted_at = excluded.submitted_at, rev = excluded.rev
           WHERE responses.rev IS NULL OR excluded.rev > responses.rev`,
          crypto.randomUUID(),
          runId,
          r.session_id,
          qid,
          user.id,
          submittedAt,
          rev,
          sealed
        )
        if (wrote.changes === 0) {
          // An answer from a newer moment is already saved (this one was delayed on the way).
          // Not an error: tell the phone what is actually stored.
          const kept = openResponse(get('SELECT * FROM responses WHERE run_id = ? AND question_id = ? AND student_id = ?', runId, qid, user.id))
          results[qid] = {
            answer: parse(kept.answer),
            is_correct: kept.is_correct == null ? null : !!kept.is_correct,
            credit: kept.credit,
            score: kept.score,
            submitted_at: kept.submitted_at,
            confidence: kept.confidence ?? null,
            locked: kept.locked,
            stale: true,
          }
        } else {
          results[qid] = { answer, is_correct: g.ok, credit: g.credit, score: g.score, submitted_at: submittedAt, rev, locked, confidence: confidences?.[qid] === 'got' || confidences?.[qid] === 'lost' ? confidences[qid] : null }
        }
      } catch (e) {
        if (!(e instanceof HttpError)) throw e
        errors[qid] = e.message
      }
    }
  })
  if (Object.keys(results).length) publish(ch.run(runId), 'activity')
  return { results, errors }
}

const sameCode = (a, b) => {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

const ATTENDANCE_SLACK_MS = 4000

function attendanceTiming() {
  const s = getSettings()
  return { rotate: s.attendance_rotate_seconds * 1000, grace: s.attendance_grace_seconds * 1000 }
}

export function rotateAttendanceCode(runId) {
  const r = mustGetRun(runId)
  if (r.status !== 'live') throw new HttpError(409, 'This class has ended.')
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  exec('UPDATE runs SET att_prev_code = att_code, att_code = ?, att_rotated_at = ? WHERE id = ?', code, clock.now(), runId)
  return code
}

// What the check-in code is right now and when it was made, for the instructor's own screens (the control panel shows what
// the projector shows). Nothing here changes the code.
export function currentAttendanceCode(runId) {
  const r = mustGetRun(runId)
  return { code: r.att_code ?? null, rotated_at: r.att_rotated_at ?? null, open: Boolean(r.attendance_open), ...attendanceWindow() }
}

// How the projector and students should talk about the timing.
export function attendanceWindow() {
  const s = getSettings()
  return { rotate_seconds: s.attendance_rotate_seconds, grace_seconds: s.attendance_grace_seconds }
}

// The current code works until the next one is due (plus a few seconds of slack for a slow
// timer). The previous code keeps working for the grace period so someone mid-typing isn't
// penalised. If the projector tab stops rotating, the current code expires within seconds
// instead of staying good for a minute.
export function checkIn(user, runId, codeRaw) {
  const r = mustGetRun(runId)
  assertAccess(user, r)
  if (r.status !== 'live') throw new HttpError(409, 'This class is not live.')
  if (!r.attendance_open) throw new HttpError(409, 'Attendance is not open right now.')
  if (!hit(`checkin:${user.id}`, 10, 60_000)) {
    throw new HttpError(429, 'Too many tries. Wait a minute, then try again.')
  }
  const typed = String(codeRaw ?? '').trim()
  const age = clock.now() - (r.att_rotated_at ?? 0)
  const t = attendanceTiming()
  const ok =
    /^\d{6}$/.test(typed) &&
    ((r.att_code && sameCode(r.att_code, typed) && age < t.rotate + ATTENDANCE_SLACK_MS) ||
      (r.att_prev_code && sameCode(r.att_prev_code, typed) && age < t.grace))
  if (!ok) throw new HttpError(400, 'That code is wrong or has expired. Check the screen and try again.')

  exec('INSERT OR IGNORE INTO attendance (run_id, student_id, checked_in_at) VALUES (?, ?, ?)', runId, user.id, iso())
  publish(ch.run(runId), 'activity')
  return get('SELECT checked_in_at FROM attendance WHERE run_id = ? AND student_id = ?', runId, user.id).checked_in_at
}

// ===========================================================================
// What a student may see
// ===========================================================================

// Questions with this run's state merged in. Questions not yet asked are "pending".
const RUN_QUESTIONS_SQL = `
  SELECT q.*, COALESCE(rq.status, 'pending') AS status, COALESCE(rq.reveal, 0) AS reveal,
         COALESCE(rq.show_results, 0) AS show_results, rq.opened_at, rq.closed_at, rq.closes_at
  FROM questions q
  LEFT JOIN run_questions rq ON rq.question_id = q.id AND rq.run_id = ?
  WHERE q.session_id = ?
  ORDER BY q.position`

const runState = (row) => ({
  status: row.status,
  reveal: !!row.reveal,
  show_results: !!row.show_results,
  opened_at: row.opened_at,
  closed_at: row.closed_at,
  closes_at: row.closes_at,
})

export function myClasses(user) {
  const rows =
    user.role === 'instructor'
      ? all(
          `SELECT r.*, sec.name AS section_name, s.title AS session_title, s.mode AS mode
           FROM runs r JOIN sections sec ON sec.id = r.section_id JOIN sessions s ON s.id = r.session_id
           WHERE r.status = 'live' ORDER BY r.started_at DESC`
        )
      : all(
          `SELECT r.*, sec.name AS section_name, s.title AS session_title, s.mode AS mode
           FROM runs r JOIN sections sec ON sec.id = r.section_id JOIN sessions s ON s.id = r.session_id
           JOIN user_sections us ON us.section_id = r.section_id AND us.user_id = ?
           WHERE r.status = 'live' ORDER BY r.started_at DESC`,
          user.id
        )
  return rows.map(publicRun)
}

export function studentState(user, runId) {
  expireDue(runId)
  const r = mustGetRun(runId)
  assertAccess(user, r)
  const scenarios = sessionScenarios(r.session_id)

  // Questions that haven't been asked don't exist as far as students are concerned,
  // and no question carries its key.
  const rows = all(RUN_QUESTIONS_SQL, runId, r.session_id).filter((q) => q.status !== 'pending')
  const rendered = new Map(rows.map((q) => [q.id, renderFor(q, scenarios, user.id)]))

  const questions = rows.map((q) => {
    const rr = rendered.get(q.id)
    const { defs, same, scenario_id, ...visible } = publicQuestion(q)
    return {
      ...visible,
      ...(isStructured(q) ? studentView(structuredFields(q), user.id) : {}), // in an order of their own
      prompt: rr.prompt, // with this student's own numbers filled in
      background: rr.background,
      scenario_title: rr.scenarioTitle,
      sim: rr.sim,
      ...runState(q),
    }
  })

  const responses = {}
  for (const x of all('SELECT * FROM responses WHERE run_id = ? AND student_id = ?', runId, user.id).map(openResponse)) {
    responses[x.question_id] = {
      question_id: x.question_id,
      answer: parse(x.answer),
      is_correct: x.is_correct == null ? null : !!x.is_correct,
      credit: x.credit,
      score: x.score,
      confidence: x.confidence ?? null,
      locked: Boolean(x.locked),
      submitted_at: x.submitted_at,
    }
  }

  // Keys (worked out from THIS student's numbers) appear only for questions that are
  // closed AND revealed. For accounting problems, so does a line-by-line review.
  const keys = {}
  const reviews = {}
  for (const q of rows) {
    if (!(q.status === 'closed' && q.reveal && q.correct)) continue
    const rr = rendered.get(q.id)
    try {
      keys[q.id] = resolvedKey(q, rr)
      if (isSimKind(q.kind) && responses[q.id]) reviews[q.id] = gradeSim(q.kind, rr.spec, rr.env, responses[q.id].answer).detail
    } catch {
      /* a problem that can't be worked out is shown without its key */
    }
  }

  // The instructor's explanation arrives with the answer, never before it.
  const explanations = {}
  for (const q of rows) if (q.status === 'closed' && q.reveal && q.explanation) explanations[q.id] = q.explanation

  const needsChart = rows.some((q) => q.kind === 'journal')
  const names = rows.flatMap((q) => specAccountNames(q.kind, rendered.get(q.id).spec))
  return {
    now: clock.now(),
    run: publicRun(r),
    questions,
    responses,
    keys,
    reviews,
    explanations,
    vibe_required: needsVibe(user, runId),
    rank: getSettings().show_rank ? rankFor(runId, user.id) : null,
    wall_enabled: !!getSettings().wall_enabled,
    wall: getSettings().wall_enabled ? wallFor(runId, user.id) : [],
    chart: needsChart ? groupChart(buildChart(getSettings().extra_accounts, names)) : null,
    attendance_window: attendanceWindow(),
    checkedInAt: get('SELECT checked_in_at FROM attendance WHERE run_id = ? AND student_id = ?', runId, user.id)?.checked_in_at ?? null,
  }
}

// ===========================================================================
// What an instructor sees
// ===========================================================================

function runSummary(r) {
  const attendance = get('SELECT COUNT(*) AS n FROM attendance WHERE run_id = ?', r.id).n
  const enrolled = get('SELECT COUNT(*) AS n FROM user_sections WHERE section_id = ?', r.section_id).n
  const students = get('SELECT COUNT(DISTINCT student_id) AS n FROM responses WHERE run_id = ?', r.id).n
  const counts = {}
  for (const x of all('SELECT question_id, COUNT(*) AS n FROM responses WHERE run_id = ? GROUP BY question_id', r.id)) {
    counts[x.question_id] = x.n
  }
  return { attendance, enrolled, students_answered: students, counts }
}

export function sessionEditorState(sessionId) {
  const session = mustGetSession(sessionId)
  const counts = {}
  for (const x of all('SELECT question_id, COUNT(*) AS n FROM responses WHERE session_id = ? GROUP BY question_id', sessionId)) {
    counts[x.question_id] = x.n
  }
  const rows = all('SELECT * FROM questions WHERE session_id = ? ORDER BY position', sessionId)
  const questions = rows.map((q) => ({ ...withKey(q), answer_count: counts[q.id] || 0 }))
  const runs = all(
    `SELECT r.id, r.status, r.started_at, r.ended_at, sec.name AS section_name,
            (SELECT COUNT(*) FROM attendance a WHERE a.run_id = r.id) AS attendance
     FROM runs r JOIN sections sec ON sec.id = r.section_id WHERE r.session_id = ? ORDER BY r.started_at DESC`,
    sessionId
  )
  const settings = getSettings()
  const names = rows.flatMap((q) => specAccountNames(q.kind, parse(q.spec)))
  return {
    session: publicSession(session),
    questions,
    scenarios: [...sessionScenarios(sessionId).values()],
    runs,
    sections: listSections(),
    settings,
    chart: groupChart(buildChart(settings.extra_accounts, names)),
  }
}

// Questions as the instructor sees them in a class: with example numbers filled in.
function exampleQuestions(r, rows) {
  const scenarios = sessionScenarios(r.session_id)
  return rows.map((q) => {
    const rr = renderFor(q, scenarios, `example:${r.id}`)
    return { q, rr }
  })
}

export function controlState(runId) {
  expireDue(runId)
  const r = mustGetRun(runId)
  const rows = all(RUN_QUESTIONS_SQL, runId, r.session_id)
  return {
    now: clock.now(),
    run: { ...publicRun(r), focus_question_id: r.focus_question_id },
    questions: exampleQuestions(r, rows).map(({ q, rr }) => ({
      ...withKey(q),
      prompt: rr.prompt,
      scenario_title: rr.scenarioTitle,
      ...runState(q),
    })),
    summary: runSummary(r),
    settings: getSettings(),
    wall: getSettings().wall_enabled ? wallFor(runId, null, { instructor: true }) : [],
    vibes: vibesFor(runId),
  }
}

export function questionResults(runId, questionId) {
  const q = mustGetQuestion(questionId)
  // Answers and marks are sealed in the database, so they are counted here rather than in SQL.
  const everyRow = all('SELECT * FROM responses WHERE run_id = ? AND question_id = ?', runId, questionId).map(openResponse)
  // Responses the instructor has hidden (off-topic, say) are left out of everything shown, but still count as answered.
  const rows = everyRow.filter((x) => !x.hidden)
  const total = everyRow.length
  const correct = rows.reduce((n, x) => n + (x.is_correct ? 1 : 0), 0)
  const confidence = { got: everyRow.filter((x) => x.confidence === 'got').length, lost: everyRow.filter((x) => x.confidence === 'lost').length }
  const results = { total, correct, confidence, by_choice: {}, top: [] }
  // Accounting problems, and number questions whose answer is a formula (so every student's
  // right answer differs): count how many got it all, some of it, or none of it.
  if (isSimKind(q.kind) || (q.kind === 'numeric' && typeof parse(q.correct)?.value === 'string')) {
    const credits = rows.map((x) => x.credit)
    const full = credits.filter((c) => c > 0.999999).length
    const partial = credits.filter((c) => c > 0 && c <= 0.999999).length
    const none = credits.filter((c) => c === 0).length
    const known = credits.filter((c) => c != null)
    const avg = known.length ? known.reduce((a, c) => a + c, 0) / known.length : 0
    return { ...results, correct: full, full, partial, none, avg }
  }
  if (isStructured(q)) {
    // for each item (or each place in the order): how many students got it right
    return { ...results, correct: rows.filter((x) => x.is_correct).length, parts: partsOf(structuredFields(q), rows.map((x) => parse(x.answer))), partsTotal: rows.length }
  }
  if (q.kind === 'mc') {
    for (const x of rows) {
      for (const i of chosenIndexes(parse(x.answer))) results.by_choice[String(i)] = (results.by_choice[String(i)] || 0) + 1
    }
  } else {
    // The most common answers: for accounting, the popular WRONG answers are the teaching moment.
    const counts = new Map()
    for (const x of rows) {
      const a = parse(x.answer)
      const key = q.kind === 'numeric' ? a?.value : typeof a?.text === 'string' ? a.text.toLowerCase() : null
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    results.top = [...counts]
      .map(([answer, n]) => ({ answer, n }))
      .sort((p, r) => r.n - p.n || (p.answer < r.answer ? -1 : p.answer > r.answer ? 1 : 0))
      .slice(0, 10)
    // An open response (no right answer): everything typed, anonymously, and a word cloud of it
    if (q.kind === 'text' && !parse(q.correct)) {
      results.open = {
        words: wordCounts(rows.map((x) => parse(x.answer)?.text || '')),
        items: everyRow.slice(0, 300).map((x) => ({ id: x.id, text: parse(x.answer)?.text || '', hidden: !!x.hidden })),
      }
    }
  }
  return results
}

const STOP = new Set('the and for are but not you all can had her was one our out has have this that with from they will been were what when your which their there about would these those then than them into some such very also just more most only over said does how why who its it\'s i\'m dont don\'t too'.split(' '))

// The words people typed, most common first, ignoring tiny and filler words, for a word cloud.
export function wordCounts(texts, limit = 40) {
  const counts = new Map()
  for (const t of texts) {
    for (const w of String(t).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []) {
      const word = w.replace(/^['’-]+|['’-]+$/g, '')
      if (word.length < 3 || STOP.has(word)) continue
      counts.set(word, (counts.get(word) || 0) + 1)
    }
  }
  return [...counts].map(([word, n]) => ({ word, n })).sort((a, b) => b.n - a.n || (a.word < b.word ? -1 : 1)).slice(0, limit)
}

// Hide or show one student's open response to the class (the student still counts as having answered).
export function setResponseHidden(runId, responseId, hidden) {
  const row = get('SELECT id FROM responses WHERE id = ? AND run_id = ?', responseId, runId)
  if (!row) throw new HttpError(404, 'That response was not found.')
  exec('UPDATE responses SET hidden = ? WHERE id = ?', hidden ? 1 : 0, responseId)
  publish(ch.run(runId), 'state')
}

// ===========================================================================
// A student's private rank
// ===========================================================================
//
// Only questions whose answers have been shown count (the same rule as "My record"), because a rank that
// moved before then would give away who got what right. It is sent to the student it belongs to and nobody else.

const rankCache = new Map()
let rankEpoch = 0 // bumped when a regrade rewrites marks without changing any of the counts above

function rankTable(runId) {
  // Working out everyone's points means opening every answer in the class, so it is remembered until something that
  // could change it does: an answer arrives, a question closes, or an answer is shown. (Two cheap counts tell us.)
  const a = get(`SELECT COUNT(*) AS n, COALESCE(SUM(reveal), 0) AS shown, COALESCE(SUM(status = 'closed'), 0) AS closed FROM run_questions WHERE run_id = ?`, runId)
  const b = get(`SELECT COUNT(*) AS n, COALESCE(MAX(submitted_at), '') AS latest FROM responses WHERE run_id = ?`, runId)
  const signature = `${a.n}|${a.shown}|${a.closed}|${b.n}|${b.latest}|${rankEpoch}`
  const cached = rankCache.get(runId)
  if (cached && cached.signature === signature) return cached.table
  const closed = all(
    `SELECT q.id, q.points_participation + q.points_correct AS possible, q.points_correct, q.correct, rq.reveal
     FROM questions q JOIN run_questions rq ON rq.question_id = q.id AND rq.run_id = ? WHERE rq.status = 'closed'`,
    runId
  )
  const released = new Map(closed.filter((q) => q.reveal || !(q.correct && q.points_correct > 0)).map((q) => [q.id, q]))
  const points = new Map()
  if (released.size) {
    for (const x of all('SELECT * FROM responses WHERE run_id = ?', runId).map(openResponse)) {
      if (released.has(x.question_id)) points.set(x.student_id, (points.get(x.student_id) ?? 0) + x.score)
    }
  }
  // a rank means something only once at least one answer that can be right or wrong has been shown
  const graded = [...released.values()].filter((q) => q.correct && q.points_correct > 0).length
  const table = { points, possible: [...released.values()].reduce((sum, q) => sum + q.possible, 0), released: released.size, graded }
  rankCache.set(runId, { signature, table })
  return table
}

// Where this student stands in this class, or null when there is nothing fair to say yet.
export function rankFor(runId, userId) {
  const t = rankTable(runId)
  if (t.graded === 0 || t.points.size < 3 || !t.points.has(userId)) return null
  const mine = t.points.get(userId)
  let ahead = 0
  for (const v of t.points.values()) if (v > mine + 1e-9) ahead++
  const values = [...t.points.values()]
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const at = (v) => (hi === lo ? 0.5 : round2((v - lo) / (hi - lo))) // 0 = furthest back, 1 = out in front
  return { place: ahead + 1, of: t.points.size, points: round2(mine), possible: round2(t.possible), me: at(mine), spread: values.map(at).sort((a, b) => a - b) }
}

// ===========================================================================
// The question wall: students ask anonymously, others upvote, the instructor answers the best ones
// ===========================================================================
//
// Nobody is shown who wrote a question, not even the instructor. The author's id is kept only to stop one
// person voting twice or flooding the wall, and what they wrote is sealed like their answers.

const WALL_MAX = 280

function wallRows(runId) {
  return all(
    `SELECT p.*, (SELECT COUNT(*) FROM wall_votes v WHERE v.post_id = p.id) AS votes FROM wall_posts p WHERE p.run_id = ?`,
    runId
  ).map((p) => ({ ...p, text: cipher().unseal(p.sealed, `wall:${p.id}`).text }))
}

// The wall as one person sees it: pinned first, then unanswered by votes, then answered. Students never see hidden ones.
export function wallFor(runId, viewerId, { instructor = false } = {}) {
  const mine = new Set(viewerId ? all('SELECT post_id FROM wall_votes WHERE student_id = ?', viewerId).map((v) => v.post_id) : [])
  const list = wallRows(runId)
    .filter((p) => instructor || !p.hidden)
    .map((p) => ({
      id: p.id,
      text: p.text,
      votes: p.votes,
      voted: mine.has(p.id),
      mine: p.student_id === viewerId,
      answered: !!p.answered,
      pinned: !!p.pinned,
      ...(instructor ? { hidden: !!p.hidden } : {}),
      created_at: p.created_at,
    }))
  list.sort((a, b) => b.pinned - a.pinned || a.answered - b.answered || b.votes - a.votes || a.created_at - b.created_at)
  return instructor ? list : list.slice(0, 60)
}

function wallRun(user, runId, { needsLive = true } = {}) {
  const r = mustGetRun(runId)
  assertAccess(user, r)
  if (!getSettings().wall_enabled) throw new HttpError(403, 'The question wall is turned off for this class.')
  if (needsLive && r.status !== 'live') throw new HttpError(409, 'This class has ended.')
  return r
}

export function wallPost(user, runId, raw) {
  wallRun(user, runId)
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) throw new HttpError(400, 'Type your question first.')
  if (text.length > WALL_MAX) throw new HttpError(400, `Keep it under ${WALL_MAX} characters.`)
  if (!hit(`wall:${user.id}`, 5, 60_000)) throw new HttpError(429, 'Slow down a little. A few questions a minute is plenty.')
  if (get('SELECT COUNT(*) AS n FROM wall_posts WHERE run_id = ? AND student_id = ?', runId, user.id).n >= 20) {
    throw new HttpError(429, 'You’ve asked a lot of questions in this class. Try upvoting a similar one instead.')
  }
  const id = crypto.randomUUID()
  exec('INSERT INTO wall_posts (id, run_id, student_id, sealed, created_at) VALUES (?, ?, ?, ?, ?)', id, runId, user.id, cipher().seal({ text }, `wall:${id}`), clock.now())
  publish(ch.run(runId), 'state')
  return { id }
}

// Toggles this person's vote on a question (one vote each, never on a hidden one).
export function wallVote(user, runId, postId) {
  wallRun(user, runId)
  const post = get('SELECT * FROM wall_posts WHERE id = ? AND run_id = ?', postId, runId)
  if (!post || post.hidden) throw new HttpError(404, 'That question is no longer on the wall.')
  const had = get('SELECT 1 AS x FROM wall_votes WHERE post_id = ? AND student_id = ?', postId, user.id)
  if (had) exec('DELETE FROM wall_votes WHERE post_id = ? AND student_id = ?', postId, user.id)
  else exec('INSERT INTO wall_votes (post_id, student_id) VALUES (?, ?)', postId, user.id)
  publish(ch.run(runId), 'state')
  return { voted: !had }
}

export function wallWithdraw(user, runId, postId) {
  wallRun(user, runId, { needsLive: false })
  const changed = exec('DELETE FROM wall_posts WHERE id = ? AND run_id = ? AND student_id = ?', postId, runId, user.id)
  if (changed.changes === 0) throw new HttpError(404, 'You can only take down your own question.')
  publish(ch.run(runId), 'state')
}

export function wallModerate(runId, postId, patch) {
  mustGetRun(runId)
  const post = get('SELECT id FROM wall_posts WHERE id = ? AND run_id = ?', postId, runId)
  if (!post) throw new HttpError(404, 'That question was not found.')
  for (const key of ['hidden', 'answered', 'pinned']) {
    if (patch[key] === undefined) continue
    if (typeof patch[key] !== 'boolean') throw new HttpError(400, `${key} is true or false.`)
    exec(`UPDATE wall_posts SET ${key} = ? WHERE id = ?`, patch[key] ? 1 : 0, postId)
  }
  publish(ch.run(runId), 'state')
}

// What the projector shows. The instructor can pin a question; otherwise a live
// class shows the open question (or the last closed one) and a quiz shows an overview.
function pickFocus(r, questions) {
  if (r.focus_question_id && questions.some((q) => q.id === r.focus_question_id && q.status !== 'pending')) {
    return questions.find((q) => q.id === r.focus_question_id)
  }
  if (r.mode === 'quiz') return null
  const open = [...questions].reverse().find((q) => q.status === 'open')
  if (open) return open
  return (
    questions
      .filter((q) => q.status === 'closed')
      .sort((a, b) => String(b.closed_at || '').localeCompare(String(a.closed_at || '')))[0] || null
  )
}

// What the projector shows, or (live) what the instructor's own action window shows: the same, except that
// the instructor can always watch the results come in, while students and the projector wait to be shown.
export function presenterState(runId, { live = false } = {}) {
  expireDue(runId)
  const r = mustGetRun(runId)
  const summary = runSummary(r)
  const rows = all(RUN_QUESTIONS_SQL, runId, r.session_id)
  // Every student has their own numbers, so the projector shows one worked example.
  const examples = new Map(exampleQuestions(r, rows).map(({ q, rr }) => [q.id, rr]))
  const questions = rows.map((q) => ({
    ...publicQuestion(q),
    ...(isStructured(q) ? studentView(structuredFields(q), 'projector') : {}),
    prompt: examples.get(q.id).prompt,
    scenario_title: examples.get(q.id).scenarioTitle,
    ...runState(q),
    answered: summary.counts[q.id] || 0,
    has_key: !!q.correct, // whether there is an answer to reveal (the answer itself is not sent)
  }))
  const f = pickFocus(r, rows)

  // The answer chart stays hidden (and isn't even computed) until the instructor asks for it.
  let focus = null
  if (f) {
    const rr = examples.get(f.id)
    const showChart = live || !!f.show_results || !!f.reveal
    let key = null
    const revealed = Boolean(f.reveal && f.status === 'closed')
    // the instructor's own view (live) always has the solution; the projector gets it only once it is shown
    if (revealed || (live && f.correct)) {
      try {
        key = resolvedKey(f, rr)
      } catch {
        key = null
      }
    }
    focus = {
      id: f.id,
      results: showChart ? questionResults(runId, f.id) : null,
      explanation: revealed || live ? f.explanation ?? null : null,
      revealed,
      key,
      background: rr.background,
      sim: rr.sim,
    }
  }
  return {
    now: clock.now(),
    run: publicRun(r),
    questions,
    summary,
    focus,
    attendance_window: attendanceWindow(),
    chart: rows.some((q) => q.kind === 'journal')
      ? groupChart(buildChart(getSettings().extra_accounts, rows.flatMap((q) => specAccountNames(q.kind, parse(q.spec)))))
      : null,
  }
}

// ===========================================================================
// Emoji reactions
// ===========================================================================
//
// A tap sends one emoji; it floats up the projector and the other students' waiting screens a moment later. Nothing about
// who sent it travels with it.

export const REACTIONS = ['🤯', '🤔', '👍', '🔥', '👏', '😵‍💫'] // mind blown, thinking, thumbs up, fire, clapping, spiral eyes

export function react(user, runId, emoji) {
  const r = mustGetRun(runId)
  assertAccess(user, r)
  if (r.status !== 'live') throw new HttpError(409, 'This class has ended.')
  if (!REACTIONS.includes(emoji)) throw new HttpError(400, 'Pick one of the reactions.')
  if (!hit(`react:${user.id}`, 10, 5000)) throw new HttpError(429, 'Easy there! Give it a second.')
  publishReaction(ch.run(runId), emoji)
  return { ok: true }
}

// ===========================================================================
// The vibe check
// ===========================================================================
//
// Right after a student checks in they are asked "How are things going so far?" (five moods and an optional note)
// and can't take part until they answer. The instructor sees who said what: students are told so on the screen.
// The mood and note are sealed like answers, so none of it is readable in the database file.

const vibeAad = (runId, studentId) => `vibe:${runId}:${studentId}`

const checkedInTo = (runId, studentId) => Boolean(get('SELECT 1 AS x FROM attendance WHERE run_id = ? AND student_id = ?', runId, studentId))

// True while a checked-in student still owes the vibe check (and the instructor hasn't switched it off).
export function needsVibe(user, runId) {
  if (user.role === 'instructor' || !getSettings().vibe_check_required) return false
  if (!checkedInTo(runId, user.id)) return false
  return !get('SELECT 1 AS x FROM vibe_checks WHERE run_id = ? AND student_id = ?', runId, user.id)
}

export function submitVibe(user, runId, moodRaw, noteRaw) {
  const r = mustGetRun(runId)
  assertAccess(user, r)
  if (r.status !== 'live') throw new HttpError(409, 'This class has ended.')
  if (!checkedInTo(runId, user.id)) throw new HttpError(409, 'Check in first.')
  if (!isMood(moodRaw)) throw new HttpError(400, 'Pick how things are going.')
  const note = String(noteRaw ?? '').replace(/\s+/g, ' ').trim()
  if (note.length > VIBE_NOTE_MAX) throw new HttpError(400, `Keep it under ${VIBE_NOTE_MAX} characters.`)
  exec(
    `INSERT INTO vibe_checks (run_id, student_id, sealed, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (run_id, student_id) DO UPDATE SET sealed = excluded.sealed, created_at = excluded.created_at`,
    runId,
    user.id,
    cipher().seal({ mood: moodRaw, note }, vibeAad(runId, user.id)),
    clock.now()
  )
  publish(ch.run(runId), 'state')
  return { ok: true }
}

// Everyone's answers for the instructor's panel: worst moods first, so the students who may need a word come first.
export function vibesFor(runId) {
  const rows = all('SELECT * FROM vibe_checks WHERE run_id = ?', runId)
  if (rows.length === 0) return { total: 0, counts: Object.fromEntries(['amazing', 'good', 'ok', 'not_great', 'bad'].map((id) => [id, 0])), people: [] }
  const ids = new Set(rows.map((x) => x.student_id))
  const names = new Map(all('SELECT * FROM users').filter((u) => ids.has(u.id)).map((u) => [u.id, openUser(u)]))
  const people = rows.map((x) => {
    const d = cipher().unseal(x.sealed, vibeAad(runId, x.student_id))
    const u = names.get(x.student_id)
    return { name: u?.full_name || u?.email?.split('@')[0] || 'Student', mood: d.mood, note: d.note || '', at: x.created_at }
  })
  const counts = Object.fromEntries(['amazing', 'good', 'ok', 'not_great', 'bad'].map((id) => [id, people.filter((p) => p.mood === id).length]))
  people.sort((a, b) => (moodOf(a.mood)?.score ?? 3) - (moodOf(b.mood)?.score ?? 3) || a.at - b.at)
  return { total: people.length, counts, people }
}

// ===========================================================================
// A student's own record across the semester
// ===========================================================================
//
// Same rules as in class: nothing about correctness is revealed until the instructor has
// shown the answer. A total score would give it away ("7 of 9" tells you which ones you got
// wrong), so a question only counts toward a student's record once its answer has been shown,
// or if it has no right answer. The rest are counted as "held back".

// Every class this student is, or was, part of: their sections' classes, plus any they
// attended or answered in (so a student who moved sections keeps their history).
function historyRuns(user, sessionId = null) {
  return all(
    `SELECT r.id, r.session_id, r.status, r.started_at, r.att_code, sec.name AS section_name, s.title, s.mode,
            EXISTS (SELECT 1 FROM attendance a WHERE a.run_id = r.id AND a.student_id = ?) AS attended
     FROM runs r
     JOIN sessions s ON s.id = r.session_id
     JOIN sections sec ON sec.id = r.section_id
     WHERE (r.section_id IN (SELECT section_id FROM user_sections WHERE user_id = ?)
            OR EXISTS (SELECT 1 FROM attendance a2 WHERE a2.run_id = r.id AND a2.student_id = ?)
            OR EXISTS (SELECT 1 FROM responses x WHERE x.run_id = r.id AND x.student_id = ?))
       ${sessionId ? 'AND r.session_id = ?' : ''}
     ORDER BY r.started_at`,
    user.id,
    user.id,
    user.id,
    user.id,
    ...(sessionId ? [sessionId] : [])
  )
}

// Which of a session's asked questions the student may see results for.
function releasedQuestions(sessionId, runIds) {
  const marks = runIds.map(() => '?').join(',')
  const questions = new Map(all('SELECT * FROM questions WHERE session_id = ?', sessionId).map((q) => [q.id, q]))
  const asked = new Map()
  for (const x of all(
    `SELECT question_id, status, reveal FROM run_questions WHERE run_id IN (${marks}) AND status <> 'pending'`,
    ...runIds
  )) {
    if (!asked.has(x.question_id)) asked.set(x.question_id, [])
    asked.get(x.question_id).push(x)
  }
  const released = []
  for (const [qid, list] of asked) {
    const q = questions.get(qid)
    if (!q) continue
    const closed = list.some((x) => x.status === 'closed')
    const shown = list.some((x) => x.status === 'closed' && x.reveal)
    const graded = q.points_correct > 0 && q.correct
    if (closed && (shown || !graded)) released.push(q)
  }
  released.sort((a, b) => a.position - b.position)
  return { questions, askedCount: asked.size, released, marks }
}

const roundPoints = (n) => Math.round(n * 100) / 100

export function studentHistory(user) {
  const mode = getSettings().student_history_mode
  if (mode === 'off') return { mode, sessions: [], totals: null }

  const bySession = new Map()
  for (const r of historyRuns(user)) {
    if (!bySession.has(r.session_id)) bySession.set(r.session_id, [])
    bySession.get(r.session_id).push(r)
  }

  const sessions = []
  for (const [sessionId, runs] of bySession) {
    const runIds = runs.map((r) => r.id)
    const attendanceTaken = runs.some((r) => r.att_code != null)
    const row = {
      session_id: sessionId,
      title: runs[0].title,
      mode: runs[0].mode,
      started_at: runs[0].started_at,
      sections: [...new Set(runs.map((r) => r.section_name))],
      status: runs.some((r) => r.status === 'live') ? 'live' : 'ended',
      // null means attendance wasn't taken, which is different from being absent
      attended: attendanceTaken ? runs.some((r) => r.attended) : null,
      earned: null,
      possible: null,
      percent: null,
      asked: 0,
      released: 0,
      held_back: 0,
    }
    if (mode === 'scores') {
      const { askedCount, released, marks } = releasedQuestions(sessionId, runIds)
      // the best score for each question (marks are sealed, so this is worked out here, not in SQL)
      const best = new Map()
      for (const x of all(`SELECT * FROM responses WHERE student_id = ? AND run_id IN (${marks})`, user.id, ...runIds).map(openResponse)) {
        best.set(x.question_id, Math.max(best.get(x.question_id) ?? 0, x.score))
      }
      const earned = released.reduce((sum, q) => sum + (best.get(q.id) ?? 0), 0)
      const possible = released.reduce((sum, q) => sum + q.points_participation + q.points_correct, 0)
      Object.assign(row, {
        earned: roundPoints(earned),
        possible: roundPoints(possible),
        percent: possible ? roundPoints((earned / possible) * 100) : null,
        asked: askedCount,
        released: released.length,
        held_back: askedCount - released.length,
      })
    }
    sessions.push(row)
  }
  sessions.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))

  const taken = sessions.filter((x) => x.attended !== null)
  const totals = {
    classes_with_attendance: taken.length,
    attended: taken.filter((x) => x.attended).length,
    missed: taken.filter((x) => !x.attended).map((x) => ({ session_id: x.session_id, title: x.title, started_at: x.started_at })),
    earned: null,
    possible: null,
    percent: null,
    held_back: null,
  }
  if (mode === 'scores') {
    const earned = sessions.reduce((sum, x) => sum + x.earned, 0)
    const possible = sessions.reduce((sum, x) => sum + x.possible, 0)
    Object.assign(totals, {
      earned: roundPoints(earned),
      possible: roundPoints(possible),
      percent: possible ? roundPoints((earned / possible) * 100) : null,
      held_back: sessions.reduce((sum, x) => sum + x.held_back, 0),
    })
  }
  return { mode, sessions, totals }
}

// One session, question by question: only the questions whose answers have been shown, exactly
// as the student saw them in class (their own numbers), with their answer, the key, and, for
// accounting problems, the line-by-line marking.
export function studentHistoryDetail(user, sessionId) {
  if (getSettings().student_history_mode !== 'scores') {
    throw new HttpError(403, 'Your instructor hasn’t turned on score history.')
  }
  const runs = historyRuns(user, sessionId)
  if (runs.length === 0) throw new HttpError(404, 'You have no record for that class.')
  const runIds = runs.map((r) => r.id)
  const { askedCount, released, marks } = releasedQuestions(sessionId, runIds)
  const scenarios = sessionScenarios(sessionId)

  const questions = released.map((q) => {
    const rr = renderFor(q, scenarios, user.id)
    const { defs, same, scenario_id, ...visible } = publicQuestion(q)
    const best = all(
      `SELECT * FROM responses WHERE student_id = ? AND question_id = ? AND run_id IN (${marks})`,
      user.id,
      q.id,
      ...runIds
    )
      .map(openResponse)
      .sort((a, b) => b.score - a.score || String(b.submitted_at).localeCompare(String(a.submitted_at)))[0]
    const response = best
      ? {
          question_id: q.id,
          answer: parse(best.answer),
          is_correct: best.is_correct == null ? null : !!best.is_correct,
          credit: best.credit,
          score: best.score,
          submitted_at: best.submitted_at,
        }
      : null

    // The key only for questions whose answer was shown (a question with no right answer has none).
    const revealed = Boolean(
      q.correct &&
        get(
          `SELECT 1 AS x FROM run_questions WHERE run_id IN (${marks}) AND question_id = ? AND status = 'closed' AND reveal = 1`,
          ...runIds,
          q.id
        )
    )
    let key
    let review
    if (revealed) {
      try {
        key = resolvedKey(q, rr)
        if (isSimKind(q.kind) && response) review = gradeSim(q.kind, rr.spec, rr.env, response.answer).detail
      } catch {
        key = undefined
      }
    }
    return {
      question: { ...visible, ...(isStructured(q) ? studentView(structuredFields(q), user.id) : {}), prompt: rr.prompt, background: rr.background, scenario_title: rr.scenarioTitle, sim: rr.sim, status: 'closed' },
      response,
      key,
      review,
      explanation: revealed ? q.explanation ?? null : null,
    }
  })

  return { session: { id: sessionId, title: runs[0].title, mode: runs[0].mode }, questions, held_back: askedCount - released.length }
}

// ===========================================================================
// Gradebook (one session, every run, every section)
// ===========================================================================

const round2 = (n) => Math.round(n * 100) / 100

export function gradesData(sessionId) {
  const session = mustGetSession(sessionId)
  const questions = all('SELECT * FROM questions WHERE session_id = ? ORDER BY position', sessionId)
  const runs = all(
    `SELECT r.id, r.section_id, r.status, r.started_at, sec.name AS section_name
     FROM runs r JOIN sections sec ON sec.id = r.section_id WHERE r.session_id = ? ORDER BY r.started_at`,
    sessionId
  )

  // A question counts toward "points possible" for a student only if it was
  // actually asked in a run that student belongs to.
  const asked = new Map(runs.map((r) => [r.id, new Set()]))
  for (const x of all(
    `SELECT rq.run_id, rq.question_id FROM run_questions rq JOIN runs r ON r.id = rq.run_id
     WHERE r.session_id = ? AND rq.status <> 'pending'`,
    sessionId
  )) {
    asked.get(x.run_id)?.add(x.question_id)
  }

  const attended = new Set(
    all('SELECT a.run_id, a.student_id FROM attendance a JOIN runs r ON r.id = a.run_id WHERE r.session_id = ?', sessionId).map(
      (a) => `${a.run_id}|${a.student_id}`
    )
  )
  const best = new Map() // student|question -> best score across runs
  const feeling = new Map() // student|question -> how sure they said they were, on the answer that scored best
  const answeredIn = new Set() // run|student
  for (const x of all('SELECT * FROM responses WHERE session_id = ?', sessionId).map(openResponse)) {
    const k = `${x.student_id}|${x.question_id}`
    if (x.score >= (best.get(k) ?? 0)) feeling.set(k, x.confidence ?? null)
    best.set(k, Math.max(best.get(k) ?? 0, x.score))
    answeredIn.add(`${x.run_id}|${x.student_id}`)
  }

  const sectionIds = [...new Set(runs.map((r) => r.section_id))]
  const enrolled = new Map() // student -> Set(section)
  for (const sid of sectionIds) {
    for (const x of all('SELECT user_id FROM user_sections WHERE section_id = ?', sid)) {
      if (!enrolled.has(x.user_id)) enrolled.set(x.user_id, new Set())
      enrolled.get(x.user_id).add(sid)
    }
  }

  // the latest vibe check each student gave in these classes
  const vibes = new Map()
  for (const v of all('SELECT v.* FROM vibe_checks v JOIN runs r ON r.id = v.run_id WHERE r.session_id = ?', sessionId)) {
    const d = cipher().unseal(v.sealed, vibeAad(v.run_id, v.student_id))
    if (!vibes.has(v.student_id) || v.created_at > vibes.get(v.student_id).at) vibes.set(v.student_id, { mood: d.mood, note: d.note || '', at: v.created_at })
  }

  const people = new Set([...enrolled.keys()])
  for (const k of [...attended, ...answeredIn]) people.add(k.split('|')[1])
  const users = new Map(all('SELECT * FROM users').filter((u) => people.has(u.id)).map((u) => [u.id, openUser(u)]))

  const pointsOf = new Map(questions.map((q) => [q.id, q.points_participation + q.points_correct]))
  const everAsked = new Set()
  for (const s of asked.values()) for (const id of s) everAsked.add(id)
  const columns = questions
    .map((q, i) => ({ q, label: `Q${i + 1}` }))
    .filter(({ q }) => everAsked.has(q.id))
    .map(({ q, label }) => ({ id: q.id, label, points: q.points_participation + q.points_correct }))

  const rows = []
  for (const id of people) {
    const u = users.get(id)
    if (!u || roleFor(u.email) === 'instructor') continue
    const mine = runs.filter(
      (r) => enrolled.get(id)?.has(r.section_id) || attended.has(`${r.id}|${id}`) || answeredIn.has(`${r.id}|${id}`)
    )
    if (mine.length === 0) continue
    const possibleIds = new Set()
    for (const r of mine) for (const qid of asked.get(r.id)) possibleIds.add(qid)

    const scores = {}
    const confidence = {}
    let earned = 0
    let possible = 0
    for (const c of columns) {
      if (!possibleIds.has(c.id)) {
        scores[c.id] = null
        confidence[c.id] = null
        continue
      }
      const s = best.get(`${id}|${c.id}`) ?? 0
      confidence[c.id] = feeling.get(`${id}|${c.id}`) ?? null
      scores[c.id] = round2(s)
      earned += s
      possible += pointsOf.get(c.id)
    }
    rows.push({
      id,
      name: u.full_name || '',
      email: u.email,
      username: u.email.split('@')[0],
      section: [...new Set(mine.map((r) => r.section_name))].join(', '),
      attended: mine.some((r) => attended.has(`${r.id}|${id}`)),
      scores,
      confidence,
      vibe: vibes.get(id)?.mood ?? null,
      vibe_note: vibes.get(id)?.note ?? '',
      got: Object.values(confidence).filter((v) => v === 'got').length,
      lost: Object.values(confidence).filter((v) => v === 'lost').length,
      earned: round2(earned),
      possible: round2(possible),
      percent: possible ? round2((earned / possible) * 100) : 0,
    })
  }
  rows.sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username))

  return {
    session: publicSession(session),
    runs: runs.map((r) => ({ id: r.id, section: r.section_name, status: r.status, started_at: r.started_at })),
    columns,
    has_confidence: rows.some((r) => r.got + r.lost > 0),
    has_vibe: rows.some((r) => r.vibe),
    rows,
  }
}
