// The engine behind accounting problems: formulas, per-student random numbers,
// what a student sees, the answer key, and grading with partial credit.
//
// Pure functions with no dependencies, so the browser (live preview while
// authoring, and the answer forms) and the server (the real grading) always
// agree exactly.
//
// Three kinds of problem:
//   journal    record one or more journal entries (adjusting entries are a journal
//              problem with several entries)
//   taccount   post transactions to T-accounts and find the ending balances
//   statement  fill in the blank cells of a financial statement
//
// Every grader returns a credit between 0 and 1 by matching the student's lines
// or cells against the key, and counts wrong extras against them. Credit 1 means
// fully correct.

export class SimError extends Error {}

export const SIM_KINDS = ['journal', 'taccount', 'statement']
export const isSimKind = (k) => SIM_KINDS.includes(k)

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export const round2 = (n) => Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * 100) / 100

/** 12500 -> "12,500", 12.5 -> "12.50", -3 -> "-3" */
export function fmtNum(n) {
  const x = round2(Number(n))
  const [int, frac] = Math.abs(x).toFixed(2).split('.')
  const body = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac === '00' ? '' : `.${frac}`)
  return x < 0 ? `-${body}` : body
}

/** For statements: negatives in parentheses. */
export function fmtMoney(n) {
  const x = round2(Number(n))
  return x < 0 ? `(${fmtNum(-x)})` : fmtNum(x)
}

// ---------------------------------------------------------------------------
// Formulas: + - * / ^ ( ), 6% (= 0.06), and round/floor/ceil/abs/min/max.
// Parsed by hand; there is no eval.
// ---------------------------------------------------------------------------

const FUNCS = {
  round: (x, d = 0) => {
    const f = 10 ** d
    return (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9)) / f
  },
  floor: Math.floor,
  ceil: Math.ceil,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
}

function tokenize(src) {
  const toks = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    const rest = src.slice(i)
    let m = /^(\d+(\.\d+)?|\.\d+)/.exec(rest)
    if (m) {
      toks.push({ t: 'num', v: Number(m[0]) })
      i += m[0].length
      continue
    }
    m = /^[A-Za-z_]\w*/.exec(rest)
    if (m) {
      toks.push({ t: 'id', v: m[0] })
      i += m[0].length
      continue
    }
    if ('+-*/^(),%'.includes(c)) {
      toks.push({ t: c })
      i++
      continue
    }
    throw new SimError(c === '$' ? 'Leave the $ sign out of formulas.' : `Unexpected “${c}” in a formula.`)
  }
  return toks
}

const astCache = new Map()

function parseExpr(src) {
  const key = String(src)
  if (astCache.has(key)) return astCache.get(key)
  const toks = tokenize(key)
  if (toks.length === 0) throw new SimError('A formula is empty.')
  if (toks.length > 200) throw new SimError('A formula is too long.')
  let p = 0
  const peek = () => toks[p]
  const take = (t) => {
    if (peek()?.t !== t) throw new SimError(t === ')' ? 'A ( is missing its ).' : `Expected “${t}”.`)
    return toks[p++]
  }

  function expr() {
    let l = term()
    while (peek() && (peek().t === '+' || peek().t === '-')) {
      const op = toks[p++].t
      l = { n: 'bin', op, l, r: term() }
    }
    return l
  }
  function term() {
    let l = unary()
    while (peek() && (peek().t === '*' || peek().t === '/')) {
      const op = toks[p++].t
      l = { n: 'bin', op, l, r: unary() }
    }
    return l
  }
  function unary() {
    if (peek()?.t === '-') {
      p++
      return { n: 'neg', e: unary() }
    }
    if (peek()?.t === '+') {
      p++
      return unary()
    }
    return power()
  }
  function power() {
    let base = atom()
    while (peek()?.t === '%') {
      p++
      base = { n: 'bin', op: '/', l: base, r: { n: 'num', v: 100 } }
    }
    if (peek()?.t === '^') {
      p++
      return { n: 'bin', op: '^', l: base, r: unary() }
    }
    return base
  }
  function atom() {
    const t = peek()
    if (!t) throw new SimError('A formula ends too soon.')
    if (t.t === 'num') {
      p++
      return { n: 'num', v: t.v }
    }
    if (t.t === 'id') {
      p++
      if (peek()?.t === '(') {
        p++
        const args = []
        if (peek()?.t !== ')') {
          args.push(expr())
          while (peek()?.t === ',') {
            p++
            args.push(expr())
          }
        }
        take(')')
        if (!Object.hasOwn(FUNCS, t.v)) throw new SimError(`Unknown function “${t.v}”. Use round, floor, ceil, abs, min, or max.`)
        return { n: 'call', name: t.v, args }
      }
      return { n: 'var', name: t.v }
    }
    if (t.t === '(') {
      p++
      const e = expr()
      take(')')
      return e
    }
    throw new SimError(`Unexpected “${t.t}” in a formula.`)
  }

  const ast = expr()
  if (p < toks.length) throw new SimError(`Unexpected “${toks[p].t === 'num' ? toks[p].v : toks[p].v ?? toks[p].t}” in a formula.`)
  if (astCache.size > 500) astCache.clear()
  astCache.set(key, ast)
  return ast
}

