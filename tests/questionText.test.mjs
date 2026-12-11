// Run with:  node tests/questionText.test.mjs
// Tests the parser that turns pasted text into questions (and back).

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-qt-'))
fs.mkdirSync(path.join(work, 'lib'), { recursive: true })
for (const f of ['questionText.js', 'format.js', 'sim.js', 'simTemplates.js']) fs.copyFileSync(path.join(root, 'lib', f), path.join(work, 'lib', f))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')
const { parseQuestionText, formatQuestions } = await import(pathToFileURL(path.join(work, 'lib/questionText.js')).href)

const D = { participation: 1, correct: 1 }

const sample = `1. Which account is debited when wages are accrued?
A. Cash
B. Wages Expense *
C. Wages Payable
D. Revenue
points: 1 + 2
time: 90

2. How much wage expense should be accrued?
Show your work on paper first.
answer: 12,500 +/- 1

3) Name the account for amounts customers owe us.
answer: Accounts Receivable | A/R
points: 3

Q4: How confident are you?
A. Very
B. Not yet
time: none

5. Explain accrual accounting in a sentence.`

const { questions: q, errors } = parseQuestionText(sample, D)
assert.deepEqual(errors, [])
assert.equal(q.length, 5)

assert.equal(q[0].kind, 'mc'); assert.deepEqual(q[0].choices, ['Cash','Wages Expense','Wages Payable','Revenue'])
assert.deepEqual(q[0].correct, { index: 1 }); assert.equal(q[0].points_participation, 1); assert.equal(q[0].points_correct, 2); assert.equal(q[0].timer_seconds, 90)

assert.equal(q[1].kind, 'numeric'); assert.deepEqual(q[1].correct, { value: 12500, tolerance: 1 })
assert.equal(q[1].prompt, 'How much wage expense should be accrued?\nShow your work on paper first.')
assert.equal(q[1].points_participation, 1); assert.equal(q[1].points_correct, 1)   // defaults

assert.equal(q[2].kind, 'text'); assert.deepEqual(q[2].correct, { accepted: ['Accounts Receivable', 'A/R'] })
assert.equal(q[2].points_participation, 0); assert.equal(q[2].points_correct, 3)   // single number = correct points

assert.equal(q[3].kind, 'mc'); assert.equal(q[3].correct, null)                    // poll
assert.equal(q[3].points_participation, 1); assert.equal(q[3].points_correct, 0)   // no right answer, so no "correct" points
assert.equal(q[3].timer_seconds, 0)

assert.equal(q[4].kind, 'text'); assert.equal(q[4].correct, null); assert.equal(q[4].timer_seconds, null)

// round trip
const text = formatQuestions(q.map((x, i) => ({ ...x, id: 'id' + i })))
const again = parseQuestionText(text, D)
assert.deepEqual(again.errors, [])
assert.deepEqual(again.questions.map(({ line, ...r }) => r), q.map(({ line, id, ...r }, i) => ({ ...r, id: 'id' + i })).map(r => ({ id: r.id, ...r })))
assert.equal(formatQuestions(again.questions), text, 'formatting is stable')

// tolerances and number formats
for (const [raw, v, t] of [['$12,500.50', 12500.5, 0], ['(3,200)', -3200, 0], ['100 ± 0.5', 100, 0.5], ['100 within 2', 100, 2], ['-7 +- 1', -7, 1]]) {
  const r = parseQuestionText(`1. x\nanswer: ${raw}`, D)
  assert.deepEqual(r.errors, [], raw)
  assert.deepEqual(r.questions[0].correct, { value: v, tolerance: t }, raw)
}
// text answer that looks numeric stays text when asked
const t1 = parseQuestionText('1. Year?\ntype: text\nanswer: 2024', D).questions[0]
assert.equal(t1.kind, 'text'); assert.deepEqual(t1.correct, { accepted: ['2024'] })
assert.equal(parseQuestionText(formatQuestions([t1]), D).questions[0].kind, 'text', 'numeric-looking text survives a round trip')
// ungraded number question
const n1 = parseQuestionText('1. Your estimate?\ntype: number', D).questions[0]
assert.equal(n1.kind, 'numeric'); assert.equal(n1.correct, null); assert.equal(n1.points_correct, 0)
assert.equal(parseQuestionText(formatQuestions([n1]), D).questions[0].kind, 'numeric')

// time formats
for (const [raw, secs] of [['45', 45], ['45s', 45], ['2m', 120], ['1:30', 90], ['none', 0], ['OFF', 0]]) {
  assert.equal(parseQuestionText(`1. x\ntime: ${raw}`, D).questions[0].timer_seconds, secs, raw)
}

