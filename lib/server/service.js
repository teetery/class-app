// The rules of the class: who can see what, how answers are graded, how
// attendance codes work. Every function here checks its own permissions
// through the `user` it is given or through the route that calls it
// (see api.js), and never trusts the browser to grade anything.

import crypto from 'node:crypto'
import { all, get, run, tx } from './db.js'
import { clock } from './clock.js'
import { HttpError } from './errors.js'
import { publish } from './events.js'
import { hit } from './ratelimit.js'
import { roleFor } from './auth.js'

const parse = (s) => (s == null ? null : JSON.parse(s))
const nowIso = () => new Date(clock.now()).toISOString()

// ---------------------------------------------------------------------------
// Shapes sent to the browser
// ---------------------------------------------------------------------------

function publicSession(s) {
  return {
    id: s.id,
    title: s.title,
    join_code: s.join_code,
    status: s.status,
    attendance_open: !!s.attendance_open,
    created_at: s.created_at,
  }
}

function publicQuestion(q) {
  return {
    id: q.id,
    session_id: q.session_id,
    position: q.position,
    kind: q.kind,
    prompt: q.prompt,
    choices: parse(q.choices),
    points: q.points,
    graded: !!q.graded,
    status: q.status,
    reveal: !!q.reveal,
    opened_at: q.opened_at,
    closed_at: q.closed_at,
  }
}

// Instructors also get the answer key.
const instructorQuestion = (q) => ({ ...publicQuestion(q), correct: parse(q.correct) })

function mustGetSession(id) {
  const s = get('SELECT * FROM class_sessions WHERE id = ?', id)
  if (!s) throw new HttpError(404, 'Session not found.')
  return s
}

