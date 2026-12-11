// Run with:  node tests/sim.test.mjs
// Tests the accounting engine: formulas, per-student numbers, and grading.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-sim-'))
fs.mkdirSync(path.join(work, 'lib'), { recursive: true })
fs.copyFileSync(path.join(root, 'lib/sim.js'), path.join(work, 'lib/sim.js'))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')
const S = await import(pathToFileURL(path.join(work, 'lib/sim.js')).href)

let n = 0
const t = (name, fn) => { fn(); n++; console.log('  ok  ', name) }
const throwsMsg = (fn, re) => assert.throws(fn, (e) => e instanceof S.SimError && re.test(e.message), String(re))

console.log('Numbers and formulas')
t('number formatting', () => {
  assert.equal(S.fmtNum(12500), '12,500')
  assert.equal(S.fmtNum(12.5), '12.50')
  assert.equal(S.fmtNum(-3), '-3')
  assert.equal(S.fmtNum(1234567.891), '1,234,567.89')
  assert.equal(S.fmtMoney(-1200), '(1,200)')
  assert.equal(S.fmtMoney(0), '0')
  assert.equal(S.round2(1.005), 1.01)
  assert.equal(S.round2(-1.005), -1.01)
})

t('formulas: precedence, parentheses, powers, percent, functions', () => {
  const E = (s, env = {}) => S.evalExpr(s, env)
  assert.equal(E('2 + 3 * 4'), 14)
  assert.equal(E('(2 + 3) * 4'), 20)
  assert.equal(E('10 - 4 - 3'), 3)
  assert.equal(E('2 ^ 3 ^ 2'), 512)
  assert.equal(E('-2 ^ 2'), -4)
  assert.equal(E('-(3 + 2)'), -5)
  assert.equal(E('50000 * 6% * 3/12'), 750)
  assert.equal(E('rate * days', { rate: 150, days: 3 }), 450)
  assert.equal(E('round(10 / 3, 2)'), 3.33)
  assert.equal(E('round(2.5)'), 3)
  assert.equal(E('round(1.005, 2)'), 1.01)
  assert.equal(E('max(1, 5, 3) - min(4, 2)'), 3)
  assert.equal(E('abs(-7) + floor(2.9) + ceil(2.1)'), 12)
  assert.equal(E('.5 + 1.25'), 1.75)
})

t('formula mistakes give readable errors', () => {
  throwsMsg(() => S.evalExpr('rate * 2', {}), /Unknown name “rate”/)
  throwsMsg(() => S.evalExpr('1 / 0'), /divides by zero/)
  throwsMsg(() => S.evalExpr('$500 + 1'), /\$ sign/)
  throwsMsg(() => S.evalExpr('foo(3)'), /Unknown function “foo”/)
  throwsMsg(() => S.evalExpr('(1 + 2'), /missing its \)/)
  throwsMsg(() => S.evalExpr('1 +'), /ends too soon/)
  throwsMsg(() => S.evalExpr('1 2'), /Unexpected/)
  throwsMsg(() => S.evalExpr(''), /empty/)
  throwsMsg(() => S.evalExpr('name + 1', { name: 'Hartwell' }), /text, not a number/)
})

t('formulas cannot run code or reach the program’s internals', () => {
  for (const evil of ['constructor', '__proto__', 'process', 'toString', 'globalThis']) {
    throwsMsg(() => S.evalExpr(evil, {}), /Unknown name/)
  }
  assert.throws(() => S.evalExpr('constructor("return 1")()', {}))
  assert.throws(() => S.evalExpr('a.b', { a: 1 }))
  assert.throws(() => S.evalExpr('a[0]', { a: 1 }))
  assert.throws(() => S.evalExpr('1; 2'))
})

t('names used by a formula', () => {
  assert.deepEqual([...S.exprNames('round(rate * days, 2) + base')].sort(), ['base', 'days', 'rate'])
})

console.log('Per-student numbers')
t('same student, same numbers, every time', () => {
  const defs = [{ name: 'wages', def: 'random 2000..8000 step 100' }, { name: 'days', def: 'random 2..4' }]
  const a = S.makeEnv(defs, 'student-1|q1')
  const b = S.makeEnv(defs, 'student-1|q1')
  assert.deepEqual(a, b)
})