// choice letters must run A, B, C ... so a prompt line starting with "A." isn't swallowed
const odd = parseQuestionText('1. Consider this:\nB. not a choice yet\nA. first\nB. second *', D)
assert.deepEqual(odd.errors, [])
assert.equal(odd.questions[0].prompt, 'Consider this:\nB. not a choice yet'); assert.deepEqual(odd.questions[0].choices, ['first','second'])

// escaping a prompt line that looks like syntax
const esc = [{ id: 'a', kind: 'text', prompt: 'Compute:\n2. the total', choices: null, correct: null, points_participation: 1, points_correct: 0, timer_seconds: null }]
const escText = formatQuestions(esc); assert.match(escText, /\\2\. the total/)
assert.equal(parseQuestionText(escText, D).questions[0].prompt, 'Compute:\n2. the total')

// continuation of a long choice
assert.equal(parseQuestionText('1. q\nA. first part\n   second part\nB. other *', D).questions[0].choices[0], 'first part second part')

// errors carry line numbers and are all reported together
const bad = parseQuestionText(`1. only one choice
A. alone

2. a choice with no text
A. x *
B. 

3. bad time
time: soon

4. bad answer
type: number
answer: lots

5. points without a key
points: 1 + 2`, D)
const msgs = bad.errors.map(e => e.line + ':' + e.message.slice(0, 55))
assert.equal(bad.errors.length, 5, JSON.stringify(msgs))
assert.equal(bad.questions.length, 0)
assert.ok(bad.errors.some(e => e.line === 1 && /at least two choices/.test(e.message)))
assert.ok(bad.errors.some(e => /choice is empty|at least two choices/.test(e.message)))
assert.ok(bad.errors.some(e => e.line === 9 && /time should be/.test(e.message)))
assert.ok(bad.errors.some(e => /must be a number/.test(e.message)))
assert.ok(bad.errors.some(e => /no correct answer is marked/.test(e.message)))

// text before the first question is reported; text after a question just continues its prompt
const orphan = parseQuestionText('Quiz notes go here\n\n1. A real question', D)
assert.equal(orphan.errors.length, 1); assert.equal(orphan.errors[0].line, 1)
assert.match(orphan.errors[0].message, /not part of a question/)
assert.equal(parseQuestionText('1. First line\nsecond line', D).questions[0].prompt, 'First line\nsecond line')

// empty input is fine
assert.deepEqual(parseQuestionText('', D), { questions: [], scenarios: [], errors: [] })
assert.deepEqual(parseQuestionText('\n\n  \n', D), { questions: [], scenarios: [], errors: [] })
// Windows line endings
assert.equal(parseQuestionText('1. a\r\nA. x *\r\nB. y\r\n', D).questions[0].correct.index, 0)

console.log('question text parser: all tests passed')

