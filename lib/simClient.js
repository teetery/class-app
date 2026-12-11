// What a student types into an accounting problem, and how it becomes an answer.
// Each kind of problem keeps a "draft" (text boxes and dropdowns, exactly as typed);
// this file converts between a draft and the numbers the server grades.

import { parseNumeric } from '@/lib/format'

const blank = (v) => v == null || String(v).trim() === ''

export function emptyDraft(kind, sim) {
  if (kind === 'journal') {
    return { entries: sim.entries.map(() => [newLine(), newLine()]) }
  }
  if (kind === 'taccount') {
    return {
      accounts: Object.fromEntries(sim.accounts.map((a) => [a.name, { debits: [''], credits: [''], balSide: '', balAmount: '' }])),
    }
  }
  return { cells: {} }
}

export const newLine = () => ({ account: '', debit: '', credit: '' })

const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2))

/** Rebuilds the boxes from a saved answer, so a student sees what they submitted. */
export function draftFromAnswer(kind, sim, answer) {
  const d = emptyDraft(kind, sim)
  if (!answer) return d
  if (kind === 'journal') {
    return {
      entries: d.entries.map((blankLines, i) => {
        const saved = (answer.entries?.[i] || []).map((l) => ({
          account: l.account,
          debit: l.side === 'D' ? money(l.amount) : '',
          credit: l.side === 'C' ? money(l.amount) : '',
        }))
        while (saved.length < 2) saved.push(newLine())
        return saved
      }),
    }
  }
  if (kind === 'taccount') {
    for (const a of sim.accounts) {
      const s = answer.accounts?.[a.name]
      if (!s) continue
      d.accounts[a.name] = {
        debits: s.debits.length ? s.debits.map(money) : [''],
        credits: s.credits.length ? s.credits.map(money) : [''],
        balSide: s.balance ? s.balance.side : '',
        balAmount: s.balance ? money(s.balance.amount) : '',
      }
    }
    return d
  }
  for (const [id, v] of Object.entries(answer.cells || {})) d.cells[id] = money(v)
  return d
}

export function hasInput(kind, draft) {
  if (kind === 'journal') return draft.entries.some((lines) => lines.some((l) => !blank(l.account) || !blank(l.debit) || !blank(l.credit)))
  if (kind === 'taccount') {
    return Object.values(draft.accounts).some((a) => a.debits.some((x) => !blank(x)) || a.credits.some((x) => !blank(x)) || !blank(a.balAmount))
  }
  return Object.values(draft.cells).some((v) => !blank(v))
}

/** Returns { answer } or { error } with a message a student can act on. */
export function answerFromDraft(kind, sim, draft) {
  if (kind === 'journal') {
    const entries = []
    for (let ei = 0; ei < draft.entries.length; ei++) {
      const lines = []
      const label = sim.entries.length > 1 ? `entry ${ei + 1}` : 'the entry'
      for (let li = 0; li < draft.entries[ei].length; li++) {
        const l = draft.entries[ei][li]
        const hasAcct = !blank(l.account)
        const hasDr = !blank(l.debit)
        const hasCr = !blank(l.credit)
        if (!hasAcct && !hasDr && !hasCr) continue
        if (hasDr && hasCr) return { error: `Line ${li + 1} of ${label} has both a debit and a credit. Use just one.` }
        if (!hasAcct) return { error: `Line ${li + 1} of ${label} has an amount but no account.` }
        if (!hasDr && !hasCr) return { error: `Line ${li + 1} of ${label} has an account but no amount.` }
        const n = parseNumeric(hasDr ? l.debit : l.credit)
        if (n === null || n < 0) return { error: `Line ${li + 1} of ${label}: enter the amount as a positive number.` }
        lines.push({ account: l.account, side: hasDr ? 'D' : 'C', amount: n })
      }
      entries.push(lines)
    }
    return { answer: { entries } }
  }

  if (kind === 'taccount') {
    const accounts = {}
    for (const a of sim.accounts) {
      const d = draft.accounts[a.name]
      const nums = (list, side) => {
        const out = []
        for (const v of list) {
          if (blank(v)) continue
          const n = parseNumeric(v)
          if (n === null || n < 0) return null
          out.push(n)
        }
        return out
      }
      const debits = nums(d.debits)
      const credits = nums(d.credits)
      if (debits === null || credits === null) return { error: `${a.name}: enter each posting as a positive number.` }
      let balance = null
      if (!blank(d.balAmount) || d.balSide) {
        const n = parseNumeric(d.balAmount)
        if (n === null || n < 0) return { error: `${a.name}: enter the ending balance as a positive number.` }
        if (!d.balSide) return { error: `${a.name}: choose Debit or Credit for the ending balance.` }
        balance = { side: d.balSide, amount: n }
      }
      accounts[a.name] = { debits, credits, balance }
    }
    return { answer: { accounts } }
  }

  const cells = {}
  for (const [id, v] of Object.entries(draft.cells)) {
    if (blank(v)) continue
    const n = parseNumeric(v)
    if (n === null) return { error: 'Enter each amount as a number, like 12,500 or (3,200).' }
    cells[id] = n
  }
  return { answer: { cells } }
}
