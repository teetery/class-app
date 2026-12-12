// A whole course as one block of text: a group, its teaching sections, and every session with its questions. It is made for
// copying into an AI assistant, editing there, and pasting back, or for pasting in a brand-new course.
//
//   GROUP: Managerial Accounting
//   SECTIONS: ACCT 0301 Section 1; ACCT 0301 Section 2
//
//   === SESSION: Week 5: Accruals ===
//   mode: live
//   id: abc123                  <- written on export; keeps an edit attached to the same session
//
//   1. A question, in the usual question format (see QUESTION_FORMAT below)
//
// Lines that start with // are notes and are ignored. Everything between one "=== SESSION" line and the next is that
// session's questions, read by the same parser the session editor uses (lib/questionText.js).

import { TEMPLATES } from './simTemplates.js'

const SESSION_LINE = /^\s*={2,}\s*SESSION\s*:\s*(.+?)\s*(?:={2,})?\s*$/i
const HEADER_LINE = /^\s*(group|course|sections?|taught to)\s*:\s*(.*)$/i
const META_LINE = /^\s*(mode|id|type)\s*:\s*(.*)$/i
const COMMENT = /^\s*\/\//

export const COURSE_MODES = ['live', 'quiz']

/**
 * Splits a course text into its group header and its sessions. Each session keeps the line where its questions start, so
 * a problem found later can be reported against the right line of what was pasted.
 * @returns {{ group: {name:string|null, sections:string[]|null}, sessions: {title:string, mode:string, id:string|null, body:string, bodyStart:number, line:number}[], errors: {line:number, message:string}[] }}
 */
export function parseCourseText(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => (COMMENT.test(l) ? '' : l)) // notes become blank lines, so line numbers hold
  const errors = []
  const group = { name: null, sections: null }
  const sessions = []
  let cur = null
  let inMeta = false

  lines.forEach((line, i) => {
    const no = i + 1
    const start = SESSION_LINE.exec(line)
    if (start) {
      cur = { title: start[1].trim(), mode: 'live', id: null, bodyLines: [], bodyStart: no + 1, line: no, modeSet: false }
      sessions.push(cur)
      inMeta = true
      return
    }
    if (!cur) {
      if (!line.trim()) return
      const h = HEADER_LINE.exec(line)
      if (!h) return void errors.push({ line: no, message: 'Before the first session, only GROUP: and SECTIONS: lines are expected. Start each session with a line like  === SESSION: Week 1 ===' })
      const key = h[1].toLowerCase()
      if (key === 'group' || key === 'course') group.name = h[2].trim() || null
      else group.sections = h[2].split(/[;\n]/).map((s) => s.trim()).filter(Boolean)
      return
    }
    if (inMeta) {
      if (!line.trim()) {
        cur.bodyStart = no + 1
        return
      }
      const m = META_LINE.exec(line)
      if (m && /^(mode|id)$/i.test(m[1])) {
        if (m[1].toLowerCase() === 'mode') {
          const v = m[2].trim().toLowerCase()
          if (!COURSE_MODES.includes(v)) errors.push({ line: no, message: `mode should be live or quiz (not “${m[2].trim()}”).` })
          else cur.mode = v
        } else cur.id = m[2].trim() || null
        cur.bodyStart = no + 1
        return
      }
      inMeta = false
    }
    cur.bodyLines.push(line)
  })

  if (sessions.length === 0 && errors.length === 0) {
    errors.push({ line: 1, message: 'No sessions found. Start each session with a line like  === SESSION: Week 1 ===' })
  }
  for (const s of sessions) {
    if (!s.title || s.title.length > 120) errors.push({ line: s.line, message: 'A session needs a title of up to 120 characters.' })
  }
  const seen = new Set()
  for (const s of sessions) {
    const k = s.title.toLowerCase()
    if (seen.has(k)) errors.push({ line: s.line, message: `Two sessions are both called “${s.title}”. Give each one its own title.` })
    seen.add(k)
  }
  return {
    group,
    sessions: sessions.map((s) => ({ title: s.title, mode: s.mode, id: s.id, body: s.bodyLines.join('\n'), bodyStart: s.bodyStart, line: s.line })),
    errors,
  }
}

/** The text for a group: its name, its sections, and each session with its questions (already as text). */
export function formatCourseText({ groupName, sectionNames = [], sessions }) {
  const out = [
    '// Edit this text and paste it back. Keep every id: line: it tells the app which session or question you are editing.',
    '// Delete an id: line (or write a new session or question without one) to make something new. Lines starting with // are ignored.',
    `GROUP: ${groupName}`,
  ]
  if (sectionNames.length) out.push(`SECTIONS: ${sectionNames.join('; ')}`)
  for (const s of sessions) {
    out.push('', `=== SESSION: ${s.title} ===`, `mode: ${s.mode}`, `id: ${s.id}`, '', s.text.trim())
  }
  return out.join('\n').trim() + '\n'
}

// ---------------------------------------------------------------------------
// The template people copy: the format, every question type, and the options (points, time) in one place.
// ---------------------------------------------------------------------------

const sim = (id) => TEMPLATES.find((t) => t.id === id).text.trim()