// ===========================================================================
// Accounting problems
// ===========================================================================
{
  const { TEMPLATES } = await import(pathToFileURL(path.join(work, 'lib/simTemplates.js')).href)
  const S = await import(pathToFileURL(path.join(work, 'lib/sim.js')).href)
  const P = (t) => parseQuestionText(t, D)
  const ok = (t) => { const r = P(t); assert.deepEqual(r.errors, [], JSON.stringify(r.errors)); return r }
  const roundTrip = (t) => {
    const r1 = ok(t)
    const text = formatQuestions(r1.questions.map((x, i) => ({ ...x, id: 'q' + i })), r1.scenarios.map((x, i) => ({ ...x, id: 's' + i })))
    const r2 = ok(text)
    const strip = (r) => JSON.stringify(r.questions.map(({ line, id, ...x }) => x)) + JSON.stringify(r.scenarios.map(({ line, id, ...x }) => x))
    assert.equal(strip(r2), strip(r1), 'parsing the formatted text gives the same problems')
    assert.equal(formatQuestions(r2.questions, r2.scenarios.map((x, i) => ({ ...x, id: 's' + i }))), formatQuestions(r2.questions, r2.scenarios.map((x, i) => ({ ...x, id: 's' + i }))), 'stable')
    return r1
  }

  // every starter template is valid, and survives going to text and back
  for (const tpl of TEMPLATES) {
    const r = roundTrip(tpl.text)
    assert.ok(r.questions.length >= 1, tpl.id)
  }
  assert.equal(ok(TEMPLATES.find((x) => x.id === 'scenario').text).questions.length, 3)

  // a journal entry
  {
    const r = ok(`1. Record it.
type: journal
entry: Dec 31
Dr Wages Expense / Salaries Expense | 600
Cr Wages Payable | 600
points: 1 + 3`)
    const q = r.questions[0]
    assert.equal(q.kind, 'journal')
    assert.deepEqual(q.correct, { sim: true })
    assert.deepEqual(q.spec.entries[0].lines[0], { side: 'D', names: ['Wages Expense', 'Salaries Expense'], amount: '600' })
    assert.equal(q.points_correct, 3)
  }
  // the type can be left out: the lines say what it is
  assert.equal(ok('1. x\nDr Cash | 5\nCr Sales Revenue | 5').questions[0].kind, 'journal')
  assert.equal(ok('1. x\naccount: Cash\nentry: a\nDr Cash | 5\nCr Sales Revenue | 5').questions[0].kind, 'taccount')
  assert.equal(ok('1. x\nrow: Cash | ? 5').questions[0].kind, 'statement')

  // statement details: columns, indent, rules, either-sign cells, empty cells
  {
    const q = ok(`1. Trial balance
type: statement
columns: Debit, Credit
row: > Cash | ? 500 | -
row: >> Accounts Payable | - | ?~ 200
row: Totals | 500 | 200 | double`).questions[0]
    assert.deepEqual(q.spec.columns, ['Debit', 'Credit'])
    assert.deepEqual(q.spec.rows[0].cells.map((c) => c.mode), ['blank', 'empty'])
    assert.equal(q.spec.rows[0].indent, 1)
    assert.equal(q.spec.rows[1].indent, 2)
    assert.equal(q.spec.rows[1].cells[1].abs, true)
    assert.equal(q.spec.rows[2].rule, 'double')
    assert.deepEqual(q.spec.rows[2].cells.map((c) => c.mode), ['given', 'given'])
  }

  // scenarios share their numbers and background with the questions after them
  {
    const r = ok(`Scenario: Acme
Acme paid {rent}.
let rent = random 100..200

1. First stage
type: journal
Dr Rent Expense | rent
Cr Cash | rent

2. Second stage with its own variable
let double = rent * 2
answer: double

Scenario: none

3. Not in the scenario
answer: 5
id: keepme`)
    assert.equal(r.scenarios.length, 1)
    assert.equal(r.scenarios[0].title, 'Acme')
    assert.equal(r.scenarios[0].background, 'Acme paid {rent}.')
    assert.deepEqual(r.questions.map((q) => q.scenario), [0, 0, null])
    assert.deepEqual(r.questions[1].correct, { value: 'double', tolerance: 0 }, 'a formula answer')
    assert.equal(r.questions[2].id, 'keepme')
  }
  // a formula answer, a plain number, and text that merely looks like arithmetic
  {
    const r = ok('1. a\nlet n = random 1..9\nanswer: n * 2 ± 1\n\n2. b\nanswer: 2000 * 3\n\n3. c\nanswer: A/R\n\n4. d\nlet n = 3\nanswer: cash')
    assert.deepEqual(r.questions[0].correct, { value: 'n * 2', tolerance: 1 })
    assert.deepEqual(r.questions[1].correct, { value: '2000 * 3', tolerance: 0 })
    assert.equal(r.questions[2].kind, 'text')
    assert.equal(r.questions[3].kind, 'text', 'an unknown name is just text')
  }
  // variables and "same numbers"
  {
    const q = ok('1. x {a}\nlet a = pick 1, 2\nnumbers: same\nanswer: a').questions[0]
    assert.equal(q.same, true)
    assert.deepEqual(q.defs, [{ name: 'a', def: 'pick 1, 2' }])
  }
  // ledger-looking prompt lines can be escaped and survive a round trip
  {
    const q = { id: 'a', kind: 'text', prompt: 'Explain:\nDr Cash | 5 is a debit', choices: null, correct: null, points_participation: 1, points_correct: 0, timer_seconds: null, spec: null, defs: [], same: false }
    const text = formatQuestions([q])
    assert.match(text, /\\Dr Cash/)
    assert.equal(P(text).questions[0].prompt, q.prompt)
  }

  // mistakes are reported with the line they're on
  const bad = (t) => P(t).errors
  assert.match(bad('1. x\ntype: journal\nDr Cash | 100\nCr Sales Revenue | 90')[0].message, /doesn't balance.*debits 100, credits 90/)
  assert.match(bad('1. x\ntype: journal\nDr Cash | rent\nCr Sales Revenue | 5')[0].message, /Unknown name “rent”.*let rent/)
  assert.equal(bad('1. x\ntype: journal\nDr Cash | rent\nCr Sales Revenue | 5')[0].line, 3)
  assert.match(bad('1. x\ntype: journal\nDr Cash | 5 +\nCr Sales Revenue | 5')[0].message, /ends too soon/)
  assert.match(bad('1. x\ntype: journal')[0].message, /at least one entry/)
  assert.match(bad('1. x\ntype: statement\nrow: A | 5')[0].message, /at least one cell/)
  assert.match(bad('1. x\ntype: statement\nrow: A | ? 5 | ? 6')[0].message, /2 values but there is 1 column/)
  assert.match(bad('1. x\ntype: statement\nrow: A | ?')[0].message, /needs its correct value/)
  assert.match(bad('1. x\ntype: taccount\ntype: journal')[0].message, /appears twice/)
  assert.match(bad('1. x\ntype: taccount\nask: lots\naccount: Cash\nentry: a\nDr Cash | 1\nCr Sales Revenue | 1')[0].message, /postings.*balance/)
  assert.match(bad('1. x\ntype: journal\nanswer: 5\nDr Cash | 1\nCr Sales Revenue | 1')[0].message, /graded from their entries/)
  assert.match(bad('1. x\nlet r = random 5..1\nanswer: 1')[0].message, /smaller number to the larger/)
  assert.match(bad('1. You owe {mystery}\nlet a = 1\nanswer: a')[0].message, /mystery/)
  assert.match(bad('Scenario:\n1. x')[0].message, /Give the scenario a name/)
  // a broken scenario reports once, and does not pile errors onto its questions
  const cascade = bad('Scenario: Bad\nlet a = random 9..1\n\n1. x\nanswer: a\n\n2. y\nDr Cash | a\nCr Sales Revenue | a')
  assert.equal(cascade.length, 1, JSON.stringify(cascade))
}
console.log('accounting problems in the parser: all tests passed')
fs.rmSync(work, { recursive: true, force: true })

// ---------------------------------------------------------------------------
// Explanations
// ---------------------------------------------------------------------------
{
  const text = `1. Which account is credited when wages are accrued?
A. Cash
B. Wages Expense
C. Wages Payable *
explain: The wages are owed but not yet paid, so a liability is recorded, not cash going out.
points: 1 + 2

2. How much should be accrued?
answer: 540
explanation: 3 days at $180 per day.`
  const r = parseQuestionText(text, { participation: 1, correct: 1 })
  assert.deepEqual(r.errors, [])
  assert.equal(r.questions[0].explanation, 'The wages are owed but not yet paid, so a liability is recorded, not cash going out.')
  assert.equal(r.questions[1].explanation, '3 days at $180 per day.', 'the long word "explanation:" works too')
  const noExplain = parseQuestionText('1. Plain question?\nA. a *\nB. b', { participation: 1, correct: 1 })
  assert.equal(noExplain.questions[0].explanation, null)

  // it survives being written back out and read in again
  const back = formatQuestions(r.questions.map((q) => ({ ...q, id: null })), [])
  assert.match(back, /explain: The wages are owed/)
  const again = parseQuestionText(back, { participation: 1, correct: 1 })
  assert.deepEqual(again.errors, [])
  assert.deepEqual(again.questions.map((q) => q.explanation), r.questions.map((q) => q.explanation))

  // problems are reported on the right line
  assert.match(parseQuestionText('1. Q?\nanswer: 5\nexplain:', { participation: 1, correct: 1 }).errors[0].message, /needs some text/)
  const twice = parseQuestionText('1. Q?\nanswer: 5\nexplain: one\nexplain: two', { participation: 1, correct: 1 })
  assert.match(twice.errors[0].message, /appears twice/)
  const long = parseQuestionText('1. Q?\nanswer: 5\nexplain: ' + 'x'.repeat(1001), { participation: 1, correct: 1 })
  assert.match(long.errors[0].message, /longer than 1000/)
  // a question whose own text happens to say "Explain" is untouched
  const prompt = parseQuestionText('1. Explain why accruals matter.\nanswer: accrual', { participation: 1, correct: 1 })
  assert.deepEqual(prompt.errors, [])
  assert.equal(prompt.questions[0].prompt, 'Explain why accruals matter.')
  console.log('explanations in the text format: all tests passed')
}

// ---------------------------------------------------------------------------
// Select all that apply
// ---------------------------------------------------------------------------
{
  const D = { participation: 1, correct: 1 }
  const r = parseQuestionText(`1. Which of these are current assets?
A. Cash *
B. Land
C. Accounts receivable *
D. Inventory *

2. Which topics would you like to review? (any number)
type: multi
A. Accruals
B. Depreciation
C. Bank reconciliations`, D)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.questions[0].correct, { indexes: [0, 2, 3] }, 'several stars: select all that apply')
  assert.deepEqual(r.questions[0].spec, { multi: true })
  assert.equal(r.questions[1].correct, null, 'a poll that allows several has no key')
  assert.deepEqual(r.questions[1].spec, { multi: true })
  assert.equal(r.questions[1].points_correct, 0)
  // one star is still an ordinary question
  const single = parseQuestionText('1. q\nA. a *\nB. b', D).questions[0]
  assert.deepEqual([single.correct, single.spec], [{ index: 0 }, null])
  // and everything survives being written back and read again
  const back = formatQuestions(r.questions.map((q) => ({ ...q, id: null })), [])
  assert.match(back, /C\. Accounts receivable \*/)
  assert.match(back, /type: multi/)
  const again = parseQuestionText(back, D)
  assert.deepEqual(again.errors, [])
  assert.deepEqual(again.questions.map((q) => [q.correct, q.spec]), r.questions.map((q) => [q.correct, q.spec]))
  console.log('select-all in the text format: all tests passed')
}

