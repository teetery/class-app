// Turns a pasted list of questions into structured questions, and back.
// Used by the browser (live preview while typing) and by the server (the real
// thing), so both always agree on what a block of text means.
//
// FORMAT (everyday questions)
//
//   1. Which account is debited when wages are accrued?
//   A. Cash
//   B. Wages Expense *            <- an asterisk marks the correct choice
//   C. Wages Payable
//   points: 1 + 2                 <- 1 for answering, 2 more for being correct
//   time: 90                      <- seconds ("none" for no timer)
//
//   2. How much wage expense should be accrued?
//   answer: 12,500 +/- 1          <- a number, with an optional tolerance
//   explain: Wages are owed but unpaid, so the liability is Wages Payable.   <- shown after the answer
//
//   3. Name the account that holds amounts customers owe us.
//   answer: Accounts Receivable | A/R     <- accepted answers, separated by |
//
// FORMAT (accounting problems; see lib/simTemplates.js for full examples)
//
//   Scenario: Hartwell Consulting         <- shared background and numbers
//   Hartwell owes its staff for {days} days at ${rate} a day.
//   let rate = random 150..250 step 10    <- every student gets their own numbers
//   let days = random 2..4
//
//   1. Record the adjusting entry for accrued wages.
//   type: journal
//   entry: Dec 31
//   Dr Wages Expense | rate * days
//   Cr Wages Payable | rate * days
//
// Other lines: type: (mc | number | text | journal | taccount | statement),
// id: (written back by the editor so edits stay attached to the right
// question). A line that would be mistaken for syntax can be escaped with a
// leading backslash.

import { parseNumeric } from './format.js'
import { checkSim, evalExpr, exprNames, makeEnv, parseVarDef, textProblems } from './sim.js'

const START = /^\s*(?:q(?:uestion)?\s*)?(\d+)\s*[.):]\s+(\S.*)$/i
const CHOICE = /^\s*\(?([A-Ha-h])[.)]\s+(\S.*)$/
const META = /^\s*(points?|pts|time|timer|answer|ans|explain|explanation|image|match|option|step|type|id|entry|account|ask|title|subtitle|columns|row|heading|accounts|numbers|tolerance)\s*:\s*(.*)$/i
const SCENARIO = /^\s*scenario\s*:\s*(.*)$/i
const LET = /^\s*let\s+([A-Za-z_]\w*)\s*=\s*(\S.*)$/i
const LEDGER = /^\s*(dr|cr|debit|credit)\.?\s+(\S.*?)\s*\|\s*(\S.*)$/i
const ID_OK = /^[A-Za-z0-9_-]{1,64}$/

export const MAX_CHOICES = 8
// "type: multi" is a multiple-choice question where students may pick several (also what several * marks mean)
const MULTI_WORDS = new Set(['multi', 'multiple', 'select all', 'select all that apply', 'checkboxes'])

const KINDS = {
  mc: 'mc', choice: 'mc', 'multiple choice': 'mc',
  number: 'numeric', numeric: 'numeric', num: 'numeric',
  text: 'text', short: 'text', 'short text': 'text',
  journal: 'journal', 'journal entry': 'journal', 'journal entries': 'journal', adjusting: 'journal', 'adjusting entries': 'journal',
  match: 'match', matching: 'match', pairs: 'match', sort: 'sort', sorting: 'sort', order: 'sort', ordering: 'sort',
  taccount: 'taccount', 't-account': 'taccount', 't-accounts': 'taccount', taccounts: 'taccount', 't accounts': 'taccount',
  statement: 'statement', 'financial statement': 'statement',
}

function parseTime(raw) {
  const s = raw.trim().toLowerCase()
  if (['none', 'off', 'no', 'unlimited', '0'].includes(s)) return 0
  let m
  let secs = null
  if ((m = /^(\d+)\s*(?:s|sec|secs|second|seconds)?$/.exec(s))) secs = Number(m[1])
  else if ((m = /^(\d+)\s*(?:m|min|mins|minute|minutes)$/.exec(s))) secs = Number(m[1]) * 60
  else if ((m = /^(\d+):(\d{2})$/.exec(s))) secs = Number(m[1]) * 60 + Number(m[2])
  if (secs === null) return null
  return secs === 0 ? 0 : secs >= 5 && secs <= 3600 ? secs : null
}