t('different students get different numbers, always inside the range and on the step', () => {
  const defs = [{ name: 'wages', def: 'random 2000..8000 step 100' }, { name: 'days', def: 'random 2..4' }]
  const seen = new Set()
  for (let i = 0; i < 300; i++) {
    const e = S.makeEnv(defs, `student-${i}|q1`)
    assert.ok(e.wages >= 2000 && e.wages <= 8000 && e.wages % 100 === 0, e.wages)
    assert.ok([2, 3, 4].includes(e.days), e.days)
    seen.add(e.wages)
  }
  assert.ok(seen.size > 40, `only ${seen.size} distinct values`)
})

t('every value in a range gets used, including both ends', () => {
  const counts = {}
  for (let i = 0; i < 600; i++) {
    const v = S.makeEnv([{ name: 'd', def: 'random 2..4' }], `s${i}|q`).d
    counts[v] = (counts[v] || 0) + 1
  }
  assert.deepEqual(Object.keys(counts).sort(), ['2', '3', '4'])
  assert.ok(Object.values(counts).every((c) => c > 120), JSON.stringify(counts))
})

t('adding a variable does not change the others', () => {
  const one = S.makeEnv([{ name: 'a', def: 'random 1..1000' }], 's|q')
  const two = S.makeEnv([{ name: 'b', def: 'random 1..1000' }, { name: 'a', def: 'random 1..1000' }], 's|q')
  assert.equal(one.a, two.a)
})

t('pick, formulas that use earlier variables, and decimals', () => {
  const e = S.makeEnv(
    [
      { name: 'company', def: 'pick Hartwell, Brookside, Cedar Grove' },
      { name: 'months', def: 'pick 3, 6, 9' },
      { name: 'rate', def: 'random 4..8' },
      { name: 'interest', def: 'round(10000 * rate% * months / 12, 2)' },
      { name: 'price', def: 'random 1.5..2.5 step 0.25' },
    ],
    'sx|q'
  )
  assert.ok(['Hartwell', 'Brookside', 'Cedar Grove'].includes(e.company))
  assert.ok([3, 6, 9].includes(e.months))
  assert.equal(e.interest, S.round2(10000 * (e.rate / 100) * e.months / 12))
  assert.ok([1.5, 1.75, 2, 2.25, 2.5].includes(e.price), e.price)
})

t('"numbers: same" style seeds give every student the same numbers', () => {
  const q = { id: 'q1', defs: [{ name: 'x', def: 'random 1..100000' }], same: true }
  assert.equal(S.buildEnv(q, null, 'alice').x, S.buildEnv(q, null, 'bob').x)
  assert.notEqual(S.buildEnv({ ...q, same: false }, null, 'alice').x, S.buildEnv({ ...q, same: false }, null, 'bob').x)
})

t('a scenario’s numbers are shared by every question in it, and a question can add its own', () => {
  const scenario = { id: 'sc1', defs: [{ name: 'rate', def: 'random 150..250 step 10' }], same: false }
  const q1 = { id: 'q1', defs: [] }
  const q2 = { id: 'q2', defs: [{ name: 'total', def: 'rate * 3' }] }
  const e1 = S.buildEnv(q1, scenario, 'alice')
  const e2 = S.buildEnv(q2, scenario, 'alice')
  assert.equal(e1.rate, e2.rate)
  assert.equal(e2.total, e2.rate * 3)
  assert.notEqual(S.buildEnv(q1, scenario, 'bob').rate === e1.rate && S.buildEnv(q1, scenario, 'carol').rate === e1.rate, true, 'students differ')
})

t('variable definitions that are wrong are explained', () => {
  throwsMsg(() => S.parseVarDef('random 5..1'), /smaller number to the larger/)
  throwsMsg(() => S.parseVarDef('random 1..10 step 0'), /more than zero/)
  throwsMsg(() => S.parseVarDef('random lots'), /Write random ranges like/)
  throwsMsg(() => S.parseVarDef('pick '), /needs a list/)
  throwsMsg(() => S.parseVarDef('1 +'), /ends too soon/)
})

t('text placeholders become numbers; unknown ones are left alone', () => {
  const env = { wages: 4500, company: 'Hartwell', rate: 6 }
  assert.equal(S.renderText('{company} owes ${wages} at {rate}%', env), 'Hartwell owes $4,500 at 6%')
  assert.equal(S.renderText('Half is {wages / 2}', env), 'Half is 2,250')
  assert.equal(S.renderText('keep {mystery} and {1 +}', env), 'keep {mystery} and {1 +}')
  assert.deepEqual(S.textProblems('ok {wages} bad {nope}', env).length, 1)
})

