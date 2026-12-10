// Turns raw rows into a gradebook you can paste into Canvas or a spreadsheet.

const round2 = (n) => Math.round(n * 100) / 100

export function buildGradebook({ questions, responses, attendance, profiles }) {
  const ordered = [...questions].sort((a, b) => a.position - b.position)
  const columns = ordered
    .map((q, i) => ({ q, label: `Q${i + 1}` }))
    .filter(({ q }) => q.status !== 'draft')

  const possible = columns.reduce((sum, { q }) => sum + Number(q.points), 0)
  const profileById = new Map(profiles.map((p) => [p.id, p]))
  const rows = new Map()

  const ensure = (id) => {
    if (!rows.has(id)) {
      const p = profileById.get(id) || {}
      const email = p.email || ''
      rows.set(id, {
        id,
        name: p.full_name || '',
        email,
        username: email.split('@')[0],
        role: p.role || 'student',
        attended: false,
        scores: {},
        earned: 0,
      })
    }
    return rows.get(id)
  }

  for (const a of attendance) ensure(a.student_id).attended = true
  for (const r of responses) {
    const row = ensure(r.student_id)
    row.scores[r.question_id] = Number(r.score)
    row.earned += Number(r.score)
  }

  const list = [...rows.values()]
    .filter((r) => r.role !== 'instructor')
    .map((r) => ({
      ...r,
      earned: round2(r.earned),
      percent: possible ? round2((r.earned / possible) * 100) : 0,
    }))
    .sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username))

  return { columns, possible: round2(possible), rows: list }
}

export function toMatrix(book, { perQuestion = true } = {}) {
  const header = [
    'Student',
    'Username',
    'Email',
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
    r.attended ? 1 : 0,
    ...(perQuestion ? book.columns.map((c) => round2(r.scores[c.q.id] ?? 0)) : []),
    r.earned,
    book.possible,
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