function run(ast, env) {
  switch (ast.n) {
    case 'num':
      return ast.v
    case 'var': {
      if (!Object.hasOwn(env, ast.name)) throw new SimError(`Unknown name “${ast.name}”.`)
      const v = env[ast.name]
      if (typeof v !== 'number') throw new SimError(`“${ast.name}” is text, not a number.`)
      return v
    }
    case 'neg':
      return -run(ast.e, env)
    case 'call':
      return FUNCS[ast.name](...ast.args.map((a) => run(a, env)))
    case 'bin': {
      const a = run(ast.l, env)
      const b = run(ast.r, env)
      if (ast.op === '+') return a + b
      if (ast.op === '-') return a - b
      if (ast.op === '*') return a * b
      if (ast.op === '/') {
        if (b === 0) throw new SimError('A formula divides by zero.')
        return a / b
      }
      return a ** b
    }
    default:
      throw new SimError('Bad formula.')
  }
}

export function evalExpr(src, env = {}) {
  const v = run(parseExpr(src), env)
  if (!Number.isFinite(v)) throw new SimError('A formula did not produce a number.')
  return v
}

/** The names a formula uses (not counting function names). */
export function exprNames(src) {
  const names = new Set()
  const walk = (a) => {
    if (a.n === 'var') names.add(a.name)
    else if (a.n === 'neg') walk(a.e)
    else if (a.n === 'bin') {
      walk(a.l)
      walk(a.r)
    } else if (a.n === 'call') a.args.forEach(walk)
  }
  walk(parseExpr(src))
  return names
}

// ---------------------------------------------------------------------------
// Random numbers, one stable set per student
// ---------------------------------------------------------------------------

function xmur3(str) {
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return (h ^= h >>> 16) >>> 0
  }
}

function mulberry32(a) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rngFor = (seed) => mulberry32(xmur3(String(seed))())

const NUM = '-?\\d+(?:\\.\\d+)?'

/**
 * A variable definition is one of:
 *   random 2000..8000 step 100     a whole-number-ish value in a range
 *   pick 3, 4, 5                   one of a list (numbers or words)
 *   rate * days                    a formula using earlier variables
 */
export function parseVarDef(def) {
  const s = String(def).trim()
  let m = new RegExp(`^random\\s+(${NUM})\\s*\\.\\.\\s*(${NUM})(?:\\s+step\\s+(\\d+(?:\\.\\d+)?))?$`, 'i').exec(s)
  if (m) {
    const min = Number(m[1])
    const max = Number(m[2])
    const step = m[3] ? Number(m[3]) : 1
    if (!(step > 0)) throw new SimError('A step must be more than zero.')
    if (min > max) throw new SimError('A random range must go from the smaller number to the larger.')
    if ((max - min) / step > 100000) throw new SimError('That random range has too many possible values.')
    return { kind: 'random', min, max, step }
  }
  if (/^random\b/i.test(s)) throw new SimError('Write random ranges like “random 2000..8000 step 100”.')
  if (/^pick\b/i.test(s)) {
    const options = s.slice(4).split(',').map((o) => o.trim()).filter(Boolean)
    if (options.length === 0) throw new SimError('“pick” needs a list, like “pick 3, 4, 5”.')
    return { kind: 'pick', options: options.map((o) => (o !== '' && Number.isFinite(Number(o)) ? Number(o) : o)) }
  }
  parseExpr(s) // throws if it isn't a valid formula
  return { kind: 'expr', src: s }
}