function parsePoints(raw) {
  const parts = raw.split('+').map((p) => p.trim())
  const nums = parts.map((p) => (/^\d+(\.\d+)?$/.test(p) ? Number(p) : NaN))
  if (nums.some(Number.isNaN) || nums.length > 2) return null
  return nums.length === 2 ? { participation: nums[0], correct: nums[1] } : { correct: nums[0] }
}

// "12,500", "12,500 ± 1", "rate * days ± 1" (a formula using the question's variables), or short text.
function parseAnswerLine(raw, known) {
  const tol = /^(.+?)\s*(?:\+\/-|\+-|±|within)\s*(.+)$/i.exec(raw)
  const base = (tol ? tol[1] : raw).trim()
  const tolerance = tol ? parseNumeric(tol[2]) : 0
  const value = parseNumeric(base)
  if (value !== null && !base.includes('|')) {
    if (tolerance === null || tolerance < 0) return { error: 'The tolerance after ± must be a number.' }
    return { numeric: { value, tolerance } }
  }
  // a formula: only if it parses and every name in it is a variable defined for this question
  if (known && !base.includes('|')) {
    try {
      const names = exprNames(base)
      if ([...names].every((n) => known.has(n))) {
        if (tolerance === null || tolerance < 0) return { error: 'The tolerance after ± must be a number.' }
        return { numeric: { value: base, tolerance } }
      }
    } catch {
      /* not a formula: treat it as text */
    }
  }
  const accepted = raw.split('|').map((a) => a.trim()).filter(Boolean)
  return accepted.length ? { text: { accepted } } : { error: 'Write the correct answer after "answer:".' }
}

const splitNames = (raw) => raw.split(/\s+\/\s+/).map((n) => n.trim()).filter(Boolean)

/**
 * @param {string} text
 * @param {{participation:number, correct:number}} defaults  used when a block has no points: line
 * @returns {{questions: object[], scenarios: object[], errors: {line:number, message:string}[]}}
 */
