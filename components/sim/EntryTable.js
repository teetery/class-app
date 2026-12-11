'use client'

import { fmtNum } from '@/lib/sim'

// Journal entries as a table: debits flush left, credits indented, like a real journal.
// Lines may carry ok: true/false to show a check or a cross.
export default function EntryTable({ entries, className = '' }) {
  return (
    <div className={`entries ${className}`}>
      {entries.map((e, i) => (
        <table className="entry-table" key={i}>
          {(e.label || entries.length > 1) && <caption>{e.label || `Entry ${i + 1}`}</caption>}
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col" className="num">Debit</th>
              <th scope="col" className="num">Credit</th>
            </tr>
          </thead>
          <tbody>
            {e.lines.length === 0 && (
              <tr><td colSpan={3} className="muted">No lines entered</td></tr>
            )}
            {e.lines.map((l, j) => (
              <tr key={j} className={l.side === 'C' ? 'entry-credit' : ''}>
                <td>
                  {l.ok === true && <span className="mark mark-ok" aria-label="correct">✓</span>}
                  {l.ok === false && <span className="mark mark-bad" aria-label="not correct">✗</span>}
                  {l.account ?? l.names?.[0]}
                </td>
                <td className="num">{l.side === 'D' ? fmtNum(l.amount) : ''}</td>
                <td className="num">{l.side === 'C' ? fmtNum(l.amount) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  )
}