/** Evaluates variable definitions in order. Same seed, same numbers, always. */
export function makeEnv(defs, seed, base = {}) {
  const env = { ...base }
  for (const { name, def } of defs || []) {
    const d = parseVarDef(def)
    if (d.kind === 'random') {
      const steps = Math.floor((d.max - d.min) / d.step + 1e-9) + 1
      const v = d.min + d.step * Math.floor(rngFor(`${seed}|${name}`)() * steps)
      env[name] = Math.round(v * 1e6) / 1e6
    } else if (d.kind === 'pick') {
      env[name] = d.options[Math.floor(rngFor(`${seed}|${name}`)() * d.options.length)]
    } else {
      env[name] = evalExpr(d.src, env)
    }
  }
  return env
}

/** Replaces {formula} with its value; anything that can't be evaluated is left as written. */
export function renderText(text, env) {
  return String(text ?? '').replace(/\{([^{}]+)\}/g, (whole, inner) => {
    try {
      const name = inner.trim()
      if (Object.hasOwn(env, name) && typeof env[name] === 'string') return env[name]
      return fmtNum(evalExpr(inner, env))
    } catch {
      return whole
    }
  })
}

/** Problems with the {placeholders} in a piece of text (for the editor). */
export function textProblems(text, env) {
  const out = []
  for (const m of String(text ?? '').matchAll(/\{([^{}]+)\}/g)) {
    try {
      const name = m[1].trim()
      if (!(Object.hasOwn(env, name) && typeof env[name] === 'string')) evalExpr(m[1], env)
    } catch (e) {
      out.push(`{${m[1]}}: ${e.message}`)
    }
  }
  return out
}

/** The numbers one student sees for one question. */
export function buildEnv(q, scenario, studentId) {
  let env = {}
  if (scenario) env = makeEnv(scenario.defs, `${scenario.same ? 'all' : studentId}|${scenario.id}`, env)
  if (q.defs?.length) env = makeEnv(q.defs, `${q.same ? 'all' : studentId}|${q.id}`, env)
  return env
}

// ---------------------------------------------------------------------------
// Accounts and amounts
// ---------------------------------------------------------------------------

export const normAcct = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
const tolOf = (spec) => (typeof spec.tolerance === 'number' && spec.tolerance >= 0 ? spec.tolerance : 0.01)
const within = (a, b, tol) => Math.abs(a - b) <= tol + 1e-9

// An entry: { label, lines: [{ side: 'D'|'C', names: ['Wages Expense'], amount: 'rate*days' }] }
function resolveEntries(entries, env) {
  return entries.map((e) => ({
    label: renderText(e.label, env),
    lines: e.lines.map((l) => ({ side: l.side, names: l.names, amount: round2(evalExpr(l.amount, env)) })),
  }))
}

// ---------------------------------------------------------------------------
// Rendering: what a student sees, and the key
// ---------------------------------------------------------------------------

/** What the student sees. Never contains the answer. */
export function renderSim(kind, spec, env) {
  if (kind === 'journal') {
    return {
      entries: spec.entries.map((e) => ({ label: renderText(e.label, env) })),
      accounts: spec.accounts || null,
    }
  }
  if (kind === 'taccount') {
    const key = keyForTAccounts(spec, env)
    const given = resolveEntries(spec.entries, env)
    return {
      ask: spec.ask,
      accounts: key.map((a) => ({
        name: a.name,
        begin: a.begin,
        // when only the balance is asked for, the postings are shown as given
        debits: spec.ask === 'balance' ? a.debits : null,
        credits: spec.ask === 'balance' ? a.credits : null,
      })),
      entries: given.map((e) => ({
        label: e.label,
        lines: e.lines.map((l) => ({ side: l.side, account: l.names[0], amount: l.amount })),
      })),
    }
  }
  // statement
  return {
    title: renderText(spec.title, env),
    subtitle: renderText(spec.subtitle, env),
    columns: spec.columns,
    rows: spec.rows.map((r, ri) => {
      if (r.type === 'heading') return { type: 'heading', label: renderText(r.label, env) }
      return {
        type: 'row',
        label: renderText(r.label, env),
        indent: r.indent,
        rule: r.rule,
        cells: r.cells.map((c, ci) => {
          if (c.mode === 'given') return { mode: 'given', value: round2(evalExpr(c.expr, env)) }
          if (c.mode === 'blank') return { mode: 'blank', id: `r${ri}c${ci}` }
          return { mode: 'empty' }
        }),
      }
    }),
  }
}