export function parseQuestionText(text, defaults = { participation: 1, correct: 1 }) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const blocks = [] // questions and orphans, in order
  const scenarioBlocks = []
  let cur = null
  let currentScenario = null

  lines.forEach((line, i) => {
    const lineNo = i + 1
    const escaped = /^\s*\\/.test(line)
    const body = escaped ? line.replace(/^\s*\\/, '') : line

    if (!escaped) {
      const sc = SCENARIO.exec(line)
      if (sc) {
        if (/^(none|end|off)$/i.test(sc[1].trim())) {
          currentScenario = null
          cur = null
        } else {
          cur = { type: 'scenario', line: lineNo, title: sc[1].trim(), text: [], lets: [], meta: [] }
          scenarioBlocks.push(cur)
          currentScenario = cur
        }
        return
      }
      const start = START.exec(line)
      if (start) {
        cur = { type: 'question', line: lineNo, scenario: currentScenario, promptLines: [start[2].trim()], choices: [], items: [], lets: [], lastChoice: -1 }
        blocks.push(cur)
        return
      }
    }
    if (!cur) {
      if (line.trim()) blocks.push((cur = { type: 'orphan', line: lineNo }))
      else return
    }
    if (cur.type === 'orphan') return

    if (cur.type === 'scenario') {
      if (!escaped) {
        const l = LET.exec(line)
        if (l) {
          cur.lets.push({ name: l[1], def: l[2].trim(), line: lineNo })
          return
        }
        const m = META.exec(line)
        if (m && ['id', 'numbers'].includes(m[1].toLowerCase())) {
          cur.meta.push({ key: m[1].toLowerCase(), value: m[2].trim(), line: lineNo })
          return
        }
      }
      cur.text.push(body.trimEnd())
      return
    }

    // a question
    if (!escaped) {
      const l = LET.exec(line)
      if (l) {
        cur.lets.push({ name: l[1], def: l[2].trim(), line: lineNo })
        cur.lastChoice = -1
        return
      }
      const meta = META.exec(line)
      if (meta) {
        cur.items.push({ key: meta[1].toLowerCase(), value: meta[2].trim(), line: lineNo })
        cur.lastChoice = -1
        return
      }
      const led = LEDGER.exec(line)
      if (led) {
        cur.items.push({ key: /^d/i.test(led[1]) ? 'dr' : 'cr', account: led[2].trim(), amount: led[3].trim(), line: lineNo })
        cur.lastChoice = -1
        return
      }
      const ch = CHOICE.exec(line)
      if (ch && ch[1].toUpperCase() === String.fromCharCode(65 + cur.choices.length)) {
        cur.choices.push({ text: ch[2].trim(), line: lineNo })
        cur.lastChoice = cur.choices.length - 1
        return
      }
    }
    if (cur.lastChoice >= 0 && body.trim()) cur.choices[cur.lastChoice].text += ' ' + body.trim()
    else cur.promptLines.push(body.trim())
  })

  const errors = []
  const err = (line, message) => errors.push({ line, message })

  // -------------------------------------------------------------- scenarios
  const scenarios = []
  for (const sb of scenarioBlocks) {
    const before = errors.length
    sb.defs = []
    const seen = new Set()
    for (const l of sb.lets) {
      if (seen.has(l.name)) err(l.line, `“${l.name}” is defined twice in this scenario.`)
      seen.add(l.name)
      try {
        parseVarDef(l.def)
        sb.defs.push({ name: l.name, def: l.def })
      } catch (e) {
        err(l.line, `${l.name}: ${e.message}`)
      }
    }
    sb.same = false
    sb.id = null
    for (const m of sb.meta) {
      if (m.key === 'numbers') {
        if (/^same$/i.test(m.value)) sb.same = true
        else if (!/^(different|each|random)$/i.test(m.value)) err(m.line, 'numbers: should be “same” or “different”.')
      } else if (ID_OK.test(m.value)) sb.id = m.value
      else err(m.line, 'The id line is not valid. Delete it to make this a new scenario.')
    }
    if (!sb.title) err(sb.line, 'Give the scenario a name, like “Scenario: Hartwell Consulting”.')
    sb.background = sb.text.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    if (errors.length === before) {
      try {
        const env = makeEnv(sb.defs, 'check|scenario')
        for (const msg of textProblems(sb.background, env)) err(sb.line, `In the background, ${msg}`)
      } catch (e) {
        err(sb.line, e.message)
      }
    }
    sb.valid = errors.length === before
    if (sb.valid) {
      sb.outIndex = scenarios.length
      scenarios.push({ id: sb.id, title: sb.title, background: sb.background, defs: sb.defs, same: sb.same, line: sb.line })
    }
  }

  // -------------------------------------------------------------- questions
  const questions = []

  for (const b of blocks) {
    if (b.type === 'orphan') {
      err(b.line, 'This line is not part of a question. Start each question with a number, like "1. Question text".')
      continue
    }
    const label = `Question at line ${b.line}`
    const before = errors.length
    const prompt = b.promptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    const E = (message, line = b.line) => err(line, message)

    // single-value lines (points, time, answer, type, ...)
    const ORDERED = ['entry', 'account', 'row', 'heading', 'dr', 'cr', 'match', 'option', 'step']
    const meta = {}
    for (const it of b.items) {
      if (ORDERED.includes(it.key)) continue
      const k = it.key === 'pts' || it.key === 'point' ? 'points' : it.key === 'ans' ? 'answer' : it.key === 'timer' ? 'time' : it.key === 'explanation' ? 'explain' : it.key
      if (meta[k]) E(`${label}: "${it.key}:" appears twice.`, it.line)
      meta[k] = it
    }

    // variables: this question's own, on top of its scenario's
    const sc = b.scenario
    const scenarioOk = !sc || sc.valid
    const ownDefs = []
    const ownSeen = new Set()
    for (const l of b.lets) {
      if (ownSeen.has(l.name)) E(`${label}: “${l.name}” is defined twice.`, l.line)
      ownSeen.add(l.name)
      try {
        parseVarDef(l.def)
        ownDefs.push({ name: l.name, def: l.def })
      } catch (e) {
        E(`${l.name}: ${e.message}`, l.line)
      }
    }
    const scenarioDefs = sc && sc.valid ? sc.defs : []
    const known = scenarioOk ? new Set([...scenarioDefs.map((d) => d.name), ...ownDefs.map((d) => d.name)]) : null
    const hasVars = known === null || known.size > 0
    let same = false
    if (meta.numbers) {
      if (/^same$/i.test(meta.numbers.value)) same = true
      else if (!/^(different|each|random)$/i.test(meta.numbers.value)) E(`${label}: numbers: should be “same” or “different”.`, meta.numbers.line)
    }
    let tolerance
    if (meta.tolerance) {
      tolerance = parseNumeric(meta.tolerance.value)
      if (tolerance === null || tolerance < 0) {
        E(`${label}: tolerance should be a number, like 0.01 or 1.`, meta.tolerance.line)
        tolerance = undefined
      }
    }

    // a formula must only use names this question can see
    const formulaOk = (src, line) => {
      try {
        const names = exprNames(src)
        let ok = true
        for (const n of names) {
          if (known && !known.has(n)) {
            E(`Unknown name “${n}”. Define it with “let ${n} = …” first.`, line)
            ok = false
          }
        }
        return ok
      } catch (e) {
        E(e.message, line)
        return false
      }
    }

    // ---- kind ----
    let kind = null
    let wantsMulti = false
    if (meta.type) {
      const word = meta.type.value.toLowerCase().trim()
      kind = KINDS[word] || (MULTI_WORDS.has(word) ? 'mc' : null)
      wantsMulti = MULTI_WORDS.has(word)
      if (!kind) E(`${label}: type must be mc, multi, number, text, match, sort, journal, taccount, or statement.`, meta.type.line)
    }
    const hasLedger = b.items.some((it) => ['entry', 'dr', 'cr'].includes(it.key))
    if (!kind && b.items.some((it) => it.key === 'match')) kind = 'match'
    if (!kind && b.items.some((it) => it.key === 'step')) kind = 'sort'
    if (!kind) {
      if (b.items.some((it) => ['row', 'heading'].includes(it.key))) kind = 'statement'
      else if (b.items.some((it) => it.key === 'account' || it.key === 'ask')) kind = 'taccount'
      else if (hasLedger) kind = 'journal'
    }
    const sim = kind === 'journal' || kind === 'taccount' || kind === 'statement'

    // ---- choices ----
    let choices = null
    let correct = null
    const marked = []
    if (b.choices.length) {
      if (b.choices.length < 2) E(`${label}: a multiple choice question needs at least two choices (A, B, ...).`)
      if (b.choices.length > MAX_CHOICES) E(`${label}: no more than ${MAX_CHOICES} choices.`)
      choices = b.choices.map((c, idx) => {
        const m = /^(.*?)\s*\*\s*$/.exec(c.text)
        if (m) {
          marked.push(idx)
          return m[1].trim()
        }
        return c.text
      })
      if (choices.some((c) => !c)) E(`${label}: a choice is empty.`)
      if (kind && kind !== 'mc') E(`${label}: choices only work with type: mc.`)
      kind = 'mc'
      // one * is a normal question; several are "select all that apply" (graded with partial credit)
      if (marked.length === 1) correct = { index: marked[0] }
      else if (marked.length > 1) correct = { indexes: marked }
      if (meta.answer) E(`${label}: use * to mark the correct choice, not "answer:".`, meta.answer.line)
    } else if (kind === 'mc') {
      E(`${label}: type: mc needs choices (A, B, ...).`)
    }

    // ---- number / text ----
    let spec = kind === 'mc' && (wantsMulti || marked.length > 1) ? { multi: true } : null
    if (sim) {
      if (meta.answer) E(`${label}: accounting problems are graded from their entries, rows, or accounts, not "answer:".`, meta.answer.line)
      spec = buildSim(kind, b, meta, tolerance, { E, label, formulaOk, scenarioOk })
      if (spec) correct = { sim: true }
    } else if (kind === 'match' || kind === 'sort') {
      if (meta.answer) E(`${label}: ${kind} questions are graded from their ${kind === 'match' ? 'match:' : 'step:'} lines, not "answer:".`, meta.answer.line)
      const built = kind === 'match' ? buildMatch(b, { E, label }) : buildSort(b, { E, label })
      if (built) {
        choices = built.choices
        correct = built.correct
        spec = built.spec
      }
    } else if (kind !== 'mc') {
      if (meta.answer) {
        const a = parseAnswerLine(meta.answer.value, known)
        if (a.error) {
          E(`${label}: ${a.error}`, meta.answer.line)
        } else if (kind === 'numeric') {
          if (a.numeric) correct = a.numeric
          else E(`${label}: the answer for a number question must be a number.`, meta.answer.line)
        } else if (kind === 'text') {
          correct = { accepted: a.text ? a.text.accepted : [meta.answer.value.trim()] }
        } else if (a.numeric) {
          kind = 'numeric'
          correct = a.numeric
        } else {
          kind = 'text'
          correct = a.text
        }
      }
      if (!kind) kind = 'text' // no choices, no answer: an open-response question
      if (kind === 'numeric' && correct && typeof correct.value === 'string') {
        // check the formula answer on sample numbers
        try {
          const env = makeEnv(ownDefs, 'check|q', makeEnv(scenarioDefs, 'check|s'))
          evalExpr(correct.value, env)
        } catch (e) {
          E(`${label}: ${e.message}`, meta.answer.line)
        }
      }
    }

    if (!prompt) E(`${label}: the question text is empty.`)
    if (prompt.length > 2000) E(`${label}: the question is longer than 2000 characters.`)
    if (hasVars && known) {
      try {
        const env = makeEnv(ownDefs, 'check|q', makeEnv(scenarioDefs, 'check|s'))
        for (const msg of textProblems(prompt, env)) E(`${label}: in the question text, ${msg}`)
      } catch {
        /* the variable errors are reported above */
      }
    }

    // ---- points ----
    let pp = defaults.participation
    let pc = correct ? defaults.correct : 0
    if (meta.points) {
      const p = parsePoints(meta.points.value)
      if (!p) {
        E(`${label}: points should look like "1 + 2" (for answering + for correct) or "2".`, meta.points.line)
      } else if (p.participation !== undefined) {
        pp = p.participation
        pc = p.correct
        if (pc > 0 && !correct) E(`${label}: it has points for a correct answer, but no correct answer is marked.`, meta.points.line)
      } else if (correct) {
        pp = 0
        pc = p.correct
      } else {
        pp = p.correct
        pc = 0
      }
    }
    if (pp > 100000 || pc > 100000) E(`${label}: points can't be more than 100000.`)

    // ---- timer ----
    let timer = null
    if (meta.time) {
      timer = parseTime(meta.time.value)
      if (timer === null) E(`${label}: time should be seconds (5 to 3600), like 90, 1:30, 2m, or "none".`, meta.time.line)
    }

    // ---- explanation (shown to students once the answer is shown) ----
    let explanation = null
    if (meta.explain) {
      const text = meta.explain.value.trim()
      if (!text) E(`${label}: explain: needs some text after the colon.`, meta.explain.line)
      else if (text.length > 1000) E(`${label}: the explanation is longer than 1000 characters.`, meta.explain.line)
      else explanation = text
    }

    // ---- an uploaded picture shown with the question ----
    let image = null
    if (meta.image) {
      if (ID_OK.test(meta.image.value.trim())) image = meta.image.value.trim()
      else E(`${label}: image: should be the id of an uploaded picture (add one with the Add image button). Delete the line for no picture.`, meta.image.line)
    }

    // ---- id ----
    let id = null
    if (meta.id) {
      if (ID_OK.test(meta.id.value)) id = meta.id.value
      else E(`${label}: the id line is not valid. Delete it to make this a new question.`, meta.id.line)
    }

    // a final try with sample numbers (balance, formulas) once the pieces are individually valid
    if (spec && errors.length === before && known) {
      for (const msg of checkSim(kind, spec, ownDefs, scenarioDefs, prompt)) E(`${label}: ${msg}`)
    }

    if (errors.length === before) {
      questions.push({
        id,
        kind,
        prompt,
        choices,
        correct,
        points_participation: pp,
        points_correct: pc,
        timer_seconds: timer,
        explanation,
        image,
        spec,
        defs: ownDefs,
        same,
        scenario: sc && sc.valid ? sc.outIndex : null,
        line: b.line,
      })
    }
  }

  return { questions, scenarios, errors }
}

