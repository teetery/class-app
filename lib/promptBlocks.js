// A question stem is mostly sentences, but it can also hold a table, written the way it is in a chat message:
//
//   | Account  | Debit | Credit |
//   |----------|------:|-------:|
//   | Cash     |   500 |        |
//   | Revenue  |       |    500 |
//
// The second line (dashes, with : to say left, right or centre) is optional. Without it, every row is data. Columns of
// numbers line up to the right by themselves. A sentence with a | in it that doesn't both start and end with one is just text.

const ROW = /^\s*\|.*\|\s*$/
const DIVIDER = /^:?-{1,}:?$/
const NUMBERISH = /^[-+($€£]*\s*[\d,]+(\.\d+)?\s*[%)]?$/

function splitRow(line) {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return inner.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim())
}

function tableBlock(lines) {
  const rows = lines.map(splitRow)
  const hasHeader = rows.length > 1 && rows[1].every((c) => DIVIDER.test(c))
  const header = hasHeader ? rows[0] : null
  const body = hasHeader ? rows.slice(2) : rows
  const width = Math.max(...rows.map((r) => r.length))
  const pad = (r) => Array.from({ length: width }, (_, i) => r[i] ?? '')
  const align = Array.from({ length: width }, (_, i) => {
    const d = hasHeader ? rows[1][i] || '' : ''
    if (/^:-+:$/.test(d)) return 'center'
    if (/-:$/.test(d)) return 'right'
    if (/^:-/.test(d)) return 'left'
    const cells = body.map((r) => r[i] ?? '').filter(Boolean)
    return cells.length && cells.every((c) => NUMBERISH.test(c)) ? 'right' : 'left'
  })
  return { type: 'table', header: header ? pad(header) : null, rows: body.map(pad), align }
}

/** The stem as paragraphs and tables, in order. */
export function promptBlocks(text) {
  const blocks = []
  let para = []
  let rows = []
  const endPara = () => {
    if (para.length) blocks.push({ type: 'p', text: para.join('\n') })
    para = []
  }
  const endTable = () => {
    if (rows.length) blocks.push(tableBlock(rows))
    rows = []
  }
  for (const line of String(text ?? '').split('\n')) {
    if (ROW.test(line)) {
      endPara()
      rows.push(line)
    } else {
      endTable()
      if (line.trim() === '') endPara()
      else para.push(line)
    }
  }
  endPara()
  endTable()
  return blocks
}

/** A short one-line version for a list: the sentences, with a note where a table was. */
export function promptSummary(text) {
  const blocks = promptBlocks(text)
  const words = blocks.filter((b) => b.type === 'p').map((b) => b.text.replace(/\s+/g, ' ')).join(' ')
  return blocks.some((b) => b.type === 'table') ? `${words} [table]`.trim() : words
}

export const TABLE_SKELETON = ['| Account | Debit | Credit |', '|---|---:|---:|', '| Cash | 500 | |', '| Service Revenue | | 500 |']

/**
 * Puts lines into the question the cursor is in, just under its first line (the one that starts with its number), so a table or
 * a picture always lands in the question's stem and never between its choices. Returns null if the cursor isn't in a question.
 */
export function insertIntoQuestion(text, cursor, newLines) {
  const lines = text.split('\n')
  let at = text.slice(0, cursor).split('\n').length - 1
  while (at >= 0 && !/^\s*(?:q(?:uestion)?\s*)?\d+\s*[.):]\s+\S/i.test(lines[at])) at--
  if (at < 0) return null
  lines.splice(at + 1, 0, ...newLines)
  return { text: lines.join('\n'), cursor: lines.slice(0, at + 1 + newLines.length).join('\n').length }
}