function keyForTAccounts(spec, env) {
  const entries = resolveEntries(spec.entries, env)
  return spec.accounts.map((acct) => {
    const names = acct.names.map(normAcct)
    const debits = []
    const credits = []
    for (const e of entries) {
      for (const l of e.lines) {
        if (!l.names.some((n) => names.includes(normAcct(n)))) continue
        ;(l.side === 'D' ? debits : credits).push(l.amount)
      }
    }
    const begin = acct.begin ? { side: acct.begin.side, amount: round2(evalExpr(acct.begin.amount, env)) } : null
    const net =
      (begin ? (begin.side === 'D' ? begin.amount : -begin.amount) : 0) +
      debits.reduce((s, x) => s + x, 0) -
      credits.reduce((s, x) => s + x, 0)
    return {
      name: acct.names[0],
      begin,
      debits,
      credits,
      balance: { side: net >= 0 ? 'D' : 'C', amount: round2(Math.abs(net)) },
    }
  })
}

/** The answer key for one student's numbers. */
export function keyFor(kind, spec, env) {
  if (kind === 'journal') return { entries: resolveEntries(spec.entries, env) }
  if (kind === 'taccount') return { accounts: keyForTAccounts(spec, env) }
  const cells = {}
  spec.rows.forEach((r, ri) => {
    if (r.type !== 'row') return
    r.cells.forEach((c, ci) => {
      if (c.mode === 'blank') cells[`r${ri}c${ci}`] = { value: round2(evalExpr(c.expr, env)), abs: !!c.abs }
    })
  })
  return { cells }
}

// ---------------------------------------------------------------------------
// Cleaning what a student sends
// ---------------------------------------------------------------------------

const amount = (v) => {
  const n = typeof v === 'number' ? v : NaN
  return Number.isFinite(n) && n >= 0 && n <= 1e12 ? round2(n) : null
}

/** Checks the shape of an answer and drops empty lines. Throws SimError with a message a student can read. */
export function cleanSimAnswer(kind, spec, answer) {
  const a = answer && typeof answer === 'object' ? answer : {}

  if (kind === 'journal') {
    if (!Array.isArray(a.entries) || a.entries.length !== spec.entries.length) throw new SimError('That answer was not understood. Reload and try again.')
    let any = false
    const entries = a.entries.map((lines) => {
      if (!Array.isArray(lines) || lines.length > 16) throw new SimError('Too many lines in one entry.')
      const out = []
      for (const l of lines) {
        const account = String(l?.account ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
        const amt = amount(l?.amount)
        if (!account || !amt || (l.side !== 'D' && l.side !== 'C')) continue
        out.push({ account, side: l.side, amount: amt })
      }
      if (out.length) any = true
      return out
    })
    if (!any) throw new SimError('Fill in at least one line first.')
    return { entries }
  }

  if (kind === 'taccount') {
    const accounts = {}
    let any = false
    const src = a.accounts && typeof a.accounts === 'object' ? a.accounts : {}
    for (const acct of spec.accounts) {
      const name = acct.names[0]
      const x = src[name] || {}
      const list = (arr) => {
        if (arr == null) return []
        if (!Array.isArray(arr) || arr.length > 16) throw new SimError('Too many postings in one T-account.')
        return arr.map(amount).filter((n) => n)
      }
      const debits = spec.ask === 'balance' ? [] : list(x.debits)
      const credits = spec.ask === 'balance' ? [] : list(x.credits)
      const balAmt = x.balance ? amount(x.balance.amount) : null
      const balance = balAmt !== null && (x.balance.side === 'D' || x.balance.side === 'C') ? { side: x.balance.side, amount: balAmt } : null
      if (debits.length || credits.length || balance) any = true
      accounts[name] = { debits, credits, balance }
    }
    if (!any) throw new SimError('Fill in at least part of the T-accounts first.')
    return { accounts }
  }

  const cells = {}
  const valid = new Set()
  spec.rows.forEach((r, ri) => r.type === 'row' && r.cells.forEach((c, ci) => c.mode === 'blank' && valid.add(`r${ri}c${ci}`)))
  const src = a.cells && typeof a.cells === 'object' ? a.cells : {}
  for (const id of valid) {
    const v = src[id]
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12) cells[id] = round2(v)
  }
  if (Object.keys(cells).length === 0) throw new SimError('Fill in at least one cell first.')
  return { cells }
}