// ---------------------------------------------------------------------------
// Matching and sorting questions
// ---------------------------------------------------------------------------

const MAX_ITEMS = 10
const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

//   type: match
//   match: Cash | Asset              (an option can be used more than once: that is how you sort things into categories)
//   match: Wages Payable | Liability
//   option: Equity                   (an extra choice that nothing matches, to make it harder)
function buildMatch(b, { E, label }) {
  const pairs = b.items.filter((it) => it.key === 'match').map((it) => ({ line: it.line, parts: it.value.split('|').map((x) => x.trim()) }))
  const good = []
  for (const p of pairs) {
    if (p.parts.length !== 2 || !p.parts[0] || !p.parts[1]) E(`${label}: write each pair as  match: item | option`, p.line)
    else good.push(p)
  }
  if (pairs.length < 2) E(`${label}: a matching question needs at least two match: lines.`)
  if (good.length > MAX_ITEMS) E(`${label}: no more than ${MAX_ITEMS} items to match.`)
  const items = good.map((p) => p.parts[0])
  items.forEach((it, i) => {
    if (items.findIndex((x) => sameText(x, it)) !== i) E(`${label}: “${it}” appears twice; each item should be different.`, good[i].line)
  })
  const options = []
  const indexOf = (text) => {
    let i = options.findIndex((o) => sameText(o, text))
    if (i < 0) {
      options.push(text)
      i = options.length - 1
    }
    return i
  }
  const map = good.map((p) => indexOf(p.parts[1]))
  for (const it of b.items.filter((x) => x.key === 'option')) {
    if (!it.value.trim()) E(`${label}: option: needs some text.`, it.line)
    else indexOf(it.value.trim())
  }
  if (options.length < 2) E(`${label}: matching needs at least two different options (the part after the |).`)
  if (options.length > 12) E(`${label}: no more than 12 options.`)
  if (items.length < 2 || options.length < 2) return null
  return { choices: options, spec: { items }, correct: { map } }
}