console.log('Journal entries')
const wagesEntry = (amt = 'rate * days') => ({
  label: 'Dec 31',
  lines: [
    { side: 'D', names: ['Wages Expense', 'Salaries Expense'], amount: amt },
    { side: 'C', names: ['Wages Payable', 'Salaries Payable'], amount: amt },
  ],
})
const journal = { entries: [wagesEntry()], accounts: null, tolerance: 0.01 }
const env = { rate: 200, days: 3 } // wages = 600
const L = (account, side, amount) => ({ account, side, amount })
const gj = (spec, e, ans) => S.gradeSim('journal', spec, e, S.cleanSimAnswer('journal', spec, { entries: ans }))

t('the key uses this student’s numbers, and the student view never contains it', () => {
  assert.deepEqual(S.keyFor('journal', journal, env).entries[0].lines.map((l) => [l.side, l.amount]), [['D', 600], ['C', 600]])
  const view = S.renderSim('journal', journal, env)
  assert.equal(JSON.stringify(view).includes('Wages'), false)
  assert.equal(JSON.stringify(view).includes('600'), false)
})

t('a correct entry earns full credit; either side order, either account name', () => {
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 600), L('Wages Payable', 'C', 600)]]).credit, 1)
  assert.equal(gj(journal, env, [[L('Wages Payable', 'C', 600), L('Wages Expense', 'D', 600)]]).credit, 1)
  assert.equal(gj(journal, env, [[L('salaries expense', 'D', 600), L('  Salaries   Payable ', 'C', 600)]]).credit, 1, 'alternatives and sloppy spacing')
})

t('half right is half credit', () => {
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 600), L('Cash', 'C', 600)]]).credit, 0.5)
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 600)]]).credit, 0.5, 'a missing line')
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 500), L('Wages Payable', 'C', 600)]]).credit, 0.5, 'wrong amount')
  assert.equal(gj(journal, env, [[L('Wages Expense', 'C', 600), L('Wages Payable', 'D', 600)]]).credit, 0, 'sides swapped')
})

t('extra wrong lines cost credit, so listing every account does not work', () => {
  const g = gj(journal, env, [[L('Wages Expense', 'D', 600), L('Wages Payable', 'C', 600), L('Cash', 'C', 600)]])
  assert.equal(g.credit, 0.5)
  const spam = gj(journal, env, [['Cash', 'Supplies', 'Rent Expense', 'Wages Expense'].map((a) => L(a, 'D', 600)).concat([L('Wages Payable', 'C', 600)])])
  assert.equal(spam.credit, 0)
})

t('a student who splits a line in two still gets credit', () => {
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 400), L('Wages Expense', 'D', 200), L('Wages Payable', 'C', 600)]]).credit, 1)
})

t('amounts within a cent count; a dollar off does not', () => {
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 600.004), L('Wages Payable', 'C', 600)]]).credit, 1)
  assert.equal(gj(journal, env, [[L('Wages Expense', 'D', 601), L('Wages Payable', 'C', 600)]]).credit, 0.5)
  const loose = { ...journal, tolerance: 1 }
  assert.equal(gj(loose, env, [[L('Wages Expense', 'D', 601), L('Wages Payable', 'C', 600)]]).credit, 1, 'tolerance: 1')
})

t('a set of adjusting entries is graded together, weighted by size', () => {
  const adj = {
    entries: [
      wagesEntry(),
      { label: 'supplies', lines: [{ side: 'D', names: ['Supplies Expense'], amount: '250' }, { side: 'C', names: ['Supplies'], amount: '250' }] },
      { label: 'depreciation', lines: [{ side: 'D', names: ['Depreciation Expense'], amount: '100' }, { side: 'C', names: ['Accumulated Depreciation'], amount: '100' }] },
    ],
    tolerance: 0.01,
  }
  const right = [
    [L('Wages Expense', 'D', 600), L('Wages Payable', 'C', 600)],
    [L('Supplies Expense', 'D', 250), L('Supplies', 'C', 250)],
    [L('Depreciation Expense', 'D', 100), L('Accumulated Depreciation', 'C', 100)],
  ]
  assert.equal(gj(adj, env, right).credit, 1)
  const oneWrong = [right[0], right[1], [L('Depreciation Expense', 'D', 100), L('Cash', 'C', 100)]]
  const g = gj(adj, env, oneWrong)
  assert.equal(g.credit, 5 / 6)
  assert.equal(g.detail.entries[2].lines.map((l) => l.ok).join(), 'true,false')
  assert.equal(g.detail.entries[2].missing[0].account, 'accumulated depreciation')
  // only the first entry done
  assert.equal(gj(adj, env, [right[0], [], []]).credit, 2 / 6)
  // right answer in the wrong entry slot does not count
  assert.equal(gj(adj, env, [right[1], right[0], right[2]]).credit, 2 / 6)
})