// ---------------------------------------------------------------------------
// Grading with partial credit
// ---------------------------------------------------------------------------

function mergeBy(items, keyOf) {
  const map = new Map()
  for (const it of items) {
    const k = keyOf(it)
    if (map.has(k)) map.get(k).amount = round2(map.get(k).amount + it.amount)
    else map.set(k, { ...it })
  }
  return [...map.values()]
}

// Match student lines to key lines (any order, any alternative account name).
function gradeEntry(keyLines, studentLines, tol) {
  const keys = mergeBy(keyLines.map((l) => ({ ...l, names: l.names.map(normAcct) })), (l) => `${l.side}|${[...l.names].sort().join('/')}`)
  const studs = mergeBy(studentLines.map((l) => ({ ...l, name: normAcct(l.account) })), (l) => `${l.side}|${l.name}`)
  const used = new Array(studs.length).fill(false)
  const keyOk = keys.map((k) => {
    const idx = studs.findIndex((s, i) => !used[i] && s.side === k.side && k.names.includes(s.name) && within(s.amount, k.amount, tol))
    if (idx >= 0) used[idx] = true
    return idx >= 0
  })
  const matched = keyOk.filter(Boolean).length
  const unmatched = used.filter((u) => !u).length
  // A wrong line that stands in for a missing one just isn't credited. Only lines
  // beyond what the key needs cost anything, so listing extra accounts doesn't pay.
  const surplus = Math.max(0, unmatched - (keys.length - matched))
  return {
    items: keys.length,
    matched,
    extra: surplus,
    credit: keys.length ? Math.max(0, Math.min(1, (matched - surplus) / keys.length)) : 0,
    lines: studs.map((s, i) => ({ account: s.account, side: s.side, amount: s.amount, ok: used[i] })),
    missing: keys.filter((_, i) => !keyOk[i]).map((k) => ({ side: k.side, account: k.names[0], amount: k.amount })),
  }
}

function matchAmounts(keyList, studentList, tol) {
  const used = new Array(studentList.length).fill(false)
  const ok = keyList.map((k) => {
    const idx = studentList.findIndex((s, i) => !used[i] && within(s, k, tol))
    if (idx >= 0) used[idx] = true
    return idx >= 0
  })
  return { ok, matched: ok.filter(Boolean).length, extra: used.filter((u) => !u).length, used }
}

/** Returns { credit: 0..1, detail } where detail says which parts were right. */
export function gradeSim(kind, spec, env, answer) {
  const tol = tolOf(spec)

  if (kind === 'journal') {
    const key = keyFor('journal', spec, env)
    let total = 0
    let weighted = 0
    const entries = key.entries.map((ke, i) => {
      const g = gradeEntry(ke.lines, answer.entries[i] || [], tol)
      total += g.items
      weighted += g.items * g.credit
      return { lines: g.lines, missing: g.missing, credit: g.credit }
    })
    return { credit: total ? weighted / total : 0, detail: { entries } }
  }

  if (kind === 'taccount') {
    const key = keyFor('taccount', spec, env).accounts
    let total = 0
    let earned = 0
    const accounts = {}
    for (const k of key) {
      const a = answer.accounts[k.name] || { debits: [], credits: [], balance: null }
      let items = 1
      let matched = 0
      let surplus = 0
      const detail = { debits: [], credits: [], balance: false, extraDebits: 0, extraCredits: 0 }

      if (spec.ask !== 'balance') {
        const d = matchAmounts(k.debits, a.debits, tol)
        const c = matchAmounts(k.credits, a.credits, tol)
        const keyPostings = k.debits.length + k.credits.length
        items += keyPostings
        matched += d.matched + c.matched
        // same rule as journal entries: only postings beyond what's needed cost credit
        surplus = Math.max(0, d.extra + c.extra - (keyPostings - d.matched - c.matched))
        detail.debits = d.ok
        detail.credits = c.ok
        detail.extraDebits = d.extra
        detail.extraCredits = c.extra
      }
      const b = a.balance
      const balOk = !!b && within(b.amount, k.balance.amount, tol) && (k.balance.amount === 0 || b.side === k.balance.side)
      if (balOk) matched += 1
      detail.balance = balOk

      total += items
      earned += Math.max(0, matched - surplus)
      accounts[k.name] = detail
    }
    return { credit: total ? Math.max(0, Math.min(1, earned / total)) : 0, detail: { accounts } }
  }

  const key = keyFor('statement', spec, env).cells
  const ids = Object.keys(key)
  const cells = {}
  let matched = 0
  for (const id of ids) {
    const s = answer.cells[id]
    const k = key[id]
    const ok = typeof s === 'number' && (k.abs ? within(Math.abs(s), Math.abs(k.value), tol) : within(s, k.value, tol))
    cells[id] = ok
    if (ok) matched++
  }
  return { credit: ids.length ? matched / ids.length : 0, detail: { cells } }
}