//   type: sort
//   step: Record transactions in the journal   (write the steps in the RIGHT order: students see them shuffled)
//   step: Post to the ledger
function buildSort(b, { E, label }) {
  const steps = b.items.filter((it) => it.key === 'step')
  if (b.items.some((it) => it.key === 'option')) E(`${label}: option: lines are for matching questions.`)
  for (const s of steps) if (!s.value.trim()) E(`${label}: step: needs some text.`, s.line)
  if (steps.length < 2) E(`${label}: a sorting question needs at least two step: lines, written in the correct order.`)
  if (steps.length > MAX_ITEMS) E(`${label}: no more than ${MAX_ITEMS} steps.`)
  const texts = steps.map((s) => s.value.trim())
  texts.forEach((t, i) => {
    if (t && texts.findIndex((x) => sameText(x, t)) !== i) E(`${label}: “${t}” appears twice; each step should be different.`, steps[i].line)
  })
  if (texts.length < 2 || texts.some((t) => !t)) return null
  return { choices: texts, spec: null, correct: { order: texts.map((_, i) => i) } }
}

// ---------------------------------------------------------------------------
// Accounting problems: build the spec from a block's ordered lines
// ---------------------------------------------------------------------------

function buildSim(kind, b, meta, tolerance, { E, label, formulaOk, scenarioOk }) {
  const check = (src, line) => (scenarioOk ? formulaOk(src, line) : true)
  const spec = { tolerance }

  // entries (journal and T-account problems)
  const entries = []
  let curEntry = null
  for (const it of b.items) {
    if (it.key === 'entry') {
      curEntry = { label: it.value, lines: [] }
      entries.push(curEntry)
    } else if (it.key === 'dr' || it.key === 'cr') {
      if (!curEntry) {
        curEntry = { label: '', lines: [] }
        entries.push(curEntry)
      }
      const names = splitNames(it.account)
      if (names.length === 0) E(`${label}: a ${it.key === 'dr' ? 'Dr' : 'Cr'} line needs an account name.`, it.line)
      check(it.amount, it.line)
      curEntry.lines.push({ side: it.key === 'dr' ? 'D' : 'C', names, amount: it.amount })
    }
  }

  if (kind === 'journal' || kind === 'taccount') {
    if (b.items.some((it) => ['row', 'heading'].includes(it.key))) E(`${label}: row: and heading: lines are for type: statement.`)
    if (kind === 'journal' && b.items.some((it) => it.key === 'account')) E(`${label}: account: lines are for type: taccount.`)
    spec.entries = entries
  }

  if (kind === 'journal') {
    spec.accounts = null
    if (meta.accounts) {
      const list = meta.accounts.value.split(',').map((a) => a.trim()).filter(Boolean)
      if (list.length < 2) E(`${label}: accounts: needs a comma-separated list of at least two accounts.`, meta.accounts.line)
      spec.accounts = list
    }
  }

  if (kind === 'taccount') {
    const ask = meta.ask ? meta.ask.value.toLowerCase() : 'postings'
    if (!['postings', 'balance'].includes(ask)) E(`${label}: ask: should be “postings” or “balance”.`, meta.ask?.line)
    spec.ask = ask === 'balance' ? 'balance' : 'postings'
    spec.accounts = []
    for (const it of b.items.filter((x) => x.key === 'account')) {
      const [namePart, ...rest] = it.value.split('|')
      const names = splitNames(namePart)
      if (names.length === 0) {
        E(`${label}: an account: line needs a name.`, it.line)
        continue
      }
      let begin = null
      if (rest.length) {
        const m = /^begin\s+(dr|cr|debit|credit)\.?\s+(\S.*)$/i.exec(rest.join('|').trim())
        if (!m) E(`${label}: after the account name, write “begin Dr 5000” or “begin Cr 5000”.`, it.line)
        else {
          check(m[2].trim(), it.line)
          begin = { side: /^d/i.test(m[1]) ? 'D' : 'C', amount: m[2].trim() }
        }
      }
      spec.accounts.push({ names, begin })
    }
  }

  if (kind === 'statement') {
    spec.title = meta.title ? meta.title.value : ''
    spec.subtitle = meta.subtitle ? meta.subtitle.value : ''
    let columns = ['']
    if (meta.columns) {
      columns = meta.columns.value.split(',').map((c) => c.trim())
      if (columns.length > 3 || columns.some((c) => !c)) {
        E(`${label}: columns: needs one to three names separated by commas, like “Debit, Credit”.`, meta.columns.line)
        columns = ['']
      }
    }
    spec.columns = columns
    spec.rows = []
    for (const it of b.items) {
      if (it.key === 'heading') {
        spec.rows.push({ type: 'heading', label: it.value })
      } else if (it.key === 'row') {
        const parts = it.value.split('|').map((p) => p.trim())
        const m = /^(>*)\s*(.*)$/.exec(parts[0])
        let rule = 'none'
        const rest = parts.slice(1)
        if (rest.length && /^(single|double|total)$/i.test(rest[rest.length - 1])) {
          rule = /^double$/i.test(rest.pop()) ? 'double' : 'single'
        }
        if (rest.length > columns.length) E(`${label}: this row has ${rest.length} values but there ${columns.length === 1 ? 'is 1 column' : `are ${columns.length} columns`}.`, it.line)
        const cells = columns.map((_, ci) => parseCell(rest[ci], it.line, check, E, label))
        spec.rows.push({ type: 'row', label: m[2], indent: Math.min(3, m[1].length), rule, cells })
      }
    }
    if (spec.rows.length === 0) E(`${label}: add the statement's rows with “row: Label | value”.`)
  }

  return spec
}