t('answer shape is checked, and empty answers are refused', () => {
  throwsMsg(() => S.cleanSimAnswer('journal', journal, { entries: [] }), /not understood/)
  throwsMsg(() => S.cleanSimAnswer('journal', journal, { entries: [[]] }), /at least one line/)
  throwsMsg(() => S.cleanSimAnswer('journal', journal, { entries: [[{ account: 'Cash', side: 'D', amount: 'abc' }]] }), /at least one line/)
  const c = S.cleanSimAnswer('journal', journal, { entries: [[{ account: ' Cash ', side: 'D', amount: 5.001 }, { account: '', side: 'C', amount: 5 }, { account: 'X', side: 'Z', amount: 5 }]] })
  assert.deepEqual(c, { entries: [[{ account: 'Cash', side: 'D', amount: 5 }]] })
})

console.log('T-accounts')
const ta = {
  ask: 'postings',
  tolerance: 0.01,
  accounts: [
    { names: ['Cash'], begin: { side: 'D', amount: '5000' } },
    { names: ['Wages Payable'], begin: null },
  ],
  entries: [
    { label: '(a)', lines: [{ side: 'D', names: ['Wages Expense'], amount: 'wages' }, { side: 'C', names: ['Wages Payable'], amount: 'wages' }] },
    { label: '(b)', lines: [{ side: 'D', names: ['Wages Payable'], amount: '400' }, { side: 'C', names: ['Cash'], amount: '400' }] },
  ],
}
const tenv = { wages: 900 }
t('postings and ending balances are worked out from the entries', () => {
  const k = S.keyFor('taccount', ta, tenv).accounts
  assert.deepEqual(k[0], { name: 'Cash', begin: { side: 'D', amount: 5000 }, debits: [], credits: [400], balance: { side: 'D', amount: 4600 } })
  assert.deepEqual(k[1].debits, [400])
  assert.deepEqual(k[1].credits, [900])
  assert.deepEqual(k[1].balance, { side: 'C', amount: 500 })
})

t('the student sees the transactions and beginning balances, not the postings or balances', () => {
  const v = S.renderSim('taccount', ta, tenv)
  assert.equal(v.entries.length, 2)
  assert.deepEqual(v.accounts[0].begin, { side: 'D', amount: 5000 })
  assert.equal(v.accounts[0].debits, null)
  assert.equal(JSON.stringify(v.accounts).includes('4600'), false)
  const easy = S.renderSim('taccount', { ...ta, ask: 'balance' }, tenv)
  assert.deepEqual(easy.accounts[1].credits, [900], 'with ask: balance the postings are given')
})

const tAns = (cash, wp) => ({ accounts: { Cash: cash, 'Wages Payable': wp } })
const gt = (spec, ans) => S.gradeSim('taccount', spec, tenv, S.cleanSimAnswer('taccount', spec, ans))
const perfectT = tAns(
  { debits: [], credits: [400], balance: { side: 'D', amount: 4600 } },
  { debits: [400], credits: [900], balance: { side: 'C', amount: 500 } }
)

t('T-accounts: full credit, then partial credit item by item', () => {
  assert.equal(gt(ta, perfectT).credit, 1)
  // items: Cash = 1 credit posting + balance (2); Wages Payable = debit + credit + balance (3) => 5 total
  const wrongBalance = tAns({ debits: [], credits: [400], balance: { side: 'D', amount: 5000 } }, perfectT.accounts['Wages Payable'])
  assert.equal(gt(ta, wrongBalance).credit, 4 / 5)
  const wrongSide = tAns(perfectT.accounts.Cash, { debits: [400], credits: [900], balance: { side: 'D', amount: 500 } })
  assert.equal(gt(ta, wrongSide).credit, 4 / 5, 'right amount on the wrong side')
  const extra = tAns({ debits: [123], credits: [400], balance: { side: 'D', amount: 4600 } }, perfectT.accounts['Wages Payable'])
  assert.equal(gt(ta, extra).credit, 4 / 5, 'an extra wrong posting costs one item')
  const swapped = tAns({ debits: [400], credits: [], balance: { side: 'D', amount: 4600 } }, perfectT.accounts['Wages Payable'])
  // Cash: the credit posting is missing (and a stray debit stands in for it): 1 of 2 items; Wages Payable earns all 3
  assert.equal(gt(ta, swapped).credit, 4 / 5, 'a posting on the wrong side is one mistake, not two')
})