// ---------------------------------------------------------------------------
// Checking a problem while it's being written
// ---------------------------------------------------------------------------

/** What would have to stay the same for existing answers to still make sense. */
export function structureSignature(kind, spec) {
  if (kind === 'journal') return `j${spec.entries.length}`
  if (kind === 'taccount') return `t:${spec.ask}:${spec.accounts.map((a) => normAcct(a.names[0])).join(',')}`
  const blanks = []
  spec.rows.forEach((r, ri) => r.type === 'row' && r.cells.forEach((c, ci) => c.mode === 'blank' && blanks.push(`r${ri}c${ci}`)))
  return `s:${blanks.join(',')}`
}

/**
 * Problems with a problem's formulas and balance, found by trying it with a
 * sample student's numbers. Returns a list of plain-English messages.
 */
export function checkSim(kind, spec, defs, scenarioDefs = [], prompt = '') {
  const errors = []
  let env
  try {
    env = makeEnv(scenarioDefs, 'check|s')
    env = makeEnv(defs, 'check|q', env)
  } catch (e) {
    return [e.message]
  }
  for (const msg of textProblems(prompt, env)) errors.push(`In the question text, ${msg}`)

  try {
    if (kind === 'journal' || kind === 'taccount') {
      if (spec.entries.length === 0) errors.push(kind === 'journal' ? 'Add at least one entry (entry: and Dr/Cr lines).' : 'Add the transactions to post (entry: and Dr/Cr lines).')
      const entries = resolveEntries(spec.entries, env)
      entries.forEach((e, i) => {
        const dr = round2(e.lines.filter((l) => l.side === 'D').reduce((s, l) => s + l.amount, 0))
        const cr = round2(e.lines.filter((l) => l.side === 'C').reduce((s, l) => s + l.amount, 0))
        const name = e.label ? `“${e.label}”` : `entry ${i + 1}`
        if (e.lines.length < 2) errors.push(`The ${name} needs at least a debit line and a credit line.`)
        else if (Math.abs(dr - cr) > 0.005) errors.push(`The ${name} doesn't balance with these numbers: debits ${fmtNum(dr)}, credits ${fmtNum(cr)}.`)
        if (e.lines.some((l) => l.amount < 0)) errors.push(`The ${name} has a negative amount. Use the other side (Dr or Cr) instead.`)
      })
    }
    if (kind === 'taccount') {
      if (spec.accounts.length === 0) errors.push('Add at least one T-account (account: Name).')
      // A T-account that no entry touches (and that has no beginning balance) is usually a misspelled name.
      const touched = new Set(spec.entries.flatMap((e) => e.lines.flatMap((l) => l.names.map(normAcct))))
      for (const a of spec.accounts) {
        if (!a.begin && !a.names.some((n) => touched.has(normAcct(n)))) {
          errors.push(`${a.names[0]} has a T-account, but no entry posts to it. Check how its name is spelled in the entries.`)
        }
      }
      keyForTAccounts(spec, env)
    }
    if (kind === 'statement') {
      const blanks = []
      spec.rows.forEach((r) => r.type === 'row' && r.cells.forEach((c) => c.mode === 'blank' && blanks.push(c)))
      if (blanks.length === 0) errors.push('Mark at least one cell for students to fill in, by starting it with ?.')
      renderSim('statement', spec, env)
      keyFor('statement', spec, env)
    }
  } catch (e) {
    errors.push(e.message)
  }
  return [...new Set(errors)]
}

/** Every account name a problem uses, so the account picker always includes them. */
export function specAccountNames(kind, spec) {
  const out = []
  if (!spec) return out
  if (kind === 'journal') {
    for (const e of spec.entries || []) for (const l of e.lines) out.push(...l.names)
    out.push(...(spec.accounts || []))
  } else if (kind === 'taccount') {
    for (const a of spec.accounts || []) out.push(...a.names)
    for (const e of spec.entries || []) for (const l of e.lines) out.push(...l.names)
  }
  return out
}
