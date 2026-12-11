export const KIND_LABELS = {
  mc: 'Multiple choice',
  numeric: 'Number',
  text: 'Short text',
  journal: 'Journal entry',
  taccount: 'T-accounts',
  statement: 'Financial statement',
  match: 'Matching',
  sort: 'Sorting',
}

export const isSim = (q) => q.kind === 'journal' || q.kind === 'taccount' || q.kind === 'statement'

export function formatNumber(n) {
  const x = Number(n)
  if (!Number.isFinite(x)) return String(n)
  return x.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

// Accepts what accountants actually type: 12,500  $12,500.00  (3,200)  -3200
export function parseNumeric(raw) {
  let s = String(raw ?? '').trim()
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  s = s.replace(/[$,\s]/g, '')
  if (s === '') return null
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return negative ? -Math.abs(n) : n
}

// Which choices an answer or a key points at: one (index) or several (indexes, for "select all that apply").
export const chosenIndexes = (x) => (!x ? [] : Array.isArray(x.indexes) ? x.indexes : Number.isInteger(x.index) ? [x.index] : [])
export const keyIncludes = (key, i) => chosenIndexes(key).includes(i)

// the words for an item or option, found by its original number
const textOf = (list, i) => (list || []).find((x) => x.i === i)?.text ?? ''

export function formatAnswer(q, answer) {
  if (!answer) return ''
  if (isSim(q)) return 'Submitted'
  if (q.kind === 'match') return (q.items || []).map((it) => `${it.text} → ${answer.map?.[it.i] == null ? '—' : textOf(q.options, answer.map[it.i])}`).join('; ')
  if (q.kind === 'sort') return (answer.order || []).map((i) => textOf(q.items, i)).join(' → ')
  if (q.kind === 'mc') return chosenIndexes(answer).map((i) => q.choices?.[i]).filter(Boolean).join(', ')
  if (q.kind === 'numeric') return formatNumber(answer.value)
  return answer.text ?? ''
}

export function formatKey(q, key) {
  if (!key) return ''
  if (isSim(q)) return 'Graded line by line'
  if (q.kind === 'match') return (key.pairs || (q.items || []).map((it, i) => ({ item: it.text, option: textOf(q.options, key.map?.[i]) }))).map((p) => `${p.item} → ${p.option}`).join('; ')
  if (q.kind === 'sort') return (key.texts || (q.items || []).map((it) => it.text)).join(' → ')
  if (q.kind === 'mc') return chosenIndexes(key).map((i) => q.choices?.[i]).filter(Boolean).join(', ')
  if (q.kind === 'numeric') {
    if (typeof key.value === 'string') return `${key.value} (a formula, so it differs by student)`
    const tol = Number(key.tolerance || 0)
    return tol > 0
      ? `${formatNumber(key.value)} (within ${formatNumber(tol)})`
      : formatNumber(key.value)
  }
  return (key.accepted || []).join(' or ')
}

// Does a number or text answer shown in the tally match the key?
export function matchesKey(q, key, answer) {
  if (!key) return false
  if (q.kind === 'numeric') {
    const tol = Number(key.tolerance || 0)
    return Math.abs(Number(answer) - Number(key.value)) <= tol + 1e-7
  }
  if (q.kind === 'text') {
    return (key.accepted || []).some(
      (a) => String(a).trim().toLowerCase() === String(answer).trim().toLowerCase()
    )
  }
  return false
}

// 1 -> "1st", 2 -> "2nd", 11 -> "11th", 23 -> "23rd"
export function ordinal(n) {
  const v = Math.abs(Number(n)) % 100
  const suffix = v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][v % 10] || 'th'
  return `${n}${suffix}`
}

export function percent(n, d) {
  return d ? Math.round((n / d) * 100) : 0
}

export function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function dateLabel(iso) {
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

// "1 point for answering + 2 for a correct answer"
// "1 + 2 pts": for a small screen, where the full sentence costs a line
export function shortPoints(q) {
  const a = q.points_participation ?? 0
  const b = q.points_correct ?? 0
  const n = (x) => formatNumber(x)
  if (a && b) return `${n(a)} + ${n(b)} pts`
  const only = a || b
  return `${n(only)} ${only === 1 ? 'pt' : 'pts'}`
}

export function pointsLabel(q) {
  const pp = Number(q.points_participation || 0)
  const pc = Number(q.points_correct || 0)
  const pts = (n) => `${formatNumber(n)} ${n === 1 ? 'point' : 'points'}`
  if (pp > 0 && pc > 0) return `${pts(pp)} for answering + ${formatNumber(pc)} for a correct answer`
  if (pp > 0) return `${pts(pp)} for answering`
  if (pc > 0) return `${pts(pc)} for a correct answer`
  return 'No points'
}

// Same as formatNumber; the name the preview uses.
export const fmtNumber = (n) => formatNumber(n)
