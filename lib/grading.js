// Turns the gradebook the server builds into something you can paste into a
// spreadsheet or Canvas, or download as a CSV. (The scoring itself happens on
// the server, in lib/server/service.js.)

export function toMatrix(book, { perQuestion = true } = {}) {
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
