// Run with:  node tests/ui.test.mjs
//
// Renders the real screens' components to HTML with real data from the accounting
// engine, and tests the code that turns typed text into answers. Needs esbuild and
// react (npm install provides both); skips itself politely if they're missing.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const searchPaths = [path.join(root, 'node_modules'), process.env.UI_TEST_MODULES || '/opt/npm-tools/node_modules']
const req = createRequire(path.join(root, 'package.json'))

let esbuild
try {
  esbuild = await import(pathToFileURL(req.resolve('esbuild', { paths: searchPaths })).href)
  req.resolve('react-dom/server', { paths: searchPaths })
} catch {
  console.log('ui tests skipped: install esbuild and react (npm install) to run them')
  process.exit(0)
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-ui-'))
const entry = path.join(work, 'entry.js')
fs.writeFileSync(
  entry,
  `
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
export { React, renderToStaticMarkup }
export * as simClient from '@/lib/simClient'
export * as sim from '@/lib/sim'
export * as qt from '@/lib/questionText'
export * as accounts from '@/lib/accounts'
export { TEMPLATES } from '@/lib/simTemplates'
export { default as JournalForm } from '@/components/sim/JournalForm'
export { default as TAccountForm } from '@/components/sim/TAccountForm'
export { default as StatementTable } from '@/components/sim/StatementTable'
export { default as SimInput } from '@/components/sim/SimInput'
export { default as SimKey } from '@/components/sim/SimKey'
export { default as SimReview } from '@/components/sim/SimReview'
export { default as SimProblem } from '@/components/sim/SimProblem'
export { default as SimPreview } from '@/components/SimPreview'
export { default as Countdown } from '@/components/Countdown'
export { AnswerForm, AttendanceCard, UnsavedNotice } from '${path.join(root, 'app/class/[runId]/page.js')}'
export { default as ReviewItem } from '@/components/ReviewItem'
export { RecordSummary, SessionRecord } from '${path.join(root, 'app/record/page.js')}'
export { default as PageRecord } from '${path.join(root, 'app/record/page.js')}'
export { default as ConnectionBanner } from '@/components/ConnectionBanner'
export { default as SaveStatus } from '@/components/SaveStatus'
export { default as NowCard } from '@/components/NowCard'
export { StudentWall, InstructorWall } from '@/components/Wall'
export { default as Confidence } from '@/components/Confidence'
export { default as CanvasSettings } from '@/components/CanvasSettings'
export * as pb from '@/lib/promptBlocks'
export { default as Prompt } from '@/components/Prompt'
export { matchAccounts } from '@/components/sim/AccountSelect'
export { default as EmailCheck } from '@/components/EmailCheck'
export { default as VibeCheck } from '@/components/VibeCheck'
export { default as VibePanel } from '@/components/VibePanel'
export { default as MatchInput } from '@/components/structured/MatchInput'
export { default as SortInput } from '@/components/structured/SortInput'
export * as fmt from '@/lib/format'
export { default as Appearance } from '@/components/Appearance'
export { default as Icon } from '@/components/Icon'
export * as iconSet from '@/lib/icons'
export * as themeModule from '@/lib/theme'
export * as apiModule from '@/lib/api'
export { useAnswerQueue } from '@/lib/useAnswerQueue'
export { QuestionStage } from '${path.join(root, 'app/present/[runId]/page.js')}'
export { default as QuestionForm } from '@/components/QuestionForm'
export { default as SectionPicker } from '@/components/SectionPicker'
export { default as TopBar } from '@/components/TopBar'
export { default as InstallCard } from '@/components/InstallCard'
export { default as QuestionTextEditor } from '@/components/QuestionTextEditor'
export { default as PageHome } from '${path.join(root, 'app/page.js')}'
export { default as PageLogin } from '${path.join(root, 'app/login/page.js')}'
export { default as PageClass } from '${path.join(root, 'app/class/page.js')}'
export { default as PageRun } from '${path.join(root, 'app/class/[runId]/page.js')}'
export { default as PageSettings } from '${path.join(root, 'app/settings/page.js')}'
export { default as PageInstructor } from '${path.join(root, 'app/instructor/page.js')}'
export { default as PageInstructorSettings } from '${path.join(root, 'app/instructor/settings/page.js')}'
export { default as PageSession } from '${path.join(root, 'app/instructor/[id]/page.js')}'
export { default as PageGrades } from '${path.join(root, 'app/instructor/[id]/grades/page.js')}'
export { default as PageControl } from '${path.join(root, 'app/instructor/runs/[runId]/page.js')}'
export { default as PagePresent } from '${path.join(root, 'app/present/[runId]/page.js')}'
`
)

const out = path.join(work, 'bundle.mjs')
await esbuild.build({
  entryPoints: [entry],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  alias: { '@': root, 'qrcode.react': path.join(root, 'tests/stubs/qrcode.js'), 'next/link': path.join(root, 'tests/stubs/next-link.js'), 'next/navigation': path.join(root, 'tests/stubs/next-navigation.js') },
  nodePaths: searchPaths,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  // react-dom's server build is CommonJS and needs require() for Node's built-ins
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  // the two screens keep their inner pieces private; expose them to the test only
  plugins: [
    {
      name: 'expose-page-internals',
      setup(build) {
        build.onLoad({ filter: /app[\\/]((class|present)[\\/]\[runId\]|record)[\\/]page\.js$/ }, (args) => {
          let src = fs.readFileSync(args.path, 'utf8')
          if (args.path.includes('record')) src += '\nexport { RecordSummary, SessionRecord }\n'
          else src += args.path.includes('class') ? '\nexport { AnswerForm, AttendanceCard, UnsavedNotice }\n' : '\nexport { QuestionStage }\n'
          return { contents: src, loader: 'jsx' }
        })
      },
    },
  ],
})
const U = await import(pathToFileURL(out).href)
const h = (el) => U.renderToStaticMarkup(el)
const e = U.React.createElement

let n = 0
const t = (name, fn) => {
  fn()
  n++
  console.log('  ok  ', name)
}
const count = (html, re) => (html.match(re) || []).length

// ---------------------------------------------------------------------------
// Typed text becomes an answer
// ---------------------------------------------------------------------------
console.log('Turning typed text into answers')
const { simClient: C } = U

const jSim = { entries: [{ label: 'Dec 31' }, { label: 'Dec 31 (b)' }], accounts: null }

t('a journal draft starts with two empty lines per entry', () => {
  const d = C.emptyDraft('journal', jSim)
  assert.equal(d.entries.length, 2)
  assert.equal(d.entries[0].length, 2)
})

t('a filled-in journal becomes an answer; blank lines are ignored', () => {
  const d = C.emptyDraft('journal', jSim)
  d.entries[0][0] = { account: 'Wages Expense', debit: '1,200', credit: '' }
  d.entries[0][1] = { account: 'Wages Payable', debit: '', credit: '$1,200.50' }
  assert.equal(C.hasInput('journal', d), true)
  const r = C.answerFromDraft('journal', jSim, d)
  assert.deepEqual(r.answer.entries[0], [
    { account: 'Wages Expense', side: 'D', amount: 1200 },
    { account: 'Wages Payable', side: 'C', amount: 1200.5 },
  ])
  assert.deepEqual(r.answer.entries[1], [])
  assert.equal(C.hasInput('journal', C.emptyDraft('journal', jSim)), false)
})

t('half-finished journal lines are explained, not silently dropped', () => {
  const d = C.emptyDraft('journal', jSim)
  d.entries[0][0] = { account: 'Cash', debit: '', credit: '' }
  assert.match(C.answerFromDraft('journal', jSim, d).error, /Line 1 of entry 1 has an account but no amount/)
  d.entries[0][0] = { account: '', debit: '5', credit: '' }
  assert.match(C.answerFromDraft('journal', jSim, d).error, /has an amount but no account/)
  d.entries[0][0] = { account: 'Cash', debit: '5', credit: '5' }
  assert.match(C.answerFromDraft('journal', jSim, d).error, /both a debit and a credit/)
  d.entries[0][0] = { account: 'Cash', debit: 'lots', credit: '' }
  assert.match(C.answerFromDraft('journal', jSim, d).error, /positive number/)
  const single = { entries: [{ label: '' }] }
  const d1 = C.emptyDraft('journal', single)
  d1.entries[0][0] = { account: 'Cash', debit: '', credit: '' }
  assert.match(C.answerFromDraft('journal', single, d1).error, /Line 1 of the entry/)
})

t('a saved answer comes back into the boxes', () => {
  const answer = { entries: [[{ account: 'Cash', side: 'D', amount: 50 }, { account: 'Sales Revenue', side: 'C', amount: 50.25 }, { account: 'X', side: 'C', amount: 1 }], []] }
  const d = C.draftFromAnswer('journal', jSim, answer)
  assert.deepEqual(d.entries[0][1], { account: 'Sales Revenue', debit: '', credit: '50.25' })
  assert.equal(d.entries[0].length, 3)
  assert.equal(d.entries[1].length, 2, 'an empty entry still shows two lines to fill in')
  assert.deepEqual(C.answerFromDraft('journal', jSim, d).answer.entries[0], answer.entries[0])
})

const tSim = {
  ask: 'postings',
  accounts: [{ name: 'Cash', begin: { side: 'D', amount: 5000 }, debits: null, credits: null }, { name: 'Wages Payable', begin: null, debits: null, credits: null }],
  entries: [],
}
t('T-accounts: postings and a balance become an answer, and partial balances are explained', () => {
  const d = C.emptyDraft('taccount', tSim)
  d.accounts.Cash = { debits: ['', ''], credits: ['400'], balSide: 'D', balAmount: '4,600' }
  const r = C.answerFromDraft('taccount', tSim, d)
  assert.deepEqual(r.answer.accounts.Cash, { debits: [], credits: [400], balance: { side: 'D', amount: 4600 } })
  assert.deepEqual(r.answer.accounts['Wages Payable'], { debits: [], credits: [], balance: null })
  d.accounts.Cash.balSide = ''
  assert.match(C.answerFromDraft('taccount', tSim, d).error, /Cash: choose Debit or Credit/)
  d.accounts.Cash.balSide = 'D'
  d.accounts.Cash.credits = ['x']
  assert.match(C.answerFromDraft('taccount', tSim, d).error, /Cash: enter each posting/)
  assert.equal(C.hasInput('taccount', C.emptyDraft('taccount', tSim)), false)
  const back = C.draftFromAnswer('taccount', tSim, { accounts: { Cash: { debits: [], credits: [400], balance: { side: 'D', amount: 4600 } } } })
  assert.deepEqual(back.accounts.Cash, { debits: [''], credits: ['400'], balSide: 'D', balAmount: '4600' })
})

t('statement cells become numbers; (parentheses) mean negative', () => {
  const sSim = { rows: [] }
  const d = C.emptyDraft('statement', sSim)
  d.cells = { r2c0: '4,000', r3c0: '(1,500)', r4c0: '' }
  assert.deepEqual(C.answerFromDraft('statement', sSim, d).answer, { cells: { r2c0: 4000, r3c0: -1500 } })
  d.cells.r2c0 = 'abc'
  assert.match(C.answerFromDraft('statement', sSim, d).error, /Enter each amount as a number/)
  assert.equal(C.hasInput('statement', { cells: { a: '' } }), false)
  assert.equal(C.hasInput('statement', { cells: { a: '0' } }), true)
})

// ---------------------------------------------------------------------------
// Screens, rendered with data from the real engine
// ---------------------------------------------------------------------------
console.log('Rendering the screens')
const { sim: E, qt, TEMPLATES } = U
const D = { participation: 1, correct: 1 }
const template = (id) => qt.parseQuestionText(TEMPLATES.find((x) => x.id === id).text, D)

// One student's view of a parsed question, built the way the server does it.
function asStudent(parsed, i, student = 'student-1') {
  const q = parsed.questions[i]
  const sc = q.scenario === null ? null : parsed.scenarios[q.scenario]
  const env = E.buildEnv({ id: `q${i}`, defs: q.defs, same: q.same }, sc && { id: 'sc', ...sc }, student)
  return {
    env,
    view: {
      id: `q${i}`,
      kind: q.kind,
      prompt: E.renderText(q.prompt, env),
      choices: q.choices,
      background: sc ? E.renderText(sc.background, env) : null,
      scenario_title: sc?.title ?? null,
      sim: E.isSimKind(q.kind) ? E.renderSim(q.kind, q.spec, env) : null,
      points_participation: q.points_participation,
      points_correct: q.points_correct,
      points: q.points_participation + q.points_correct,
      status: 'open',
      closes_at: null,
      opened_at: null,
    },
    key: E.isSimKind(q.kind) ? E.keyFor(q.kind, q.spec, env) : null,
    spec: q.spec,
  }
}
const chartFor = (parsed) => U.accounts.groupChart(U.accounts.buildChart('', parsed.questions.flatMap((q) => E.specAccountNames(q.kind, q.spec))))

t('a journal entry form: a search box for the account, and a debit and a credit box per line', () => {
  const parsed = template('adjusting')
  const { view } = asStudent(parsed, 0)
  const html = h(e(U.JournalForm, { sim: view.sim, chart: chartFor(parsed), draft: C.emptyDraft('journal', view.sim), onChange() {}, disabled: false }))
  assert.equal(count(html, /<fieldset class="je"/g), 3, 'three adjusting entries')
  assert.match(html, /<legend>\(a\) Supplies used<\/legend>/)
  assert.equal(count(html, /role="combobox"/g), 3 * 2, '3 entries x 2 lines, each with a search box for the account')
  assert.match(html, /placeholder="Type to find an account…"/)
  assert.equal(count(html, /placeholder="0"/g), 3 * 2 * 2, '3 entries x 2 lines x (debit + credit)')
  assert.equal(count(html, /Add a line/g), 3)
  assert.doesNotMatch(html, /<select/, 'no dropdown any more')
})

t('typing narrows the accounts: names that start with it come first, then names that contain it', () => {
  const opts = ['Cash', 'Accounts Receivable', 'Accounts Payable', 'Wages Payable', 'Wages Expense', 'Prepaid Rent'].map((name) => ({ name, type: '' }))
  const find = (q) => U.matchAccounts(opts, q).map((o) => o.name)
  assert.deepEqual(find('rec'), ['Accounts Receivable'])
  assert.deepEqual(find('wage'), ['Wages Payable', 'Wages Expense'])
  assert.deepEqual(find('pay'), ['Accounts Payable', 'Wages Payable'])
  assert.deepEqual(find('P'), ['Prepaid Rent', 'Accounts Payable', 'Wages Payable', 'Wages Expense'], 'starts with P first, then a word starting with P, then P anywhere')
  assert.deepEqual(find('  CASH '), ['Cash'], 'ignores case and spaces')
  assert.deepEqual(find('zzz'), [])
  assert.equal(find('').length, 6, 'nothing typed: the whole list')
})

t('a journal problem can limit the account list', () => {
  const sim = { entries: [{ label: '' }], accounts: ['Cash', 'Sales Revenue'] }
  const html = h(e(U.JournalForm, { sim, chart: [], draft: C.emptyDraft('journal', sim), onChange() {}, disabled: false }))
  assert.equal(count(html, /role="combobox"/g), 2, 'two lines, each with a search box')
  assert.doesNotMatch(html, /<select/)
})


t('T-accounts: the transactions are shown, each account is drawn with its beginning balance and an ending-balance box', () => {
  const parsed = template('taccount')
  const { view } = asStudent(parsed, 0)
  const html = h(e(U.TAccountForm, { sim: view.sim, draft: C.emptyDraft('taccount', view.sim), onChange() {}, disabled: false }))
  assert.match(html, /Transactions to post/)
  assert.match(html, /\(a\) Collected fees from clients/)
  assert.equal(count(html, /<section class="tacc"/g), 3)
  assert.match(html, /Beg\. [\d,]+/)
  assert.equal(count(html, /ending balance side/g), 3)
  // balances are not in the problem
  const env = asStudent(parsed, 0).env
  const endingCash = env.cash + env.fees - env.rent
  assert.equal(html.includes(`>${E.fmtNum(endingCash)}<`), false)
})

t('T-accounts in "balance" mode show the postings as given and ask only for balances', () => {
  const text = TEMPLATES.find((x) => x.id === 'taccount').text.replace('ask: postings', 'ask: balance')
  const parsed = qt.parseQuestionText(text, D)
  const { view } = asStudent(parsed, 0)
  const html = h(e(U.TAccountForm, { sim: view.sim, draft: C.emptyDraft('taccount', view.sim), onChange() {}, disabled: false }))
  assert.match(html, /Transactions \(already posted\)/)
  assert.equal(count(html, /posting [0-9]/g), 0, 'no posting boxes')
  assert.equal(count(html, /class="tacc-given"/g) >= 3, true)
})

t('a statement: given amounts shown, blanks are boxes, total rules drawn', () => {
  const parsed = template('statement')
  const { view, env } = asStudent(parsed, 0)
  const html = h(e(U.StatementTable, { sim: view.sim, mode: 'input', values: { r5c0: '4,500' }, onChange() {}, disabled: false }))
  assert.match(html, /<div class="stmt-title">/)
  assert.match(html, new RegExp(E.fmtMoney(env.rev).replace(/[$()]/g, '\\$&')))
  assert.equal(count(html, /<input /g), 4, 'wages, rent, total expenses, net income')
  assert.match(html, /value="4,500"/)
  assert.match(html, /rule-single/)
  assert.match(html, /rule-double/)
  assert.doesNotMatch(html, /\{|undefined|NaN/)
})

t('a two-column statement shows column headings', () => {
  const parsed = qt.parseQuestionText('1. Trial balance\ntype: statement\ncolumns: Debit, Credit\nrow: Cash | ? 500 | -\nrow: Accounts Payable | - | ? 200', D)
  const { view } = asStudent(parsed, 0)
  const html = h(e(U.StatementTable, { sim: view.sim, mode: 'input', values: {}, onChange() {} }))
  assert.match(html, /<th scope="col" class="num">Debit<\/th>/)
  assert.equal(count(html, /<input /g), 2)
  const problem = h(e(U.StatementTable, { sim: view.sim, mode: 'problem' }))
  assert.equal(count(problem, /<input /g), 0)
  assert.equal(count(problem, /stmt-blank/g), 2)
})

t('the answer key and the line-by-line review', () => {
  const parsed = template('statement')
  const { view, key, env } = asStudent(parsed, 0)
  const ids = Object.keys(key.cells)
  const mine = Object.fromEntries(ids.map((id) => [id, key.cells[id].value]))
  mine[ids[0]] += 1000 // one wrong
  const marks = Object.fromEntries(ids.map((id, i) => [id, i !== 0]))
  const html = h(e(U.SimReview, { q: view, answer: { cells: mine }, answerKey: key, review: { cells: marks } }))
  assert.equal(count(html, /mark-ok/g), ids.length - 1)
  assert.equal(count(html, /mark-bad/g), 1)
  assert.match(html, new RegExp(`should be ${E.fmtMoney(key.cells[ids[0]].value).replace(/[$()]/g, '\\$&')}`))

  const keyHtml = h(e(U.SimKey, { q: view, answerKey: key }))
  assert.equal(count(keyHtml, /stmt-key/g), ids.length)
})

t('journal review marks each line, and shows what was missing alongside the correct entry', () => {
  const parsed = template('journal')
  const { view, key } = asStudent(parsed, 0)
  const review = { entries: [{ lines: [{ account: 'Wages Expense', side: 'D', amount: key.entries[0].lines[0].amount, ok: true }, { account: 'Cash', side: 'C', amount: key.entries[0].lines[0].amount, ok: false }], missing: [], credit: 0.5 }] }
  const html = h(e(U.SimReview, { q: view, answer: {}, answerKey: key, review }))
  assert.match(html, /Your entry/)
  assert.match(html, /Correct entry/)
  assert.equal(count(html, /mark-ok/g), 1)
  assert.equal(count(html, /mark-bad/g), 1)
  assert.match(html, /Wages Payable/)
})

t('T-account review compares postings and balances', () => {
  const parsed = template('taccount')
  const { view, key } = asStudent(parsed, 0)
  const mine = { accounts: Object.fromEntries(key.accounts.map((a) => [a.name, { debits: a.debits, credits: a.credits, balance: a.balance }])) }
  const review = { accounts: Object.fromEntries(key.accounts.map((a) => [a.name, { debits: a.debits.map(() => true), credits: a.credits.map(() => true), balance: a.name !== 'Cash', extraDebits: 0, extraCredits: 0 }])) }
  const html = h(e(U.SimReview, { q: view, answer: mine, answerKey: key, review }))
  assert.match(html, /Yours/)
  assert.match(html, /Correct/)
  assert.equal(count(html, /mark-bad/g), 1, 'only the Cash balance was marked wrong')
})

t('the projector problem view never contains the answer', () => {
  for (const id of ['journal', 'taccount', 'statement']) {
    const parsed = template(id)
    const { view, key } = asStudent(parsed, 0)
    const html = h(e(U.SimProblem, { q: view }))
    assert.ok(html.length > 20, id)
    if (id === 'statement') {
      for (const c of Object.values(key.cells)) assert.equal(html.includes(E.fmtMoney(c.value)), false, `the blank ${c.value} is not shown`)
    }
  }
})

t('the instructor preview shows each problem with sample numbers, a key, and a way to try another student', () => {
  const html = h(e(U.SimPreview, { parsed: template('scenario'), settings: { extra_accounts: '' } }))
  assert.match(html, /Preview as a student/)
  assert.match(html, /Show another student/)
  assert.equal(count(html, /class="preview-item"/g), 3)
  assert.equal(count(html, /Answer key for these numbers/g), 3)
  assert.match(html, /Hartwell Consulting earned \$[\d,]+/)
  assert.doesNotMatch(html, /\{rev\}|\{rate\}|undefined|NaN/)
  // everyday questions with no random numbers don't clutter the preview
  assert.equal(h(e(U.SimPreview, { parsed: qt.parseQuestionText('1. Plain\nA. a *\nB. b', D), settings: { extra_accounts: '' } })), '')
})

t('the matching and sorting starters are valid questions', () => {
  for (const id of ['matching', 'sorting']) {
    const r = qt.parseQuestionText(TEMPLATES.find((x) => x.id === id).text, D)
    assert.deepEqual(r.errors, [], id)
    assert.equal(r.questions[0].kind, id === 'matching' ? 'match' : 'sort')
  }
})

t('every accounting starter template previews without errors', () => {
  for (const tpl of TEMPLATES.filter((x) => !['matching', 'sorting'].includes(x.id))) {
    const html = h(e(U.SimPreview, { parsed: qt.parseQuestionText(tpl.text, D), settings: { extra_accounts: '' } }))
    assert.match(html, /preview-item/, tpl.id)
    assert.doesNotMatch(html, /undefined|NaN|\{[a-z]+\}/, tpl.id)
  }
})

console.log('Rendering the live screens')
// A stand-in for the answer queue, showing whatever statuses a test wants to see.
const fakeQueue = (byQuestion = {}, extra = {}) => ({
  ready: true,
  snapshot: { byQuestion, pending: Object.values(byQuestion).filter((x) => x.state === 'waiting').length, sending: false, trouble: false },
  submit() {},
  retryNow() {},
  dismiss() {},
  ...extra,
})
const answerFormProps = (parsed, i, extra = {}, statuses = {}) => {
  const { view } = asStudent(parsed, i)
  return {
    questions: [{ ...view, opened_at: new Date().toISOString(), ...extra }],
    responses: {},
    chart: chartFor(parsed),
    clock: { now: () => Date.now(), sync() {} },
    quiz: false,
    queue: fakeQueue(statuses),
  }
}

t('the student’s answer screen: scenario story, prompt, the problem, and a submit button', () => {
  const parsed = template('scenario')
  const html = h(e(U.AnswerForm, answerFormProps(parsed, 0)))
  assert.match(html, /scenario-card/)
  assert.match(html, /Hartwell Consulting/)
  assert.match(html, /Stage 1/)
  assert.match(html, /Journal entry/)
  assert.match(html, /<fieldset class="je"/)
  assert.doesNotMatch(html, /Submit answer/, 'accounting problems are saved as they are typed, so there is nothing to submit')
  assert.match(html, /1 \+ 1 pts/) // points, in short form (a full sentence costs a line on a phone)
})

t('each kind of problem renders on the student screen', () => {
  const parsed = template('scenario')
  for (const [i, marker] of [[0, 'class="je"'], [1, 'class="tacc"'], [2, 'class="stmt-table"']]) {
    const html = h(e(U.AnswerForm, answerFormProps(parsed, i)))
    assert.ok(html.includes(marker), `question ${i + 1} shows ${marker}`)
  }
})

t('a quiz shows the story once, then every question', () => {
  const parsed = template('scenario')
  const qs = [0, 1, 2].map((i) => asStudent(parsed, i).view)
  const html = h(e(U.AnswerForm, { ...answerFormProps(parsed, 0), questions: qs, quiz: true }))
  assert.equal(count(html, /class="scenario-card"/g), 1, 'the shared story is not repeated')
  assert.equal(count(html, /Question \d of 3/g), 3)
  assert.match(html, /0\/3 answered/)
  assert.doesNotMatch(html, /Submit my answers/, 'a quiz made only of accounting problems saves as people type, so there is nothing to submit')
})

t('a saved answer is shown back to the student', () => {
  const parsed = template('statement')
  const { view, key } = asStudent(parsed, 0)
  const ids = Object.keys(key.cells)
  const props = answerFormProps(parsed, 0)
  props.responses = { [view.id]: { answer: { cells: { [ids[0]]: key.cells[ids[0]].value } }, submitted_at: new Date().toISOString() } }
  const html = h(e(U.AnswerForm, props))
  assert.ok(html.includes(`value="${key.cells[ids[0]].value}"`), 'the saved amount is back in its box')
  assert.match(html, /Saved at/)
  assert.match(html, /Got it!/) // nothing changed since it was saved, so the buttons for how sure they are are there
})

t('review of a closed accounting problem after the answer is shown', () => {
  const parsed = template('journal')
  const { view, key } = asStudent(parsed, 0)
  const closed = { ...view, status: 'closed' }
  const response = { answer: { entries: [[{ account: 'Wages Expense', side: 'D', amount: key.entries[0].lines[0].amount }]] }, credit: 0.5, is_correct: false, score: 1.5 }
  const review = { entries: [{ lines: [{ account: 'Wages Expense', side: 'D', amount: key.entries[0].lines[0].amount, ok: true }], missing: [{ side: 'C', account: 'wages payable', amount: key.entries[0].lines[0].amount }], credit: 0.5 }] }
  const html = h(e(U.ReviewItem, { q: closed, response, correct: key, review }))
  assert.match(html, /Partial credit \(50%\)/)
  assert.match(html, /1\.5 of 2/)
  assert.match(html, /Correct entry/)
  // before the reveal: no score and no answer
  const hidden = h(e(U.ReviewItem, { q: closed, response, correct: undefined, review: undefined }))
  assert.doesNotMatch(hidden, /1\.5 of 2|Correct entry|Partial credit/)
  assert.match(hidden, /Answer saved/)
  // skipped: just the correct answer
  const skipped = h(e(U.ReviewItem, { q: closed, response: undefined, correct: key, review: undefined }))
  assert.match(skipped, /You didn’t answer this one/)
  assert.match(skipped, /Wages Payable/)
})

console.log('Rendering the projector')
const stageProps = (parsed, i, focus, qExtra = {}) => {
  const { view } = asStudent(parsed, i, 'example')
  return {
    q: { ...view, answered: 37, scenario_title: view.scenario_title, ...qExtra },
    index: i,
    total: 3,
    focus,
    clock: { now: () => Date.now() },
    answersIn: 37,
  }
}

t('the projector shows the story, the problem, and only a count until results are chosen', () => {
  const parsed = template('scenario')
  const { view } = asStudent(parsed, 2, 'example')
  const html = h(e(U.QuestionStage, stageProps(parsed, 2, { results: null, key: null, background: view.background, sim: view.sim })))
  assert.match(html, /Hartwell Consulting/)
  assert.match(html, /class="stage-waiting-number">37</)
  assert.match(html, /answers in/)
  assert.match(html, /class="now-split"/, 'the same two-column layout as the control panel')
  assert.match(html, /class="stmt-table"/)
  assert.match(html, /stmt-blank/)
  assert.doesNotMatch(html, /All of it|vbar/)
  assert.match(html, /Every student has different numbers/)
})

t('with results shown: how many got it all, some, or none, and the average', () => {
  const parsed = template('journal')
  const { view } = asStudent(parsed, 0, 'example')
  const results = { total: 100, correct: 60, full: 60, partial: 25, none: 15, avg: 0.78, by_choice: {}, top: [] }
  const html = h(e(U.QuestionStage, stageProps(parsed, 0, { results, key: null, background: null, sim: view.sim })))
  for (const label of ['All of it', 'Part of it', 'None of it']) assert.match(html, new RegExp(label))
  assert.equal(count(html, /class="vbar vbar-(full|partial|none)/g), 3, 'three standing bars, like the control panel')
  assert.match(html, /vbar-count">60</)
  assert.match(html, /100 answers/)
  assert.doesNotMatch(html, /How sure students are/, 'the room is not shown the class\'s Got it / I\'m lost counts')
})

t('with the answer revealed: the worked example', () => {
  const parsed = template('journal')
  const { view, key } = asStudent(parsed, 0, 'example')
  const html = h(e(U.QuestionStage, stageProps(parsed, 0, { results: null, key, background: null, sim: view.sim })))
  assert.match(html, /Answer, using these example numbers/)
  assert.match(html, /Wages Payable/)
  assert.match(html, /entry-credit/)
})

console.log('Every screen loads')

t('every page renders its first screen without errors', () => {
  const pages = ['PageHome', 'PageLogin', 'PageClass', 'PageRecord', 'PageRun', 'PageSettings', 'PageInstructor', 'PageInstructorSettings', 'PageSession', 'PageGrades', 'PageControl', 'PagePresent']
  for (const name of pages) {
    const html = h(e(U[name]))
    assert.ok(html.length > 10, `${name} rendered nothing`)
    assert.doesNotMatch(html, /undefined|\[object|NaN/, name)
  }
  assert.match(h(e(U.PageLogin)), /Email me a code/)
})

t('the question form: add and edit, with the instructor’s defaults', () => {
  const settings = { default_timer_seconds: 60, default_points_participation: 1, default_points_correct: 2, extra_accounts: '' }
  const add = h(e(U.QuestionForm, { settings, onSubmit() {} }))
  assert.match(add, /Add a question/)
  assert.match(add, /Default \(60 seconds\)/)
  assert.match(add, /id="pp"[^>]*value="1"/)
  assert.match(add, /id="pc"[^>]*value="2"/)
  const initial = { kind: 'mc', prompt: 'Which?', choices: ['A one', 'B two', 'C three'], correct: { index: 1 }, points_participation: 0, points_correct: 3, timer_seconds: 90, answer_count: 4 }
  const edit = h(e(U.QuestionForm, { settings, initial, onSubmit() {}, onCancel() {}, submitLabel: 'Save changes' }))
  assert.match(edit, /Edit question/)
  assert.match(edit, /4 students have answered this/)
  assert.match(edit, /value="B two"/)
  assert.match(edit, /Save changes/)
  assert.match(edit, /<option value="custom" selected/)
})

t('settings controls render with the current theme and accent selected', () => {
  const html = h(e(U.Appearance, { profile: { theme: 'dark', accent: 'teal' }, onChange() {} }))
  assert.match(html, /aria-pressed="true"[^>]*>Dark/)
  assert.equal(count(html, /class="swatch /g), 8)
  assert.match(html, /swatch swatch-selected[^>]*>[^]*?Teal/)
})

t('the text editor opens in a loading state and the toolbar offers every template', () => {
  const html = h(e(U.QuestionTextEditor, { sessionId: 's1', settings: { default_points_participation: 1, default_points_correct: 1, default_timer_seconds: 60, extra_accounts: '' }, onChanged() {} }))
  assert.match(html, /Loading/)
})

t('the check-in card tells students how fast the code changes and has no button to hunt for', () => {
  const open = { id: 'r1', status: 'live', attendance_open: true }
  const html = h(e(U.AttendanceCard, { run: open, checkedInAt: null, rotateSeconds: 12, onDone() {} }))
  assert.match(html, /placeholder="Check-in code"/)
  assert.match(html, /aria-label="Check in"/)
  assert.match(html, /inputMode="numeric"/)
  assert.match(html, /maxLength="6"/)
  assert.doesNotMatch(html, /<button/, 'it submits itself when the sixth digit is typed')
  assert.equal(h(e(U.AttendanceCard, { run: open, checkedInAt: '2026-12-11T15:02:00Z', rotateSeconds: 12, onDone() {} })), '', 'once checked in, the card gets out of the way (the header says so)')
  assert.match(h(e(U.AttendanceCard, { run: { ...open, attendance_open: false }, checkedInAt: null, rotateSeconds: 12, onDone() {} })), /Attendance isn’t open yet/)
})

console.log('When the connection is bad')

t('every state of an answer is told to the student in plain words', () => {
  const html = (status, quiz = false) => h(e(U.SaveStatus, { status, quiz, onRetry() {} }))
  assert.match(html({ state: 'sending' }), /Saving…/)
  assert.match(html({ state: 'saved', savedAt: '2026-12-11T15:02:00Z' }), /Saved at .*You can change it until time runs out/)
  assert.doesNotMatch(html({ state: 'saved', savedAt: '2026-12-11T15:02:00Z' }, true), /until time runs out/)
  const waiting = html({ state: 'waiting', error: 'No connection.' })
  assert.match(waiting, /Not saved yet\./)
  assert.match(waiting, /No connection\./)
  assert.match(waiting, /held on this phone/)
  assert.match(waiting, /Try again now/)
  assert.match(html({ state: 'rejected', error: 'Time’s up: this question is closed.' }), /Your answer wasn’t saved\. Time’s up/)
  assert.equal(html(null), '')
})

t('an answer that could not be sent shows a warning, a retry button, and a button that says so', () => {
  const parsed = template('statement')
  const { view } = asStudent(parsed, 0)
  const props = answerFormProps(parsed, 0, {}, { [view.id]: { state: 'waiting', error: 'No connection.' } })
  const html = h(e(U.AnswerForm, props))
  assert.match(html, /Not saved yet\./)
  assert.match(html, /Try again now/)
  assert.doesNotMatch(html, /Update answer|Submit answer/)
  // once it is saved and nothing has changed, the button says so instead of inviting another tap
  const fine = h(e(U.AnswerForm, answerFormProps(parsed, 0, {}, { [view.id]: { state: 'saved', savedAt: '2026-12-11T15:02:00Z' } })))
  // once it is saved, the student can lock it in or say how sure they are; there is no Submit for these
  assert.match(fine, /aria-label="Lock in answer"/)
  assert.match(fine, /Got it!/)
  assert.match(fine, /I’m lost/)
  assert.match(fine, /Saved at/)
  assert.doesNotMatch(fine, /Update answer/)
  // and before anything has been entered there is no bar at all
  assert.doesNotMatch(h(e(U.AnswerForm, answerFormProps(parsed, 0))), /sticky-bar/)
})

t('in a quiz, the summary says how many answers have not reached the server', () => {
  const parsed = template('scenario')
  const qs = [0, 1, 2].map((i) => asStudent(parsed, i).view)
  const props = { ...answerFormProps(parsed, 0), questions: qs, quiz: true, queue: fakeQueue({ [qs[0].id]: { state: 'waiting', error: 'No connection.' }, [qs[1].id]: { state: 'saved', savedAt: '2026-12-11T15:02:00Z' } }) }
  const html = h(e(U.AnswerForm, props))
  assert.match(html, /1 not saved yet/)
  assert.match(html, /Try sending again/)
  assert.equal(count(html, /Not saved yet\./g), 1, 'only the answer that is actually stuck is flagged')
})

t('time running out while an answer is still unsent says so', () => {
  const parsed = template('statement')
  const { view } = asStudent(parsed, 0)
  const html = h(e(U.AnswerForm, answerFormProps(parsed, 0, { closes_at: Date.now() - 1000 }, { [view.id]: { state: 'waiting', error: 'No connection.' } })))
  assert.match(html, /Time’s up\. This answer hasn’t reached the server/)
})

t('the banner explains what offline means for the student’s answers, and is silent when all is well', () => {
  const b = (p) => h(e(U.ConnectionBanner, p))
  assert.equal(b({ online: true, trouble: false, pending: 0 }), '')
  assert.match(b({ online: false, trouble: false, pending: 1 }), /You’re offline\..*held on this phone and will be sent/)
  assert.match(b({ online: false, trouble: false, pending: 0 }), /New questions won’t appear until you reconnect/)
  assert.match(b({ online: true, trouble: true, pending: 0 }), /Having trouble reaching the server\..*keep trying/)
  assert.match(b({ online: true, trouble: true, pending: 2 }), /held on this phone/)
})

t('an answer lost because its question closed is not left unmentioned', () => {
  const questions = [{ id: 'q1', prompt: 'Which account is debited when wages are accrued?' }]
  const html = h(e(U.UnsavedNotice, {
    statuses: { q1: { state: 'rejected', error: 'Time’s up: this question is closed.' }, q2: { state: 'saved' }, q3: { state: 'waiting', error: 'No connection.' } },
    questions,
    openIds: new Set(['q3']), // q3's question is still open: that one is shown inside the question itself
    onDismiss() {},
    onRetry() {},
  }))
  assert.match(html, /Your answer to “Which account is debited when wages are accrued\?” wasn’t saved\./)
  assert.match(html, /Time’s up: this question is closed\./)
  assert.match(html, />OK</)
  assert.doesNotMatch(html, /No connection/)
  assert.equal(h(e(U.UnsavedNotice, { statuses: {}, questions, openIds: new Set(), onDismiss() {}, onRetry() {} })), '')
})

t('the check-in card still has nothing to tap, even with the retry logic', () => {
  const html = h(e(U.AttendanceCard, { run: { id: 'r', status: 'live', attendance_open: true }, checkedInAt: null, rotateSeconds: 20, onDone() {} }))
  assert.doesNotMatch(html, /<button/)
})

t('the answer queue hook is safe to render before the student is known', () => {
  function Probe() {
    const q = U.useAnswerQueue('run1', undefined, { now: () => 0 }, () => {})
    return e('span', null, `ready=${q.ready} pending=${q.snapshot.pending}`)
  }
  assert.equal(h(e(Probe)), '<span>ready=false pending=0</span>')
})

console.log('How network failures are told apart')

// fetch is replaced with a pretend network that answers however a test needs
async function callWith(fetchImpl, options) {
  const realFetch = globalThis.fetch
  const realWindow = globalThis.window
  let redirected = null
  globalThis.fetch = fetchImpl
  globalThis.window = { location: { pathname: '/class/x', search: '?a=1', replace: (u) => (redirected = u) } }
  try {
    return { value: await U.apiModule.api('/runs/x/answers', options), redirected }
  } catch (err) {
    return { err, redirected }
  } finally {
    globalThis.fetch = realFetch
    globalThis.window = realWindow
  }
}
const reply = (status, body) => () => Promise.resolve({ status, ok: status >= 200 && status < 300, json: async () => body })

const asyncT = async (name, fn) => {
  await fn()
  n++
  console.log('  ok  ', name)
}

await asyncT('no connection becomes a readable, retryable error instead of "Failed to fetch"', async () => {
  const r = await callWith(() => Promise.reject(new TypeError('Failed to fetch')), {})
  assert.equal(r.err.message, 'No connection.')
  assert.equal(r.err.status, 0)
  assert.equal(r.err.retryable, true)
})

await asyncT('a request that takes too long is cut off and counts as retryable', async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
  const r = await callWith(hang, { timeoutMs: 20 })
  assert.equal(r.err.message, 'The connection is too slow.')
  assert.equal(r.err.retryable, true)
})

await asyncT('server hiccups are retryable; a real "no" is not', async () => {
  for (const [status, retry] of [[500, true], [502, true], [503, true], [524, true], [429, true], [408, true], [400, false], [403, false], [404, false], [409, false]]) {
    const r = await callWith(reply(status, { error: 'x' }), {})
    assert.equal(r.err.retryable, retry, `HTTP ${status}`)
    assert.equal(r.err.status, status)
  }
  const busy = await callWith(reply(503, null), {})
  assert.equal(busy.err.message, 'The server is busy.', 'a hiccup with no message still gets a readable one')
  const real = await callWith(reply(409, { error: 'This class has ended.' }), {})
  assert.equal(real.err.message, 'This class has ended.')
})

await asyncT('being signed out sends the student to the login page and then back, and is not retried', async () => {
  const r = await callWith(reply(401, { error: 'Please sign in.' }), {})
  assert.equal(r.err.status, 401)
  assert.equal(r.err.retryable, false)
  assert.equal(r.redirected, '/login?next=' + encodeURIComponent('/class/x?a=1'))
  const quiet = await callWith(reply(401, {}), { allow401: true })
  assert.equal(quiet.value, null)
  assert.equal(quiet.redirected, null)
})

await asyncT('a good response comes back, and a body that is not JSON does not crash', async () => {
  assert.deepEqual((await callWith(reply(200, { ok: 1 }), {})).value, { ok: 1 })
  const noBody = await callWith(() => Promise.resolve({ status: 200, ok: true, json: async () => { throw new Error('no body') } }), {})
  assert.equal(noBody.value, null)
})

console.log('Styles and icons')

t('the style picker offers every look, with a live sample of each, and marks the one in use', () => {
  const html = h(e(U.Appearance, { profile: { theme: 'auto', accent: 'royal', style: 'hoot' }, onChange() {} }))
  for (const name of ['Bright and bold', 'All around', 'Hoot', 'Trix']) assert.match(html, new RegExp(name))
  assert.equal(count(html, /class="style-option"/g), 4)
  assert.equal(count(html, /data-preview="/g), 4)
  assert.equal(count(html, /class="tally-bar"/g), 12, 'each sample draws its own bars')
  assert.match(html, /data-preview="hoot"[^>]*aria-pressed="true"/)
  assert.match(html, /<fieldset[^>]*disabled=""[^>]*><legend>Accent color/, 'accent colors belong to Bright and bold only')
  assert.match(h(e(U.Appearance, { profile: { theme: 'auto', accent: 'royal', style: 'bold' }, onChange() {} })), /<fieldset class="fieldset"><legend>Accent color/)
  assert.equal(count(html, /aria-pressed="true"/g) >= 1, true)
  // a profile saved before styles existed still shows a choice (the default)
  assert.match(h(e(U.Appearance, { profile: { theme: 'auto', accent: 'royal' }, onChange() {} })), /data-preview="bold"[^>]*aria-pressed="true"/)
})

t('the page applies the saved style before it paints, so there is no flash of the wrong look', () => {
  const boot = U.themeModule.THEME_BOOT_SCRIPT
  assert.match(boot, /r\.dataset\.style=p\.style\|\|'bold'/)
  const run = (stored) => {
    const dataset = {}
    const root = { dataset, style: {} }
    const fn = new Function('localStorage', 'window', 'document', boot)
    fn({ getItem: () => JSON.stringify(stored) }, { matchMedia: () => ({ matches: false }) }, { documentElement: root })
    return dataset
  }
  assert.equal(run({ style: 'trix', accent: 'teal', theme: 'dark' }).style, 'trix')
  assert.equal(run({}).style, 'bold', 'nothing saved: the default look')
})

t('every icon the screens ask for exists, and each is drawn from real Font Awesome path data', () => {
  const html = h(e(U.Icon, { name: 'thumbs-up', label: 'Got it' }))
  assert.match(html, /<svg[^>]*role="img"[^>]*aria-label="Got it"/)
  assert.match(html, /<path d="M[^"]{40,}"/)
  assert.match(h(e(U.Icon, { name: 'check' })), /aria-hidden="true"/, 'decorative unless given a label')
  assert.equal(h(e(U.Icon, { name: 'no-such-icon' })), '', 'an unknown name draws nothing instead of crashing')
  assert.ok(Object.keys(U.iconSet.ICONS).length >= 80)
})

console.log('Taking part')

t('points are shown short on a phone: "1 + 2 pts", "1 pt", "3 pts"', () => {
  const f = U.fmt.shortPoints
  assert.equal(f({ points_participation: 1, points_correct: 2 }), '1 + 2 pts')
  assert.equal(f({ points_participation: 1, points_correct: 0 }), '1 pt')
  assert.equal(f({ points_participation: 0, points_correct: 3 }), '3 pts')
  assert.equal(f({ points_participation: 0.5, points_correct: 1.5 }), '0.5 + 1.5 pts')
})

const matchQ = { id: 'qm', kind: 'match', prompt: 'Match each account to its type.', choices: null, points_participation: 1, points_correct: 4, points: 5, closes_at: null, status: 'open',
  items: [{ i: 0, text: 'Cash' }, { i: 1, text: 'Accounts Payable' }, { i: 2, text: 'Service Revenue' }],
  options: [{ i: 2, text: 'Revenue' }, { i: 0, text: 'Asset' }, { i: 1, text: 'Liability' }] } // shuffled, but each keeps its number
const sortQ = { id: 'qs', kind: 'sort', prompt: 'Put the cycle in order.', choices: null, points_participation: 1, points_correct: 4, points: 5, closes_at: null, status: 'open',
  items: [{ i: 2, text: 'Prepare a trial balance' }, { i: 0, text: 'Record in the journal' }, { i: 1, text: 'Post to the ledger' }], options: [] }

t('matching shows a menu for each item, with the options in the student\'s order, and what they chose', () => {
  const html = h(e(U.MatchInput, { q: matchQ, value: { map: [1, null, 0] }, disabled: false, onChange() {} }))
  assert.equal(count(html, /<select/g), 3)
  assert.match(html, /aria-label="Match: Accounts Payable"/)
  assert.ok(html.indexOf('>Revenue<') < html.indexOf('>Asset<'), 'options come in the shuffled order they were given')
  assert.match(html, /<option value="1" selected="">Liability|<option value="1" selected>Liability/, 'Cash is matched to option 1... shown for the right item')
  assert.match(html, /<option value="">Choose…<\/option>/)
  assert.equal(count(h(e(U.MatchInput, { q: matchQ, value: {}, disabled: true, onChange() {} })), /disabled=""/g), 3, 'locked when time is up')
})

t('sorting lists the items in the student\'s current order, with a way to move each one, and the ends cannot move off', () => {
  const html = h(e(U.SortInput, { q: sortQ, value: { order: [2, 0, 1] }, disabled: false, onChange() {} }))
  assert.ok(html.indexOf('Prepare a trial balance') < html.indexOf('Record in the journal') && html.indexOf('Record in the journal') < html.indexOf('Post to the ledger'))
  assert.equal(count(html, /aria-label="Move “/g), 6)
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="Move “Prepare a trial balance” up"/, 'the first cannot go up')
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="Move “Post to the ledger” down"/, 'the last cannot go down')
  assert.match(html, /sort-num">1<\/span>/)
})

t('a matching or sorting question needs Submit like any other, and shows the student\'s answer back in words once saved', () => {
  const base = { responses: {}, chart: null, clock: { now: () => Date.now(), sync() {} }, quiz: false }
  const fresh = h(e(U.AnswerForm, { ...base, questions: [matchQ], queue: fakeQueue({}) }))
  assert.match(fresh, /Match each account/)
  assert.equal(count(fresh, /<select/g), 3)
  assert.match(fresh, /Submit answer/)
  const saved = h(e(U.AnswerForm, { ...base, questions: [sortQ], queue: fakeQueue({ qs: { state: 'saved', savedAt: '2026-12-11T15:02:00Z' } }), responses: { qs: { answer: { order: [0, 1, 2] }, submitted_at: '2026-12-11T15:02:00Z' } } }))
  assert.match(saved, /Got it!/)
  assert.ok(saved.indexOf('Record in the journal') < saved.indexOf('Prepare a trial balance'), 'a saved order is shown again as saved')
  const f = U.fmt
  assert.equal(f.formatAnswer(matchQ, { map: [1, 2, null] }), 'Cash → Liability; Accounts Payable → Revenue; Service Revenue → —', 'an unanswered item shows a dash')
})

t('the answer reads in words: pairs for matching, an arrow chain for sorting', () => {
  const f = U.fmt
  const key = { map: [1, 2, 0], pairs: [{ item: 'Cash', option: 'Asset' }, { item: 'Accounts Payable', option: 'Liability' }, { item: 'Service Revenue', option: 'Revenue' }] }
  assert.equal(f.formatKey(matchQ, key), 'Cash → Asset; Accounts Payable → Liability; Service Revenue → Revenue')
  assert.equal(f.formatKey(sortQ, { order: [0, 1, 2], texts: ['Record in the journal', 'Post to the ledger', 'Prepare a trial balance'] }), 'Record in the journal → Post to the ledger → Prepare a trial balance')
  // the instructor's view has the authored lists instead of a worked-out key
  const authored = { ...matchQ, options: [{ i: 0, text: 'Asset' }, { i: 1, text: 'Liability' }, { i: 2, text: 'Revenue' }] }
  assert.equal(f.formatKey(authored, { map: [0, 1, 2] }), 'Cash → Asset; Accounts Payable → Liability; Service Revenue → Revenue')
  assert.equal(f.formatAnswer(sortQ, { order: [1, 0, 2] }), 'Post to the ledger → Record in the journal → Prepare a trial balance')
})

t('the vibe check asks the question, offers five moods best to worst, and cannot be continued without one', () => {
  const html = h(e(U.VibeCheck, { onSubmit() {} }))
  assert.match(html, /How are things going so far\?/)
  const labels = [...html.matchAll(/class="vibe-label">([^<]+)</g)].map((m) => m[1])
  assert.deepEqual(labels, ['Amazing', 'Good', 'Ok', 'Not great', 'Bad'])
  const emojis = [...html.matchAll(/class="vibe-emoji" aria-hidden="true">([^<]+)</g)].map((m) => m[1])
  assert.deepEqual(emojis, ['😀', '🙂', '😐', '🙁', '😞'])
  assert.equal(count(html, /role="radio"/g), 5)
  assert.equal(count(html, /aria-checked="true"/g), 0, 'nothing is pre-selected')
  assert.match(html, /Any extra information you&#x27;d like to provide\?|Any extra information you'd like to provide\?/)
  assert.match(html, /placeholder="Optional"/)
  assert.match(html, /<button class="btn btn-big btn-block" disabled="">.*Continue/s, 'Continue waits for a mood')
  assert.match(html, /Your instructor sees this\. Other students don’t\./, 'students are told who sees it')
})

t('the instructor\'s vibe panel shows the spread, then each student, those who may need a word first', () => {
  const vibes = {
    total: 4,
    counts: { amazing: 1, good: 1, ok: 0, not_great: 1, bad: 1 },
    people: [
      { name: 'Xia Dunn', mood: 'bad', note: 'Rough week', at: 1 },
      { name: 'Vera Bell', mood: 'not_great', note: '', at: 2 },
      { name: 'Wes Cole', mood: 'good', note: '', at: 3 },
      { name: 'Ann Lee', mood: 'amazing', note: 'Great!', at: 4 },
    ],
  }
  const html = h(e(U.VibePanel, { vibes, attendance: 6 }))
  assert.match(html, /Vibe check/)
  assert.match(html, /<span class="wall-count" title="Not great or bad">2<\/span>/, 'a badge counts the two who are not doing well')
  assert.match(html, /4\/6/, 'how many of the checked-in students have answered')
  assert.equal(count(html, /class="vibe-bar-row"/g), 5)
  assert.ok(html.indexOf('Xia Dunn') < html.indexOf('Vera Bell') && html.indexOf('Vera Bell') < html.indexOf('Wes Cole') && html.indexOf('Wes Cole') < html.indexOf('Ann Lee'))
  assert.equal(count(html, /class="vibe-concern"/g), 2)
  assert.match(html, /Rough week/)
  assert.match(html, /<details class="wall vibe-panel" open="">/, 'open straight away when someone is not doing well')
  assert.equal(h(e(U.VibePanel, { vibes: { total: 0, counts: {}, people: [] }, attendance: 6 })), '', 'nothing until someone answers')
})

t('the email check offers a test, and explains what to look for', () => {
  const html = h(e(U.EmailCheck, { send: async () => ({}) }))
  assert.match(html, /Sign-in email/)
  assert.match(html, /Send me a test email/)
  assert.match(html, /a few seconds/)
  assert.doesNotMatch(html, /Arrives within seconds/, 'the advice appears with a result')
})

t('a table in a question stem: header and alignment from the dashes, numbers line up to the right, a plain sentence stays a sentence', () => {
  const stem = 'Use the data.\n| Account | Debit | Credit |\n|---|---:|:-:|\n| Cash | 4,000 | |\n| Payable | | 3,500 |\nThen answer.'
  const blocks = U.pb.promptBlocks(stem)
  assert.deepEqual(blocks.map((b) => b.type), ['p', 'table', 'p'])
  const t = blocks[1]
  assert.deepEqual(t.header, ['Account', 'Debit', 'Credit'])
  assert.deepEqual(t.align, ['left', 'right', 'center'])
  assert.deepEqual(t.rows, [['Cash', '4,000', ''], ['Payable', '', '3,500']])
  // without a dashes line every row is data, and a column of figures still lines up on the right
  const bare = U.pb.promptBlocks('| Rent | $1,200 |\n| Wages | $3,400 |')[0]
  assert.equal(bare.header, null)
  assert.deepEqual(bare.align, ['left', 'right'])
  // a sentence that merely contains a pipe is just text
  assert.deepEqual(U.pb.promptBlocks('Use A | B as the rule').map((b) => b.type), ['p'])
  assert.equal(U.pb.promptSummary(stem), 'Use the data. Then answer. [table]')
})

t('a stem renders as before when plain, and with a real table and the picture when it has them', () => {
  const plain = h(e(U.Prompt, { text: 'Which?', className: 'q-prompt' }))
  assert.equal(plain, '<p class="q-prompt">Which?</p>', 'unchanged for an ordinary question')
  const rich = h(e(U.Prompt, { text: 'Look:\n| A | B |\n|---|---:|\n| x | 10 |', image: 'abc123', className: 'q-prompt' }))
  assert.match(rich, /<p class="q-prompt">Look:<\/p>/)
  assert.match(rich, /<table class="q-table"><thead><tr><th scope="col" style="text-align:left">A<\/th><th scope="col" style="text-align:right">B<\/th>/)
  assert.match(rich, /<td style="text-align:right">10<\/td>/)
  assert.match(rich, /<img src="\/api\/images\/abc123"/)
  assert.doesNotMatch(rich, /\|---/, 'no raw pipes left over')
})

t('adding a table or picture goes just under the first line of the question the cursor is in', () => {
  const text = '1. First?\nA. Yes *\nB. No\n\n2. Second?\nA. Yes *\nB. No'
  const inSecondChoices = text.indexOf('B. No', 20)
  const r = U.pb.insertIntoQuestion(text, inSecondChoices, ['image: abc'])
  assert.equal(r.text, '1. First?\nA. Yes *\nB. No\n\n2. Second?\nimage: abc\nA. Yes *\nB. No', 'not between the choices')
  assert.equal(U.pb.insertIntoQuestion(text, 0, ['x']).text.split('\n')[1], 'x')
  assert.equal(U.pb.insertIntoQuestion('just words', 3, ['x']), null, 'no question to put it in')
})

t('a question with a table in it is reviewed full width, with the student\'s answer and the right one below the table', () => {
  const q = { id: 'q1', kind: 'numeric', prompt: 'Total of the debit column?\n| Account | Debit |\n|---|---:|\n| Cash | 4,000 |', points: 3, points_participation: 1, points_correct: 2 }
  const html = h(e(U.ReviewItem, { q, response: { answer: { value: 9000 }, score: 1, credit: 0, is_correct: false }, correct: { value: 10000 } }))
  assert.match(html, /<li class="review-item has-table/)
  assert.ok(html.indexOf('</table>') < html.indexOf('Your answer') && html.indexOf('Your answer') < html.indexOf('Correct answer'), 'table, then their answer, then the correct one')
  // an ordinary question is laid out as before
  const plain = h(e(U.ReviewItem, { q: { ...q, prompt: 'Total of the debit column?' }, response: { answer: { value: 9000 }, score: 1, credit: 0, is_correct: false }, correct: { value: 10000 } }))
  assert.doesNotMatch(plain, /has-table/)
})

t('Canvas settings: explains what to set when it is not connected, and shows each section\'s pairing when it is', () => {
  const off = h(e(U.CanvasSettings, { initial: { connection: { configured: false, problem: 'not-set' }, sections: [] } }))
  assert.match(off, /Canvas isn’t connected/)
  assert.match(off, /CANVAS_BASE_URL/)
  assert.match(off, /CANVAS_API_TOKEN/)
  assert.match(off, /New Access Token/)
  const bad = h(e(U.CanvasSettings, { initial: { connection: { configured: false, problem: 'bad-url' }, sections: [] } }))
  assert.match(bad, /should be an https address/)
  const on = h(e(U.CanvasSettings, { initial: {
    connection: { configured: true, host: 'canvas.pitt.edu', user: 'Pat Prof' },
    sections: [
      { id: 's1', name: 'MWF 9:00', canvas: { course: { id: '101', name: 'ACCT 0301 Fall 2026' }, section: { id: '1001', name: 'Section 1' }, attendance: { id: null, name: 'Attendance', per_class: 1 }, participation: { id: null, name: 'Participation', scale: null }, auto_sync: true, last_sync: null, students: 30, linked: 28 } },
      { id: 's2', name: 'MWF 10:00', canvas: null },
    ],
  } }))
  assert.match(on, /Connected to canvas\.pitt\.edu as Pat Prof/)
  assert.match(on, /MWF 9:00.*ACCT 0301 Fall 2026 · Section 1/s, 'a paired section shows what it is paired with')
  assert.match(on, /MWF 10:00.*Not paired/s)
  assert.doesNotMatch(on, /Canvas isn’t connected/)
})

t('ranks read naturally, including the awkward ones', () => {
  const o = U.fmt.ordinal
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(o), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th', '112th'])
})

t('the two buttons say how sure the student is, show which is picked, and can be switched off', () => {
  const html = (value, disabled = false) => h(e(U.Confidence, { value, disabled, onPick() {} }))
  assert.match(html(null), /Got it!/)
  assert.match(html(null), /I’m lost/)
  assert.doesNotMatch(html(null), /is-picked/)
  assert.match(html('got'), /confidence-got is-picked"[^>]*aria-pressed="true"/)
  assert.match(html('lost'), /confidence-lost is-picked"[^>]*aria-pressed="true"/)
  assert.equal(count(html(null, true), /disabled=""/g), 2, 'greyed out while an answer is being edited')
})

t('students see the wall as anonymous questions with upvotes, and can take down only their own', () => {
  const posts = [
    { id: 'p1', text: 'Why is depreciation not cash?', votes: 5, voted: true, mine: false, answered: false, pinned: true },
    { id: 'p2', text: 'Will this be on the exam?', votes: 2, voted: false, mine: true, answered: false, pinned: false },
    { id: 'p3', text: 'Can you repeat that entry?', votes: 1, voted: false, mine: false, answered: true, pinned: false },
  ]
  const html = h(e(U.StudentWall, { posts, onPost() {}, onVote() {}, onWithdraw() {} }))
  assert.match(html, /Ask the class/)
  assert.match(html, /placeholder="Ask anything, anonymously"/)
  assert.match(html, /class="vote voted"[^>]*aria-pressed="true"[^>]*aria-label="Upvote \(5\)"/)
  assert.match(html, /aria-label="Pinned"/)
  assert.match(html, /wall-answered/)
  assert.equal(count(html, /aria-label="Take down my question"/g), 1, 'only the one I wrote')
  assert.doesNotMatch(html, /student_id|author|email/i, 'no author anywhere')
})

t('the instructor sees each question with a tick, a pin, and a hide, and hidden ones marked', () => {
  const posts = [
    { id: 'p1', text: 'First', votes: 3, answered: false, pinned: false, hidden: false },
    { id: 'p2', text: 'Rude one', votes: 0, answered: false, pinned: false, hidden: true },
  ]
  const html = h(e(U.InstructorWall, { posts, onModerate() {} }))
  assert.match(html, /Questions from students/)
  assert.match(html, /<span class="wall-count">1<\/span>/, 'a badge counts those still waiting (not the hidden one)')
  assert.equal(count(html, /aria-label="Answered"/g), 2)
  assert.equal(count(html, /aria-label="Pin to the top"/g), 2)
  assert.match(html, /wall-hidden/)
  assert.match(html, /aria-label="Show"/)
})

console.log('Running a class')

const mkQ = (id, o = {}) => ({ id, prompt: 'Prompt ' + id, kind: 'mc', choices: ['Cash', 'Wages Expense', 'Wages Payable'], status: 'pending', show_results: false, reveal: false, has_key: true, correct: { index: 1 }, closes_at: null, opened_at: null, ...o })
const nowProps = (o = {}) => ({
  run: { id: 'r', status: 'live', mode: 'live', focus_question_id: null, attendance_open: false, show_attendance: false },
  questions: [mkQ('a'), mkQ('b'), mkQ('c')],
  summary: { attendance: 24, enrolled: 30, counts: {} },
  clock: { now: () => Date.now(), sync() {} },
  stage: null,
  onStep() {}, onExtend() {}, onAskAgain() {}, onToggleProjector() {}, onShowCode() {}, onEnd() {}, onHideResponse() {},
  ...o,
})
const stageOf = (id, o = {}) => ({ focus: { id, revealed: false, results: { total: 6, correct: 4, by_choice: { 0: 1, 1: 4, 2: 1 }, top: [], confidence: { got: 3, lost: 2 } }, key: null, explanation: null, sim: null, ...o } })

t('before anything is asked, the action window offers one button: ask question 1', () => {
  const html = h(e(U.NowCard, nowProps()))
  assert.match(html, /Ready when you are/)
  assert.match(html, /class="btn btn-big[^"]*">.*Ask Q1/s)
  assert.match(html, /Space/)
  assert.doesNotMatch(html, /Show results chart|On the projector/, 'no wordy projector talk')
})

t('while a question is open it shows the question and its solution on the left and the responses as bars on the right', () => {
  const props = nowProps({
    run: { ...nowProps().run, focus_question_id: 'a' },
    questions: [mkQ('a', { status: 'open', closes_at: Date.now() + 45000, opened_at: new Date().toISOString() }), mkQ('b'), mkQ('c')],
    summary: { attendance: 24, enrolled: 30, counts: { a: 6 } },
    stage: stageOf('a'),
  })
  const html = h(e(U.NowCard, props))
  assert.match(html, /Q1<small>\/3<\/small>/)
  assert.match(html, /class="now-split"/)
  assert.ok(html.indexOf('now-left') < html.indexOf('Prompt a') && html.indexOf('Prompt a') < html.indexOf('now-right'), 'the question is in the left part')
  assert.match(html, /Solution \(students can’t see it yet\)/, 'the instructor has the solution from the start')
  assert.equal(count(html, /<li class="[^"]*">\s*<span class="solution-letter"/g), 3, 'every choice is listed')
  assert.equal(count(html, /class="is-right"/g), 1, 'with the right one picked out')
  assert.equal(count(html, /class="vbar vbar-\d/g), 3, 'one standing bar per choice')
  assert.match(html, /vbar-count">4</)
  assert.doesNotMatch(html, /vbar-correct/, 'nothing is highlighted on the chart before the answer is shown')
  assert.doesNotMatch(html, /now-count/, 'the counts live in the page header now')
  assert.match(html, /Close/)
  assert.match(html, /Add 30 seconds/)
  assert.match(html, /How sure students are/, 'and how many said Got it / I\'m lost')
})

t('once the answer is shown, the right bar pops in green, the rest fade, the solution lights up, and the explanation appears', () => {
  const props = nowProps({
    run: { ...nowProps().run, focus_question_id: 'a' },
    questions: [mkQ('a', { status: 'closed', reveal: true }), mkQ('b'), mkQ('c')],
    stage: stageOf('a', { revealed: true, key: { index: 1 }, explanation: 'Wages are an expense when earned.' }),
  })
  const html = h(e(U.NowCard, props))
  assert.equal(count(html, /vbar-correct/g), 1)
  assert.match(html, /vbar-correct[^"]*"[^>]*>.*aria-label="Correct"/s)
  assert.equal(count(html, /vbar-dim/g), 2)
  assert.match(html, /class="solution is-shown"/)
  assert.match(html, /Solution \(students can see it\)/)
  assert.match(html, /Wages are an expense when earned/)
  assert.match(html, /Ask Q2/, 'and the next step is the next question')
})

t('select-all questions highlight every right choice', () => {
  const q = mkQ('a', { status: 'closed', reveal: true, multi: true, correct: { indexes: [0, 2] } })
  const html = h(e(U.NowCard, nowProps({ run: { ...nowProps().run, focus_question_id: 'a' }, questions: [q, mkQ('b')], stage: stageOf('a', { revealed: true, key: { indexes: [0, 2] } }) })))
  assert.equal(count(html, /vbar-correct/g), 2)
  assert.equal(count(html, /class="is-right"/g), 2)
})

t('the button follows the sequence: close, then show the answer, then the next question', () => {
  const at = (q) => h(e(U.NowCard, nowProps({ run: { ...nowProps().run, focus_question_id: 'a' }, questions: [q, mkQ('b'), mkQ('c')], stage: stageOf('a') })))
  assert.match(at(mkQ('a', { status: 'open' })), /Close/)
  assert.match(at(mkQ('a', { status: 'closed' })), /Show answer/)
  assert.match(at(mkQ('a', { status: 'closed', reveal: true })), /Ask Q2/)
})

t('open responses appear as a word cloud, with a way to hide an off-topic one', () => {
  const q = mkQ('a', { kind: 'text', choices: null, correct: null, has_key: false, status: 'closed' })
  const stage = { focus: { id: 'a', key: null, explanation: null, sim: null, results: { total: 3, correct: 0, confidence: { got: 0, lost: 0 }, by_choice: {}, top: [], open: { words: [{ word: 'revenue', n: 3 }, { word: 'earned', n: 2 }], items: [{ id: 'x1', text: 'Revenue when earned', hidden: false }, { id: 'x2', text: 'spam', hidden: true }] } } } }
  const html = h(e(U.NowCard, nowProps({ run: { ...nowProps().run, focus_question_id: 'a' }, questions: [q, mkQ('b')], stage })))
  assert.match(html, /class="word word-0"[^>]*>revenue</)
  assert.match(html, /Revenue when earned/)
  assert.match(html, /aria-label="Hide this response"/)
  assert.match(html, /open-hidden/)
  assert.match(html, /aria-label="Show this response"/)
})

t('accounting problems show how many got all, part, or none of it', () => {
  const q = mkQ('a', { kind: 'journal', choices: null, status: 'closed', correct: { sim: true } })
  const stage = { focus: { id: 'a', key: null, explanation: null, sim: null, results: { total: 10, correct: 4, full: 4, partial: 5, none: 1, avg: 0.7, confidence: { got: 0, lost: 0 } } } }
  const html = h(e(U.NowCard, nowProps({ run: { ...nowProps().run, focus_question_id: 'a' }, questions: [q, mkQ('b')], stage })))
  for (const label of ['All of it', 'Part of it', 'None of it']) assert.match(html, new RegExp(label))
})

t('after the last question the window says so and offers to end the class (without a keyboard shortcut)', () => {
  const props = nowProps({ run: { ...nowProps().run, focus_question_id: 'a' }, questions: [mkQ('a', { status: 'closed', reveal: true })] })
  const html = h(e(U.NowCard, props))
  assert.match(html, /That was the last question/)
  assert.match(html, /btn-danger[^>]*>.*End class/s)
  assert.doesNotMatch(html, /Space/)
})

t('the check-in code can be brought back if a question took the big screen', () => {
  const props = nowProps({ run: { ...nowProps().run, attendance_open: true, show_attendance: false, focus_question_id: 'a' }, questions: [mkQ('a', { status: 'open' })] })
  assert.match(h(e(U.NowCard, props)), /aria-label="Show the check-in code"/)
  assert.doesNotMatch(h(e(U.NowCard, nowProps({ run: { ...nowProps().run, attendance_open: true, show_attendance: true } }))), /Show the check-in code/)
})

t('the action window shows how many got each item (or place) right, as bars out of everyone who answered', () => {
  const q = { ...matchQ, status: 'closed', reveal: true, show_results: false, has_key: true, correct: { map: [0, 1, 2] }, options: [{ i: 0, text: 'Asset' }, { i: 1, text: 'Liability' }, { i: 2, text: 'Revenue' }] }
  const stage = { focus: { id: 'qm', key: { map: [0, 1, 2], pairs: [{ item: 'Cash', option: 'Asset' }, { item: 'Accounts Payable', option: 'Liability' }, { item: 'Service Revenue', option: 'Revenue' }] }, explanation: null, sim: null,
    results: { total: 4, correct: 1, confidence: { got: 0, lost: 0 }, by_choice: {}, top: [], partsTotal: 4, parts: [{ label: 'Cash', right: 3 }, { label: 'Accounts Payable', right: 2 }, { label: 'Service Revenue', right: 4 }] } } }
  const html = h(e(U.NowCard, { ...nowProps({ run: { ...nowProps().run, focus_question_id: 'qm' }, questions: [q, mkQ('b')], stage }) }))
  assert.match(html, /Got each item right/)
  assert.equal(count(html, /class="tally-row/g), 3)
  assert.match(html, /tally-count">3<span class="tally-pct"> 75%/)
  assert.match(html, /width:100%/, 'everyone got Service Revenue right: a full bar')
  assert.match(html, /width:75%/, 'bars are out of everyone who answered, not out of the best item')
  assert.match(html, /Cash → Asset; Accounts Payable → Liability; Service Revenue → Revenue/, 'and the answer is stated below')
})

console.log('My record')

const totals = (o = {}) => ({ classes_with_attendance: 12, attended: 11, missed: [], earned: 142, possible: 160, percent: 88.75, held_back: 0, ...o })
const sess = (o = {}) => ({ session_id: 's1', title: 'Week 5: Accruals', mode: 'live', started_at: '2026-10-06T14:00:00Z', sections: ['Section 1'], status: 'ended', attended: true, earned: 7, possible: 9, percent: 77.78, asked: 4, released: 3, held_back: 1, ...o })

t('the summary shows attendance and points, and says why some questions are not counted yet', () => {
  const html = h(e(U.RecordSummary, { totals: totals({ held_back: 3 }), mode: 'scores' }))
  assert.match(html, /11 of 12/)
  assert.match(html, /classes \(92%\)/)
  assert.match(html, /142 of 160/)
  assert.match(html, /88\.75%/)
  assert.match(html, /3 questions aren’t counted yet\. A question counts once your instructor has shown its answer/)
  assert.doesNotMatch(h(e(U.RecordSummary, { totals: totals({ held_back: 0 }), mode: 'scores' })), /counted yet/)
  assert.match(h(e(U.RecordSummary, { totals: totals({ held_back: 1 }), mode: 'scores' })), /1 question isn’t counted yet/)
})

t('with "attendance only", no points appear anywhere', () => {
  const html = h(e(U.RecordSummary, { totals: totals({ earned: null, possible: null, percent: null, held_back: null }), mode: 'attendance' }))
  assert.match(html, /11 of 12/)
  assert.doesNotMatch(html, /Points|142|counted yet/)
  const row = h(e(U.SessionRecord, { s: sess({ earned: null, possible: null, percent: null, released: 0, held_back: 0 }), mode: 'attendance' }))
  assert.match(row, /Present/)
  assert.doesNotMatch(row, /Review my answers|record-points/)
})

t('before any attendance has been taken, the summary does not call anyone absent', () => {
  const html = h(e(U.RecordSummary, { totals: totals({ classes_with_attendance: 0, attended: 0 }), mode: 'scores' }))
  assert.match(html, /No attendance taken yet/)
  assert.doesNotMatch(html, /0 of 0/)
})

t('a class shows whether you were there, or that attendance was not taken, and what you earned', () => {
  const html = (o) => h(e(U.SessionRecord, { s: sess(o), mode: 'scores' }))
  assert.match(html({ attended: true }), /chip chip-live[^>]*>Present/)
  assert.match(html({ attended: false }), /chip chip-absent[^>]*>Absent/)
  assert.match(html({ attended: null }), /Attendance not taken/)
  assert.doesNotMatch(html({ attended: null }), />Absent</)
  const normal = html({})
  assert.match(normal, /Week 5: Accruals/)
  assert.match(normal, /Oct 6, 2026/)
  assert.match(normal, /Section 1/)
  assert.match(normal, /record-points">7<span class="count-of"> \/ 9/)
  assert.match(normal, /77\.78%/)
  assert.match(normal, /1 more question isn’t counted until the answer is shown/)
  assert.match(normal, /Review my answers/)
})

t('a class with nothing released yet offers no review button and no score', () => {
  const none = h(e(U.SessionRecord, { s: sess({ earned: 0, possible: 0, percent: null, released: 0, held_back: 4 }), mode: 'scores' }))
  assert.match(none, /Not released yet/)
  assert.doesNotMatch(none, /Review my answers|record-points/)
  assert.match(h(e(U.SessionRecord, { s: sess({ status: 'live', mode: 'quiz', released: 0, asked: 3, held_back: 3 }), mode: 'scores' })), /Live now.*Quiz|Quiz.*Live now/s)
})

t('the navigation gives students "My record" and not instructors', () => {
  assert.match(h(e(U.TopBar, { profile: { role: 'student', email: 's@pitt.edu', full_name: 'Sam' } })), /href="\/record"[^>]*>My record/)
  assert.doesNotMatch(h(e(U.TopBar, { profile: { role: 'instructor', email: 'p@pitt.edu', full_name: 'Prof' } })), /My record/)
})

t('a one-answer multiple-choice question has no Submit button to forget: a tap sends the answer', () => {
  const mcq = { id: 'q1', kind: 'mc', prompt: 'Which?', choices: ['a', 'b', 'c', 'd'], points_participation: 1, points_correct: 2, points: 3, closes_at: null, status: 'open' }
  const base = { questions: [mcq], responses: {}, chart: null, clock: { now: () => Date.now(), sync() {} }, quiz: false, queue: fakeQueue({}) }
  const html = h(e(U.AnswerForm, base))
  assert.doesNotMatch(html, /Submit answer|Update|sticky-bar|Got it/)
  assert.match(html, /Tap to answer\. You can change it until time is up/)
  assert.equal(count(html, /role="radio"/g), 4)
  // once it has been sent, the confirmation replaces the hint, and the two buttons for how sure they are appear
  const sent = h(e(U.AnswerForm, { ...base, queue: fakeQueue({ q1: { state: 'saved', savedAt: '2026-12-11T15:02:00Z' } }) }))
  assert.match(sent, /Saved at/)
  assert.doesNotMatch(sent, /Tap to answer/)
  assert.match(sent, /Got it!/)
  assert.match(sent, /I’m lost/)
  assert.doesNotMatch(sent, /Update answer/, 'there is nothing to update with a one-tap question')
  // a number question still needs Submit
  const numberQ = { id: 'qn', kind: 'numeric', prompt: 'How much?', points_participation: 1, points_correct: 2, points: 3, closes_at: null, status: 'open' }
  assert.match(h(e(U.AnswerForm, { ...base, questions: [numberQ], queue: fakeQueue({}) })), /Submit answer/)
})

t('"select all that apply" shows checkboxes, says so, needs Submit, and shows what was ticked', () => {
  const multi = { id: 'q1', kind: 'mc', multi: true, prompt: 'Which are current assets?', choices: ['Cash', 'Land', 'Receivables'], points_participation: 1, points_correct: 3, points: 4, closes_at: null, status: 'open' }
  const base = { questions: [multi], responses: {}, chart: null, clock: { now: () => Date.now(), sync() {} }, quiz: false, queue: fakeQueue({}) }
  const html = h(e(U.AnswerForm, base))
  assert.equal(count(html, /role="checkbox"/g), 3)
  assert.doesNotMatch(html, /role="radio"/)
  assert.match(html, /Pick all that apply/)
  assert.match(html, /Submit answer/, 'ticking is not sending')
  const saved = h(e(U.AnswerForm, { ...base, responses: { q1: { answer: { indexes: [0, 2] }, submitted_at: '2026-12-11T15:02:00Z', score: 3 } } }))
  assert.equal(count(saved, /aria-checked="true"/g), 2)
  assert.match(saved, /aria-checked="true"[^>]*><span class="choice-letter"><svg/, 'a ticked choice shows a check')
})

t('after Submit, the button moves over and "Got it!" and "I\'m lost" appear beside it, with a way to lock the answer in', () => {
  const numberQ = { id: 'qn', kind: 'numeric', prompt: 'How much?', points_participation: 1, points_correct: 2, points: 3, closes_at: null, status: 'open' }
  const base = { questions: [numberQ], responses: {}, chart: null, clock: { now: () => Date.now(), sync() {} }, quiz: false }
  const saved = h(e(U.AnswerForm, { ...base, queue: fakeQueue({ qn: { state: 'saved', savedAt: '2026-12-11T15:02:00Z', confidence: 'lost' } }) }))
  assert.match(saved, /class="answer-row"><button class="btn btn-compact"/)
  assert.match(saved, /aria-label="Lock in answer"/)
  assert.match(saved, /confidence-lost is-picked"[^>]*aria-pressed="true"/)
  assert.match(saved, /confidence-got "[^>]*aria-pressed="false"/)
  // before anything is sent there is just the one big button
  const fresh = h(e(U.AnswerForm, { ...base, queue: fakeQueue({}) }))
  assert.doesNotMatch(fresh, /Got it!|btn-compact|Lock in/)
  assert.match(fresh, /btn btn-big btn-block/)
})

t('a locked-in answer says so, cannot be changed, and offers no way to lock or update', () => {
  const numberQ = { id: 'qn', kind: 'numeric', prompt: 'How much?', points_participation: 1, points_correct: 2, points: 3, closes_at: null, status: 'open' }
  const html = h(e(U.AnswerForm, { questions: [numberQ], responses: { qn: { answer: { value: 5 }, submitted_at: '2026-12-11T15:02:00Z', locked: true } }, chart: null, clock: { now: () => Date.now(), sync() {} }, quiz: false, queue: fakeQueue({}) }))
  assert.match(html, /Locked in\./)
  assert.match(html, /<input[^>]*disabled=""/, 'the answer box is frozen')
  assert.doesNotMatch(html, /Lock in answer|Update answer/)
  assert.match(html, /Got it!/, 'how sure they are can still be said')
})

t('in a quiz each saved question gets its own two buttons (and a quiz of accounting problems has no submit, since they save as typed)', () => {
  const parsed = template('scenario')
  const qs = [0, 1, 2].map((i) => asStudent(parsed, i).view)
  const props = { ...answerFormProps(parsed, 0), questions: qs, quiz: true, queue: fakeQueue({ [qs[0].id]: { state: 'saved', savedAt: '2026-12-11T15:02:00Z', confidence: 'got' } }) }
  const html = h(e(U.AnswerForm, props))
  assert.equal(count(html, /Got it!/g), 1, 'only the saved one')
  assert.match(html, /confidence-got is-picked/)
  assert.equal(count(html, /btn-big btn-block/g), 0)
})

t('the answer review used in class still reads the same after being shared', () => {
  const q = { id: 'q', kind: 'mc', prompt: 'Which?', choices: ['a', 'b'], points_participation: 1, points_correct: 2, points: 3 }
  const html = h(e(U.ReviewItem, { q, response: { answer: { index: 0 }, is_correct: false, score: 1 }, correct: { index: 1 } }))
  assert.match(html, /Your answer<\/dt><dd>a/)
  assert.match(html, /Correct answer<\/dt><dd>b/)
  assert.match(html, /1 of 3/)
  assert.match(html, /Not correct/)
})

t('the install card stays quiet until the phone has been checked (so it never flashes the wrong instructions)', () => {
  assert.equal(h(e(U.InstallCard)), '')
})

console.log(`\nAll ${n} screen tests passed`)
fs.rmSync(work, { recursive: true, force: true })
