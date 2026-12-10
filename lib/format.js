export const KIND_LABELS = {
  mc: 'Multiple choice',
  numeric: 'Number',
  text: 'Short text',
}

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

export function formatAnswer(q, answer) {
  if (!answer) return ''
  if (q.kind === 'mc') return q.choices?.[answer.index] ?? ''
  if (q.kind === 'numeric') return formatNumber(answer.value)
  return answer.text ?? ''
}

export function formatKey(q, key) {
  if (!key) return ''
  if (q.kind === 'mc') return q.choices?.[key.index] ?? ''
  if (q.kind === 'numeric') {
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

export function percent(n, d) {
  return d ? Math.round((n / d) * 100) : 0
}

export function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function dateLabel(iso) {
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}