// numbers the questions in a pasted example 1, 2, 3... so a session reads in order
function renumber(text, from = 1) {
  let n = from
  return text.replace(/^(\s*)(\d+)([.)])(\s+\S)/gm, (_, sp, _old, dot, rest) => `${sp}${n++}${dot}${rest}`)
}

const EVERYDAY = `// --- Multiple choice: one right answer. Put * after the right choice. ---
1. Which account is debited when wages are accrued?
A. Cash
B. Wages Expense *
C. Wages Payable
D. Accounts Payable
points: 1 + 2
time: 90
explain: Wages are an expense when earned, so the debit goes to Wages Expense.

// --- Select all that apply: put * after every right choice (or write  type: multi ). Partial credit is automatic. ---
2. Which of these are current assets?
A. Cash *
B. Land
C. Accounts Receivable *
D. Inventory *
points: 1 + 3
time: 2 min

// --- A number. Add a tolerance with +/- if close is good enough. ---
3. How much wage expense should be accrued for 3 unpaid days at $180 per day?
answer: 540 +/- 1
points: 1 + 2
time: 60

// --- Short text. Separate every accepted answer with | ---
4. Name the account that holds amounts customers owe us.
answer: Accounts Receivable | A/R | Receivables
points: 1 + 1
time: 45

// --- A table in the question: write it with | between columns. The second line (dashes) is optional; : in it sets alignment. ---
// --- A picture: use the Add image button in the editor. It adds a line like  image: k7f3m2qa  (an AI can keep or delete that line). ---
5. Using the trial balance below, what is the total of the debit column?
| Account | Debit | Credit |
|---|---:|---:|
| Cash | 4,000 | |
| Equipment | 6,000 | |
| Accounts Payable | | 3,500 |
| Owner's Capital | | 6,500 |
answer: 10,000
points: 1 + 2
time: 60

// --- Open response: no answer line. Everyone who answers earns the participation points; you see a word cloud. ---
6. What is the muddiest point from today?
type: text
points: 1 + 0
time: none

// --- Matching: each  match: item | option  line is a pair. An option can be used more than once; option: adds a wrong choice. ---
${renumber(sim('matching'), 7).replace(/^explain:.*$/m, 'explain: Receivables are owed to us (an asset); payables are owed by us (a liability).')}

// --- Sorting: write the steps in the CORRECT order. Students see them shuffled. ---
${renumber(sim('sorting'), 8)}`

const PROBLEMS = `// --- Journal entry. Dr/Cr lines: account | amount. Amounts can be formulas using the variables from  let  lines. ---
// --- Every student gets their own random numbers, and partial credit is given for each part that's right. ---
${renumber(sim('adjusting'), 1)}

// --- T-accounts ---
${renumber(sim('taccount'), 4)}

// --- Financial statement. A cell starting with ? is one the student fills in. Rules: single or double. ---
${renumber(sim('statement'), 5)}

// --- A number computed from the variables ---
${renumber(sim('formula'), 6)}`

const QUIZ = `// --- A scenario shares one story and one set of numbers across several questions. ---
${sim('scenario')}`

export const POINTS_AND_TIME = `// POINTS   points: 1 + 2   1 point for answering plus 2 for a correct answer
//          points: 3       3 points for a correct answer only (or, with no right answer, 3 for answering)
//          points: 1 + 0   1 point just for answering (polls and open responses)
//          Leave it out to use your defaults from Instructor settings. (Game mode sets the defaults to a big total.)
// TIME     time: 90 or 90s, time: 2 min, time: 1:30, time: none   (5 seconds up to 1 hour; none = no limit)
//          In a quiz, the quiz has one timer; leave per-question times out.
// EXPLAIN  explain: shown to students after you reveal the answer
// ID       id: is written on export so an edit updates the same question. Leave it out for a new question.
// ESCAPE   a line in a question that starts with a word followed by a colon (like  Note: ) can be started with \\ instead`

/** The whole template: header, notes, and a couple of sample sessions that between them use every question type. */
export const COURSE_TEMPLATE = `// COURSE FORMAT. Copy all of this, fill it in (or ask an AI to), and paste it back into the app.
// Lines starting with // are notes and are ignored. GROUP is the course; SECTIONS are the teaching sections it is taught to
// (new ones are created for you). Each session starts with a === SESSION: Title === line. mode is live (one question at a time)
// or quiz (all questions at once with one timer). Questions are numbered 1. 2. 3. and restart in each session.
${POINTS_AND_TIME}

GROUP: Managerial Accounting
SECTIONS: ACCT 0301 Section 1 (MWF 9:00); ACCT 0301 Section 2 (MWF 10:00)

=== SESSION: Week 1: Everyday question types ===
mode: live

${EVERYDAY}

=== SESSION: Week 2: Accounting problems ===
mode: live

${PROBLEMS}

=== SESSION: Week 2 Quiz: Hartwell Consulting ===
mode: quiz

${QUIZ}
`

/** Just the question formats (for one session at a time): everything in the template without the group and session lines. */
export const QUESTION_TEMPLATE = `// QUESTION FORMAT. Copy this, change it, and paste it into the session. Lines starting with // are ignored.
${POINTS_AND_TIME}

${EVERYDAY}

${PROBLEMS}
`