function parseCell(raw, line, check, E, label) {
  const s = (raw ?? '').trim()
  if (s === '' || s === '-') return { mode: 'empty' }
  if (s.startsWith('?')) {
    let abs = false
    let expr = s.slice(1)
    if (expr.startsWith('~')) {
      abs = true
      expr = expr.slice(1)
    }
    expr = expr.trim()
    if (!expr) {
      E(`${label}: a ? cell needs its correct value after it, like “? rev - wages”.`, line)
      return { mode: 'empty' }
    }
    check(expr, line)
    return { mode: 'blank', expr, abs }
  }
  check(s, line)
  return { mode: 'given', expr: s }
}

// ---------------------------------------------------------------------------
// Back to text
// ---------------------------------------------------------------------------

const needsEscape = (line) => START.test(line) || META.test(line) || CHOICE.test(line) || SCENARIO.test(line) || LET.test(line) || LEDGER.test(line)

const num = (n) => String(Number(n))

function formatSim(q, out) {
  const s = q.spec
  const entryLines = (entries) => {
    for (const e of entries) {
      out.push(`entry: ${e.label}`)
      for (const l of e.lines) out.push(`${l.side === 'D' ? 'Dr' : 'Cr'} ${l.names.join(' / ')} | ${l.amount}`)
    }
  }
  if (q.kind === 'journal') {
    if (s.accounts) out.push(`accounts: ${s.accounts.join(', ')}`)
    entryLines(s.entries)
  } else if (q.kind === 'taccount') {
    out.push(`ask: ${s.ask}`)
    for (const a of s.accounts) {
      out.push(`account: ${a.names.join(' / ')}${a.begin ? ` | begin ${a.begin.side === 'D' ? 'Dr' : 'Cr'} ${a.begin.amount}` : ''}`)
    }
    entryLines(s.entries)
  } else {
    if (s.title) out.push(`title: ${s.title}`)
    if (s.subtitle) out.push(`subtitle: ${s.subtitle}`)
    if (s.columns.length > 1 || s.columns[0]) out.push(`columns: ${s.columns.join(', ')}`)
    for (const r of s.rows) {
      if (r.type === 'heading') {
        out.push(`heading: ${r.label}`)
        continue
      }
      const cells = r.cells.map((c) => (c.mode === 'given' ? c.expr : c.mode === 'blank' ? `${c.abs ? '?~' : '?'} ${c.expr}` : '-'))
      while (cells.length > 1 && cells[cells.length - 1] === '-') cells.pop()
      const tail = cells.length === 1 && cells[0] === '-' ? [] : cells
      out.push(`row: ${'>'.repeat(r.indent || 0)}${r.indent ? ' ' : ''}${[r.label, ...tail, ...(r.rule !== 'none' ? [r.rule] : [])].join(' | ')}`)
    }
  }
  if (typeof s.tolerance === 'number') out.push(`tolerance: ${num(s.tolerance)}`)
}