function mustGetQuestion(id) {
  const q = get('SELECT * FROM questions WHERE id = ?', id)
  if (!q) throw new HttpError(404, 'Question not found.')
  return q
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

// No 0/O or 1/I/L, so a code read off a projector is hard to mistype.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const randomJoinCode = (n = 5) =>
  Array.from({ length: n }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('')

export function createSession(user, titleRaw) {
  const title = String(titleRaw ?? '').trim()
  if (!title || title.length > 120) {
    throw new HttpError(400, 'Give the session a name (up to 120 characters).')
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = crypto.randomUUID()
    try {
      run(
        `INSERT INTO class_sessions (id, title, join_code, created_by, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        id,
        title,
        randomJoinCode(),
        user.id,
        nowIso()
      )
      return publicSession(mustGetSession(id))
    } catch (e) {
      if (!String(e.message).includes('UNIQUE')) throw e
    }
  }
  throw new HttpError(500, 'Could not create a unique class code. Try again.')
}

export const listSessions = () =>
  all('SELECT * FROM class_sessions ORDER BY created_at DESC').map(publicSession)

export function sessionByCode(codeRaw) {
  const s = get('SELECT * FROM class_sessions WHERE join_code = ?', String(codeRaw ?? '').toUpperCase())
  if (!s) throw new HttpError(404, 'No class session has that code.')
  return publicSession(s)
}

export function updateSession(sessionId, patch) {
  const s = mustGetSession(sessionId)
  tx(() => {
    if (patch.status === 'ended') {
      run(
        `UPDATE questions SET status = 'closed', closed_at = ? WHERE session_id = ? AND status = 'open'`,
        nowIso(),
        sessionId
      )
      run(`UPDATE class_sessions SET status = 'ended', attendance_open = 0 WHERE id = ?`, sessionId)
    }
    if (typeof patch.attendance_open === 'boolean') {
      if (patch.attendance_open && s.status !== 'live') {
        throw new HttpError(409, 'This session has ended.')
      }
      if (patch.status !== 'ended') {
        run('UPDATE class_sessions SET attendance_open = ? WHERE id = ?', patch.attendance_open ? 1 : 0, sessionId)
      }
    }
  })
  publish(sessionId, 'state')
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

function cleanNewQuestion(body) {
  const kind = body.kind
  if (!['mc', 'numeric', 'text'].includes(kind)) throw new HttpError(400, 'Pick an answer type.')
  const prompt = String(body.prompt ?? '').trim()
  if (!prompt || prompt.length > 2000) throw new HttpError(400, 'Write the question (up to 2000 characters).')
  const points = Number(body.points)
  if (!Number.isFinite(points) || points < 0 || points > 1000) {
    throw new HttpError(400, 'Points must be between 0 and 1000.')
  }
  const graded = body.graded !== false

  let choices = null
  if (kind === 'mc') {
    if (!Array.isArray(body.choices)) throw new HttpError(400, 'Add the answer choices.')
    choices = body.choices.map((c) => String(c ?? '').trim()).filter(Boolean)
    if (choices.length < 2 || choices.length > 8 || choices.some((c) => c.length > 300)) {
      throw new HttpError(400, 'Add 2 to 8 answer choices.')
    }
  }

  let correct = null
  if (graded) {
    const k = body.correct
    if (kind === 'mc') {
      if (!k || !Number.isInteger(k.index) || k.index < 0 || k.index >= choices.length) {
        throw new HttpError(400, 'Mark which choice is correct.')
      }
      correct = { index: k.index }
    } else if (kind === 'numeric') {
      const value = Number(k?.value)
      const tolerance = k?.tolerance == null ? 0 : Number(k.tolerance)
      if (!Number.isFinite(value) || !Number.isFinite(tolerance) || tolerance < 0) {
        throw new HttpError(400, 'Enter the correct number and a tolerance of zero or more.')
      }
      correct = { value, tolerance }
    } else {
      const accepted = (Array.isArray(k?.accepted) ? k.accepted : [])
        .map((a) => String(a ?? '').trim())
        .filter(Boolean)
      if (accepted.length === 0 || accepted.length > 50) {
        throw new HttpError(400, 'Enter at least one accepted answer.')
      }
      correct = { accepted }
    }
  }
  return { kind, prompt, points, graded, choices, correct }
}

export function createQuestion(sessionId, body) {
  mustGetSession(sessionId)
  const q = cleanNewQuestion(body)
  const id = crypto.randomUUID()
  tx(() => {
    const { next } = get(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM questions WHERE session_id = ?',
      sessionId
    )
    run(
      `INSERT INTO questions (id, session_id, position, kind, prompt, choices, correct, points, graded)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      sessionId,
      next,
      q.kind,
      q.prompt,
      q.choices ? JSON.stringify(q.choices) : null,
      q.correct ? JSON.stringify(q.correct) : null,
      q.points,
      q.graded ? 1 : 0
    )
  })
  if (body.open === true) setQuestionStatus(id, 'open')
  else publish(sessionId, 'state')
  return instructorQuestion(mustGetQuestion(id))
}

// Opening a question closes any other open one, so exactly one is live.
export function setQuestionStatus(questionId, status) {
  if (!['draft', 'open', 'closed'].includes(status)) throw new HttpError(400, 'Bad status.')
  const q = mustGetQuestion(questionId)
  const t = nowIso()
  tx(() => {
    if (status === 'open') {
      if (get('SELECT status FROM class_sessions WHERE id = ?', q.session_id).status !== 'live') {
        throw new HttpError(409, 'This session has ended.')
      }
      run(
        `UPDATE questions SET status = 'closed', closed_at = ?
         WHERE session_id = ? AND status = 'open' AND id <> ?`,
        t,
        q.session_id,
        questionId
      )
      run(
        `UPDATE questions SET status = 'open', opened_at = COALESCE(opened_at, ?),
                closed_at = NULL, reveal = 0 WHERE id = ?`,
        t,
        questionId
      )
    } else if (status === 'closed') {
      run(`UPDATE questions SET status = 'closed', closed_at = ? WHERE id = ?`, t, questionId)
    } else {
      run(`UPDATE questions SET status = 'draft', reveal = 0 WHERE id = ?`, questionId)
    }
  })
  publish(q.session_id, 'state')
}

export function setReveal(questionId, reveal) {
  const q = mustGetQuestion(questionId)
  run('UPDATE questions SET reveal = ? WHERE id = ?', reveal ? 1 : 0, questionId)
  publish(q.session_id, 'state')
}

export function deleteQuestion(questionId) {
  const q = mustGetQuestion(questionId)
  run('DELETE FROM questions WHERE id = ?', questionId)
  publish(q.session_id, 'state')
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

function cleanAnswer(q, choices, answer) {
  const a = answer && typeof answer === 'object' ? answer : {}
  if (q.kind === 'mc') {
    if (!Number.isInteger(a.index) || a.index < 0 || a.index >= choices.length) {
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
  if (kind === 'numeric') {
    return Math.abs(answer.value - key.value) <= Number(key.tolerance || 0) + 1e-7
  }
  const typed = answer.text.toLowerCase()
  return (key.accepted || []).some((a) => String(a).replace(/\s+/g, ' ').trim().toLowerCase() === typed)
}

export function submitResponse(user, questionId, answerRaw) {
  const q = mustGetQuestion(questionId)
  if (q.status !== 'open') throw new HttpError(409, 'This question is closed.')

  const answer = cleanAnswer(q, parse(q.choices) || [], answerRaw)
  const key = parse(q.correct)

  let ok = null
  let score = q.points // participation: full credit for answering
  if (q.graded && key) {
    ok = isCorrect(q.kind, key, answer)
    score = ok ? q.points : 0
  }

  const submittedAt = nowIso()
  run(
    `INSERT INTO responses (id, session_id, question_id, student_id, answer, is_correct, score, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (question_id, student_id) DO UPDATE SET
       answer = excluded.answer, is_correct = excluded.is_correct,
       score = excluded.score, submitted_at = excluded.submitted_at`,
    crypto.randomUUID(),
    q.session_id,
    questionId,
    user.id,
    JSON.stringify(answer),
    ok === null ? null : ok ? 1 : 0,
    score,
    submittedAt
  )
  publish(q.session_id, 'activity')
  return { answer, is_correct: ok, score, submitted_at: submittedAt }
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

const sameCode = (a, b) => {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

export function rotateAttendanceCode(sessionId) {
  const s = mustGetSession(sessionId)
  if (s.status !== 'live') throw new HttpError(409, 'This session has ended.')
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
  run(
    'UPDATE class_sessions SET att_prev_code = att_code, att_code = ?, att_rotated_at = ? WHERE id = ?',
    code,
    clock.now(),
    sessionId
  )
  return code
}

// The current code works for 60 seconds after it was made. The previous code
// gets 20 more seconds so someone mid-typing isn't penalised. If the projector
// tab stops rotating, codes simply expire.
export function checkIn(user, sessionId, codeRaw) {
  const s = mustGetSession(sessionId)
  if (s.status !== 'live') throw new HttpError(409, 'This class session is not live.')
  if (!s.attendance_open) throw new HttpError(409, 'Attendance is not open right now.')
  if (!hit(`checkin:${user.id}`, 10, 60_000)) {
    throw new HttpError(429, 'Too many tries. Wait a minute, then try again.')
  }

  const typed = String(codeRaw ?? '').trim()
  const age = clock.now() - (s.att_rotated_at ?? 0)
  const ok =
    /^\d{6}$/.test(typed) &&
    ((s.att_code && sameCode(s.att_code, typed) && age < 60_000) ||
      (s.att_prev_code && sameCode(s.att_prev_code, typed) && age < 20_000))
  if (!ok) throw new HttpError(400, 'That code is wrong or has expired. Check the screen and try again.')

  run(
    'INSERT OR IGNORE INTO attendance (session_id, student_id, checked_in_at) VALUES (?, ?, ?)',
    sessionId,
    user.id,
    nowIso()
  )
  publish(sessionId, 'activity')
  return get('SELECT checked_in_at FROM attendance WHERE session_id = ? AND student_id = ?', sessionId, user.id)
    .checked_in_at
}

// ---------------------------------------------------------------------------
// What a student may see
// ---------------------------------------------------------------------------

export function studentState(user, sessionId) {
  const session = publicSession(mustGetSession(sessionId))

  // Drafts are hidden, and no question carries its key.
  const rows = all(`SELECT * FROM questions WHERE session_id = ? AND status <> 'draft' ORDER BY position`, sessionId)
  const questions = rows.map(publicQuestion)

  // Keys appear only for questions that are closed AND revealed.
  const keys = {}
  for (const r of rows) {
    if (r.status === 'closed' && r.reveal && r.correct) keys[r.id] = parse(r.correct)
  }

  const responses = {}
  for (const r of all('SELECT * FROM responses WHERE session_id = ? AND student_id = ?', sessionId, user.id)) {
    responses[r.question_id] = {
      question_id: r.question_id,
      answer: parse(r.answer),
      is_correct: r.is_correct == null ? null : !!r.is_correct,
      score: r.score,
      submitted_at: r.submitted_at,
    }
  }

  const att = get('SELECT checked_in_at FROM attendance WHERE session_id = ? AND student_id = ?', sessionId, user.id)
  return { session, questions, responses, keys, checkedInAt: att?.checked_in_at ?? null }
}

// ---------------------------------------------------------------------------
// What an instructor sees
// ---------------------------------------------------------------------------

export function sessionSummary(sessionId) {
  const { n } = get('SELECT COUNT(*) AS n FROM attendance WHERE session_id = ?', sessionId)
  const counts = {}
  for (const r of all(
    'SELECT question_id, COUNT(*) AS n FROM responses WHERE session_id = ? GROUP BY question_id',
    sessionId
  )) {
    counts[r.question_id] = r.n
  }
  return { attendance: n, counts }
}

export function controlState(sessionId) {
  return {
    session: publicSession(mustGetSession(sessionId)),
    questions: all('SELECT * FROM questions WHERE session_id = ? ORDER BY position', sessionId).map(
      instructorQuestion
    ),
    summary: sessionSummary(sessionId),
  }
}

export function questionResults(questionId) {
  const q = mustGetQuestion(questionId)
  const { total, correct } = get(
    'SELECT COUNT(*) AS total, COALESCE(SUM(is_correct), 0) AS correct FROM responses WHERE question_id = ?',
    questionId
  )
  const results = { total, correct, by_choice: {}, top: [] }

  if (q.kind === 'mc') {
    for (const r of all(
      `SELECT json_extract(answer, '$.index') AS k, COUNT(*) AS n
       FROM responses WHERE question_id = ? GROUP BY k`,
      questionId
    )) {
      results.by_choice[String(r.k)] = r.n
    }
  } else {
    // The most common answers: for accounting, the popular WRONG answers are the teaching moment.
    const expr = q.kind === 'numeric' ? `json_extract(answer, '$.value')` : `lower(json_extract(answer, '$.text'))`
    results.top = all(
      `SELECT ${expr} AS answer, COUNT(*) AS n FROM responses
       WHERE question_id = ? GROUP BY answer ORDER BY n DESC, answer LIMIT 10`,
      questionId
    )
  }
  return results
}

// What the projector shows: the open question, else the most recently closed one.
function pickFocus(questions) {
  const open = [...questions].reverse().find((q) => q.status === 'open')
  if (open) return open
  return (
    questions
      .filter((q) => q.status === 'closed')
      .sort((a, b) => String(b.closed_at || '').localeCompare(String(a.closed_at || '')))[0] || null
  )
}

export function presenterState(sessionId) {
  const state = controlState(sessionId)
  const f = pickFocus(state.questions)
  return {
    ...state,
    focus: f ? { id: f.id, results: questionResults(f.id), key: f.correct } : null,
  }
}

export function gradesData(sessionId) {
  const session = publicSession(mustGetSession(sessionId))
  const questions = all('SELECT * FROM questions WHERE session_id = ? ORDER BY position', sessionId).map(
    publicQuestion
  )
  const responses = all('SELECT student_id, question_id, score FROM responses WHERE session_id = ?', sessionId)
  const attendance = all('SELECT student_id FROM attendance WHERE session_id = ?', sessionId)
  const profiles = all(
    `SELECT id, email, full_name FROM users WHERE id IN
       (SELECT student_id FROM attendance WHERE session_id = ?
        UNION SELECT student_id FROM responses WHERE session_id = ?)`,
    sessionId,
    sessionId
  ).map((u) => ({ ...u, role: roleFor(u.email) }))
  return { session, questions, responses, attendance, profiles }
}