t('T-accounts: postings can be entered in any order, and a zero balance has no side', () => {
  const multi = { ...ta, entries: [...ta.entries, { label: '(c)', lines: [{ side: 'D', names: ['Cash'], amount: '100' }, { side: 'C', names: ['Wages Payable'], amount: '100' }] }] }
  const k = S.keyFor('taccount', multi, tenv).accounts
  assert.deepEqual(k[1].credits, [900, 100])
  const shuffled = tAns({ debits: [100], credits: [400], balance: { side: 'D', amount: 4700 } }, { debits: [400], credits: [100, 900], balance: { side: 'C', amount: 600 } })
  assert.equal(S.gradeSim('taccount', multi, tenv, S.cleanSimAnswer('taccount', multi, shuffled)).credit, 1)
  const zero = { ask: 'balance', tolerance: 0.01, accounts: [{ names: ['Cash'], begin: { side: 'D', amount: '100' } }], entries: [{ label: '', lines: [{ side: 'C', names: ['Cash'], amount: '100' }, { side: 'D', names: ['Rent Expense'], amount: '100' }] }] }
  assert.equal(S.gradeSim('taccount', zero, {}, S.cleanSimAnswer('taccount', zero, { accounts: { Cash: { balance: { side: 'C', amount: 0 } } } })).credit, 1)
})

t('"ask: balance" asks only for the ending balances', () => {
  const easy = { ...ta, ask: 'balance' }
  const ans = { accounts: { Cash: { balance: { side: 'D', amount: 4600 } }, 'Wages Payable': { balance: { side: 'C', amount: 500 } } } }
  assert.equal(S.gradeSim('taccount', easy, tenv, S.cleanSimAnswer('taccount', easy, ans)).credit, 1)
  const half = { accounts: { Cash: { balance: { side: 'D', amount: 4600 } } } }
  assert.equal(S.gradeSim('taccount', easy, tenv, S.cleanSimAnswer('taccount', easy, half)).credit, 0.5)
})

console.log('Financial statements')
const stmt = {
  title: 'Hartwell Consulting',
  subtitle: 'Income statement',
  columns: ['Amount'],
  tolerance: 0.01,
  rows: [
    { type: 'heading', label: 'Revenues' },
    { type: 'row', label: 'Service revenue', indent: 1, rule: 'none', cells: [{ mode: 'given', expr: 'rev' }] },
    { type: 'row', label: 'Wages expense', indent: 1, rule: 'none', cells: [{ mode: 'blank', expr: 'wages' }] },
    { type: 'row', label: 'Less: rent', indent: 1, rule: 'none', cells: [{ mode: 'blank', expr: 'rent', abs: true }] },
    { type: 'row', label: 'Net income', indent: 0, rule: 'double', cells: [{ mode: 'blank', expr: 'rev - wages - rent' }] },
  ],
}
const senv = { rev: 10000, wages: 4000, rent: 1500 }
const gs = (cells) => S.gradeSim('statement', stmt, senv, S.cleanSimAnswer('statement', stmt, { cells }))

t('given cells are shown, blank cells get ids, and the key stays hidden', () => {
  const v = S.renderSim('statement', stmt, senv)
  assert.deepEqual(v.rows[1].cells[0], { mode: 'given', value: 10000 })
  assert.deepEqual(v.rows[2].cells[0], { mode: 'blank', id: 'r2c0' })
  assert.equal(JSON.stringify(v).includes('4000'), false)
  assert.deepEqual(Object.keys(S.keyFor('statement', stmt, senv).cells), ['r2c0', 'r3c0', 'r4c0'])
})