/**
 * questions: each has kind, prompt, points, spec, defs, and either `scenario_id` (from the
 * database) or `scenario` (an index into `scenarios`, from parseQuestionText).
 * scenarios: each has title, background, defs, same, and optionally an id.
 */
export function formatQuestions(questions, scenarios = []) {
  const byId = new Map(scenarios.filter((s) => s.id).map((s) => [s.id, s]))
  const scenarioOf = (q) => (q.scenario_id ? byId.get(q.scenario_id) || null : Number.isInteger(q.scenario) ? scenarios[q.scenario] || null : null)

  const blocks = []
  let prev = null
  questions.forEach((q, i) => {
    const sc = scenarioOf(q)
    if (sc !== prev) {
      if (sc) {
        const head = [`Scenario: ${sc.title}`]
        if (sc.id) head.push(`id: ${sc.id}`)
        if (sc.same) head.push('numbers: same')
        if (sc.background) head.push(...sc.background.split('\n').map((l) => (needsEscape(l) ? '\\' + l : l)))
        for (const d of sc.defs || []) head.push(`let ${d.name} = ${d.def}`)
        blocks.push(head.join('\n'))
      } else {
        blocks.push('Scenario: none')
      }
      prev = sc
    }

    const lines = String(q.prompt).split('\n')
    const out = [`${i + 1}. ${lines[0]}`]
    for (const extra of lines.slice(1)) out.push(needsEscape(extra) ? '\\' + extra : extra)
    for (const d of q.defs || []) out.push(`let ${d.name} = ${d.def}`)
    if (q.same) out.push('numbers: same')

    if (q.kind === 'mc') {
      if (q.spec?.multi && !q.correct) out.push('type: multi') // a poll that allows several (with marks, the stars already say so)
      ;(q.choices || []).forEach((c, idx) => {
        const mark = q.correct && (q.correct.index === idx || (q.correct.indexes || []).includes(idx)) ? ' *' : ''
        out.push(`${String.fromCharCode(65 + idx)}. ${c}${mark}`)
      })
    } else if (q.kind === 'match') {
      out.push('type: match')
      const items = q.spec?.items || []
      const map = q.correct?.map || []
      items.forEach((it, i) => out.push(`match: ${it} | ${(q.choices || [])[map[i]] ?? ''}`))
      ;(q.choices || []).forEach((o, i) => {
        if (!map.includes(i)) out.push(`option: ${o}`)
      })
    } else if (q.kind === 'sort') {
      out.push('type: sort')
      for (const c of q.choices || []) out.push(`step: ${c}`)
    } else if (q.kind === 'numeric') {
      if (q.correct) {
        const tol = Number(q.correct.tolerance || 0)
        const v = typeof q.correct.value === 'number' ? num(q.correct.value) : q.correct.value // a number, or a formula
        out.push(`answer: ${v}${tol > 0 ? ` ± ${num(tol)}` : ''}`)
      } else out.push('type: number')
    } else if (q.kind === 'text') {
      if (q.correct) {
        const accepted = (q.correct.accepted || []).join(' | ')
        out.push(parseNumeric(accepted) !== null ? `type: text\nanswer: ${accepted}` : `answer: ${accepted}`)
      }
    } else {
      out.push(`type: ${q.kind}`)
      formatSim(q, out)
    }

    out.push(`points: ${num(q.points_participation)} + ${num(q.points_correct)}`)
    if (q.timer_seconds !== null && q.timer_seconds !== undefined) {
      out.push(`time: ${q.timer_seconds === 0 ? 'none' : q.timer_seconds}`)
    }
    if (q.explanation) out.push(`explain: ${String(q.explanation).replace(/\s*\n\s*/g, ' ')}`)
    if (q.image) out.push(`image: ${q.image}`)
    if (q.id) out.push(`id: ${q.id}`)
    blocks.push(out.join('\n'))
  })
  return blocks.join('\n\n')
}