// ---------------------------------------------------------------------------
// Matching and sorting
// ---------------------------------------------------------------------------
{
  const D = { participation: 1, correct: 1 }
  const r = parseQuestionText(`1. Match each account to its type.
type: match
match: Cash | Asset
match: Wages Payable | Liability
match: Accounts Receivable | Asset
match: Service Revenue | Revenue
option: Equity
points: 1 + 4

2. Put the accounting cycle in order.
step: Record transactions in the journal
step: Post to the ledger
step: Prepare a trial balance
step: Prepare the financial statements`, D)
  assert.deepEqual(r.errors, [])
  const [m, s] = r.questions
  assert.equal(m.kind, 'match')
  assert.deepEqual(m.spec, { items: ['Cash', 'Wages Payable', 'Accounts Receivable', 'Service Revenue'] })
  assert.deepEqual(m.choices, ['Asset', 'Liability', 'Revenue', 'Equity'], 'options in order of first use, then the extras')
  assert.deepEqual(m.correct, { map: [0, 1, 0, 2] }, 'an option can be used twice, which is how you sort things into categories')
  assert.equal(m.points_correct, 4)
  assert.equal(s.kind, 'sort', 'no type line needed: step lines are enough')
  assert.deepEqual(s.choices, ['Record transactions in the journal', 'Post to the ledger', 'Prepare a trial balance', 'Prepare the financial statements'])
  assert.deepEqual(s.correct, { order: [0, 1, 2, 3] })

  // written back out and read again, nothing is lost
  const back = formatQuestions(r.questions.map((q) => ({ ...q, id: null })), [])
  assert.match(back, /match: Wages Payable \| Liability/)
  assert.match(back, /option: Equity/)
  assert.match(back, /step: Post to the ledger/)
  const again = parseQuestionText(back, D)
  assert.deepEqual(again.errors, [])
  assert.deepEqual(again.questions.map((q) => [q.kind, q.choices, q.spec, q.correct]), r.questions.map((q) => [q.kind, q.choices, q.spec, q.correct]))

  // the mistakes people will make, each reported on the right line
  const e = (text) => parseQuestionText(text, D).errors.map((x) => x.message)
  assert.match(e('1. Q\nmatch: only one thing')[0], /match: item \| option/)
  assert.ok(e('1. Q\nmatch: A | x').some((m) => /at least two match/.test(m)))
  assert.ok(e('1. Q\nmatch: A | x\nmatch: B | x').some((m) => /at least two different options/.test(m)))
  assert.ok(e('1. Q\nmatch: A | x\nmatch: a | y').some((m) => /appears twice/.test(m)))
  assert.ok(e('1. Q\nstep: only one').some((m) => /at least two step/.test(m)))
  assert.ok(e('1. Q\nstep: same\nstep: Same').some((m) => /appears twice/.test(m)))
  assert.ok(e('1. Q\ntype: match\nanswer: 5\nmatch: A | x\nmatch: B | y').some((m) => /not "answer:"/.test(m)))
  assert.ok(e('1. Q\ntype: sort\noption: x\nstep: a\nstep: b').some((m) => /option: lines are for matching/.test(m)))
  assert.ok(e(`1. Q\n${Array.from({ length: 11 }, (_, i) => `step: s${i}`).join('\n')}`).some((m) => /no more than 10/.test(m)))
  // a question that merely talks about matching is untouched
  const talk = parseQuestionText('1. Which principle is matching expenses to revenue?\nA. Matching *\nB. Cost', D)
  assert.deepEqual(talk.errors, [])
  assert.equal(talk.questions[0].kind, 'mc')
  console.log('matching and sorting in the text format: all tests passed')
}