t('statement cells: all, some, wrong sign', () => {
  assert.equal(gs({ r2c0: 4000, r3c0: 1500, r4c0: 4500 }).credit, 1)
  assert.equal(gs({ r2c0: 4000, r3c0: 1500 }).credit, 2 / 3)
  assert.equal(gs({ r2c0: 4000, r3c0: 1500, r4c0: -4500 }).credit, 2 / 3, 'net income with the wrong sign')
  assert.equal(gs({ r2c0: -4000, r3c0: 1500, r4c0: 4500 }).credit, 2 / 3, 'signed cells must match their sign')
  assert.equal(gs({ r2c0: 4000, r3c0: -1500, r4c0: 4500 }).credit, 1, '"?~" cells accept either sign')
  const g = gs({ r2c0: 4000, r3c0: 999, r4c0: 4500 })
  assert.deepEqual(g.detail.cells, { r2c0: true, r3c0: false, r4c0: true })
})

t('statement answers: unknown cells are ignored, and empty answers refused', () => {
  assert.deepEqual(S.cleanSimAnswer('statement', stmt, { cells: { r2c0: 5, r1c0: 7, r9c9: 1, r3c0: 'x' } }), { cells: { r2c0: 5 } })
  throwsMsg(() => S.cleanSimAnswer('statement', stmt, { cells: { r1c0: 7 } }), /at least one cell/)
})

console.log('Checking a problem while it is written')
t('unbalanced entries are caught, with the numbers', () => {
  const bad = { entries: [{ label: 'x', lines: [{ side: 'D', names: ['Cash'], amount: '100' }, { side: 'C', names: ['Sales Revenue'], amount: '90' }] }] }
  const errs = S.checkSim('journal', bad, [], [])
  assert.equal(errs.length, 1)
  assert.match(errs[0], /doesn't balance.*debits 100, credits 90/)
})

t('unknown names, bad formulas and missing pieces are caught', () => {
  assert.match(S.checkSim('journal', { entries: [wagesEntry('rate * dyas')] }, [{ name: 'rate', def: '5' }, { name: 'days', def: '2' }])[0], /Unknown name “dyas”/)
  assert.match(S.checkSim('journal', { entries: [] }, [])[0], /at least one entry/)
  assert.match(S.checkSim('statement', { ...stmt, rows: [stmt.rows[1]] }, [{ name: 'rev', def: '1' }])[0], /at least one cell/)
  assert.match(S.checkSim('taccount', { ...ta, accounts: [] }, [{ name: 'wages', def: '5' }])[0], /at least one T-account/)
  assert.deepEqual(S.checkSim('taccount', { ...ta, accounts: [ta.accounts[0]] }, [{ name: 'wages', def: '5' }]), [], 'showing only some accounts is fine')
  assert.ok(S.checkSim('taccount', { ...ta, accounts: [...ta.accounts, { names: ['Wage Payble'], begin: null }] }, [{ name: 'wages', def: '5' }]).some((m) => /Wage Payble has a T-account, but no entry posts to it/.test(m)))
  assert.match(S.checkSim('journal', journal, [{ name: 'rate', def: 'random 9..1' }, { name: 'days', def: '2' }])[0], /smaller number to the larger/)
  assert.match(S.checkSim('journal', journal, [{ name: 'rate', def: '5' }, { name: 'days', def: '2' }], [], 'You owe {mystery} dollars')[0], /mystery/)
})

t('a problem that balances for every student passes', () => {
  assert.deepEqual(S.checkSim('journal', journal, [{ name: 'rate', def: 'random 150..250 step 10' }, { name: 'days', def: 'random 2..4' }]), [])
  for (let i = 0; i < 200; i++) {
    const e = S.makeEnv([{ name: 'rate', def: 'random 150..250 step 10' }, { name: 'days', def: 'random 2..4' }], `s${i}|q`)
    const k = S.keyFor('journal', journal, e).entries[0].lines
    assert.equal(k[0].amount, k[1].amount)
  }
})

t('structure signatures ignore numbers and wording but notice real changes', () => {
  assert.equal(S.structureSignature('journal', journal), S.structureSignature('journal', { ...journal, entries: [wagesEntry('5')] }))
  assert.notEqual(S.structureSignature('journal', journal), S.structureSignature('journal', { ...journal, entries: [wagesEntry(), wagesEntry()] }))
  assert.notEqual(S.structureSignature('statement', stmt), S.structureSignature('statement', { ...stmt, rows: stmt.rows.slice(0, 3) }))
  assert.notEqual(S.structureSignature('taccount', ta), S.structureSignature('taccount', { ...ta, ask: 'balance' }))
})

console.log(`\nAll ${n} engine tests passed`)
fs.rmSync(work, { recursive: true, force: true })
