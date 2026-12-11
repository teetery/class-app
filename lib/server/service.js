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
import { publish } from './events.js'
import { hit } from './ratelimit.js'
import { roleFor } from './auth.js'
import { openResponse, openUser, sealResponse } from './records.js'
import { isAccent, isTheme } from '../prefs.js'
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
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1000) {
      throw new HttpError(400, 'Points must be a number between 0 and 1000.')
    }
    next[key] = n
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
  return getSettings()
}

// ===========================================================================
// People: preferences and sections
// ===========================================================================

export function updatePrefs(userId, { accent, theme }) {
  if (accent !== undefined && !isAccent(accent)) throw new HttpError(400, 'Pick one of the accent colors.')
  if (theme !== undefined && !isTheme(theme)) throw new HttpError(400, 'Pick light, dark, or match my device.')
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

const publicSession = (s) => ({ id: s.id, title: s.title, mode: s.mode, created_at: s.created_at })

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

export function deleteSession(id) {
  mustGetSession(id)
  const live = get(`SELECT 1 AS x FROM runs WHERE session_id = ? AND status = 'live'`, id)
  if (live) throw new HttpError(409, 'This session has a class running. End it first.')
  exec('DELETE FROM sessions WHERE id = ?', id)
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
  return sessions.map((s) => ({
    ...publicSession(s),
    question_count: s.question_count,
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
  choices: parse(q.choices),
  points_participation: q.points_participation,
  points_correct: q.points_correct,
  points: q.points_participation + q.points_correct,
  timer_seconds: q.timer_seconds,
  scenario_id: q.scenario_id ?? null,
  defs: varsOf(q).defs,
  same: varsOf(q).same,
})

// Instructors also get the answer key and the full definition of an accounting problem.
const withKey = (q) => ({ ...publicQuestion(q), correct: parse(q.correct), spec: parse(q.spec), explanation: q.explanation ?? null })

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
  if (!prompt || prompt.length > 2000) throw new HttpError(400, 'Write the question (up to 2000 characters).')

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
  if ([pp, pcWanted].some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1000)) {
    throw new HttpError(400, 'Points must be numbers between 0 and 1000.')
  }
  if (!correct && pcWanted > 0) {
    throw new HttpError(400, 'Mark the correct answer, or set the points for a correct answer to 0.')
  }

  let timer = body.timer_seconds ?? null
  if (timer !== null && !(Number.isInteger(timer) && (timer === 0 || (timer >= 5 && timer <= 3600)))) {
    throw new HttpError(400, 'The time limit must be 0 (none) or between 5 and 3600 seconds.')
  }

  const explanation = cleanExplanation(body.explanation)
  return { kind, prompt, choices, correct, pp, pc: pcWanted, timer, explanation }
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
                            points_participation, points_correct, timer_seconds, spec, vars, scenario_id, explanation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    q.explanation ?? null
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
            points_participation = ?, points_correct = ?, timer_seconds = ?, explanation = ?`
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
  return withKey(mustGetQuestion(questionId))
}

export function deleteQuestion(questionId) {
  const q = mustGetQuestion(questionId)
  exec('DELETE FROM questions WHERE id = ?', questionId)
  if (q.scenario_id) {
    exec('DELETE FROM scenarios WHERE id = ? AND NOT EXISTS (SELECT 1 FROM questions WHERE scenario_id = ?)', q.scenario_id, q.scenario_id)
  }
}

// Re-scores every stored answer to a question, using each student's own numbers. Runs when
// the key, points, formulas or a scenario's variables change, so fixing a mistake fixes
// everyone's grade.
function regrade(questionId) {
  const q = mustGetQuestion(questionId)
  const scenarios = sessionScenarios(q.session_id)
  tx(() => {
    for (const row of all('SELECT * FROM responses WHERE question_id = ?', questionId)) {
      try {
        const r = openResponse(row)
        const g = gradeResponse(q, renderFor(q, scenarios, r.student_id), JSON.parse(r.answer))
        exec(
          'UPDATE responses SET sealed = ? WHERE id = ?',
          sealResponse(r.run_id, r.question_id, r.student_id, { answer: r.answer, is_correct: g.ok === null ? null : g.ok ? 1 : 0, credit: g.credit, score: g.score }),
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
  if (q.kind === 'mc') {
    const n = (parse(q.choices) || []).length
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

function isCorrect(kind, key, answer) {
  if (kind === 'mc') return answer.index === key.index
  if (kind === 'numeric') return Math.abs(answer.value - key.value) <= Number(key.tolerance || 0) + 1e-7
  const typed = String(answer.text).toLowerCase()
  return (key.accepted || []).some((a) => String(a).replace(/\s+/g, ' ').trim().toLowerCase() === typed)
}

const round4 = (n) => Math.round(n * 10000) / 10000

// Points for answering, plus points for being correct scaled by how much was right.
// Everyday questions are all or nothing (credit 0 or 1); accounting problems earn partial
// credit. No answer key means nobody is "wrong": is_correct stays null.
function gradeResponse(q, r, answer) {
  let credit = null
  let detail = null
  try {
    if (isSimKind(q.kind)) {
      const g = gradeSim(q.kind, r.spec, r.env, answer)
      credit = round4(g.credit)
      detail = g.detail
    } else if (r.key) {
      credit = isCorrect(q.kind, resolvedKey(q, r), answer) ? 1 : 0
    }
  } catch (e) {
    throw new HttpError(500, 'This question has a problem and can’t be graded. Please tell your instructor.')
  }
  const ok = credit === null ? null : credit > 1 - 1e-9
  return { ok, credit, detail, score: round4(q.points_participation + (credit ? q.points_correct * credit : 0)) }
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
           status = 'open', opened_at = COALESCE(run_questions.opened_at, excluded.opened_at),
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

export function submitAnswers(user, runId, answers, revs = {}) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new HttpError(400, 'No answers were sent.')
  }
  const entries = Object.entries(answers)
  if (entries.length === 0 || entries.length > 200) throw new HttpError(400, 'No answers were sent.')

  expireDue(runId)
  const r = mustGetRun(runId)
  assertAccess(user, r)
  if (r.status !== 'live') throw new HttpError(409, 'This class has ended.')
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
            stale: true,
          }
        } else {
          results[qid] = { answer, is_correct: g.ok, credit: g.credit, score: g.score, submitted_at: submittedAt, rev }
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
  }
}

export function questionResults(runId, questionId) {
  const q = mustGetQuestion(questionId)
  // Answers and marks are sealed in the database, so they are counted here rather than in SQL.
  const rows = all('SELECT * FROM responses WHERE run_id = ? AND question_id = ?', runId, questionId).map(openResponse)
  const total = rows.length
  const correct = rows.reduce((n, x) => n + (x.is_correct ? 1 : 0), 0)
  const results = { total, correct, by_choice: {}, top: [] }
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
  if (q.kind === 'mc') {
    for (const x of rows) {
      const k = String(parse(x.answer)?.index ?? 'null')
      results.by_choice[k] = (results.by_choice[k] || 0) + 1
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
  }
  return results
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

export function presenterState(runId) {
  expireDue(runId)
  const r = mustGetRun(runId)
  const summary = runSummary(r)
  const rows = all(RUN_QUESTIONS_SQL, runId, r.session_id)
  // Every student has their own numbers, so the projector shows one worked example.
  const examples = new Map(exampleQuestions(r, rows).map(({ q, rr }) => [q.id, rr]))
  const questions = rows.map((q) => ({
    ...publicQuestion(q),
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
    const showChart = !!f.show_results || !!f.reveal
    let key = null
    if (f.reveal && f.status === 'closed') {
      try {
        key = resolvedKey(f, rr)
      } catch {
        key = null
      }
    }
    focus = {
      id: f.id,
      results: showChart ? questionResults(runId, f.id) : null,
      explanation: f.reveal && f.status === 'closed' ? f.explanation ?? null : null,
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
      question: { ...visible, prompt: rr.prompt, background: rr.background, scenario_title: rr.scenarioTitle, sim: rr.sim, status: 'closed' },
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
  const answeredIn = new Set() // run|student
  for (const x of all('SELECT * FROM responses WHERE session_id = ?', sessionId).map(openResponse)) {
    const k = `${x.student_id}|${x.question_id}`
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
    let earned = 0
    let possible = 0
    for (const c of columns) {
      if (!possibleIds.has(c.id)) {
        scores[c.id] = null
        continue
      }
      const s = best.get(`${id}|${c.id}`) ?? 0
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
    rows,
  }
}
