// Turns the gradebook the server builds into something you can paste into a
// spreadsheet or Canvas, or download as a CSV. (The scoring itself happens on
// the server, in lib/server/service.js.)

const FEELING = { got: 'Got it', lost: 'Lost' }
const VIBE_LABEL = { amazing: 'Amazing', good: 'Good', ok: 'Ok', not_great: 'Not great', bad: 'Bad' }

export function toMatrix(book, { perQuestion = true } = {}) {
  const feelings = Boolean(book.has_confidence)
  const header = [
    'Student',
    'Username',
    'Email',
    'Section',
    'Attended',
    ...(perQuestion ? book.columns.map((c) => c.label) : []),
    'Points',
    'Possible',
    'Percent',
    // how sure students said they were: counts for each, and (with the per-question scores) one column per question
    ...(feelings ? ['Got it', 'Lost'] : []),
    ...(feelings && perQuestion ? book.columns.map((c) => `${c.label} confidence`) : []),
    ...(book.has_vibe ? ['Vibe', 'Vibe note'] : []),
  ]
  const body = book.rows.map((r) => [
    r.name,
    r.username,
    r.email,
    r.section,
    r.attended ? 1 : 0,
    // blank (not zero) when that student's class never asked the question
    ...(perQuestion ? book.columns.map((c) => r.scores[c.id] ?? '') : []),
    r.earned,
    r.possible,
    r.percent,
    ...(feelings ? [r.got ?? 0, r.lost ?? 0] : []),
    ...(feelings && perQuestion ? book.columns.map((c) => FEELING[r.confidence?.[c.id]] ?? '') : []),
    ...(book.has_vibe ? [VIBE_LABEL[r.vibe] ?? '', r.vibe_note ?? ''] : []),
  ])
  return [header, ...body]
}

export function toTSV(matrix) {
  return matrix
    .map((row) => row.map((c) => String(c ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n')
}

export function toCSV(matrix) {
  const cell = (c) => {
    const s = String(c ?? '')
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return matrix.map((row) => row.map(cell).join(',')).join('\n')
}
