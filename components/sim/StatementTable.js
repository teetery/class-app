'use client'

import { fmtMoney } from '@/lib/sim'

/**
 * A financial statement. Modes:
 *   input    students type into the blank cells
 *   problem  blank cells are shown as empty boxes (for the projector)
 *   key      blank cells show the correct amounts
 *   review   blank cells show what the student entered, with a check or cross
 */
export default function StatementTable({ sim, mode = 'input', values = {}, onChange, disabled, marks = {}, keyCells = {} }) {
  const named = sim.columns.some((c) => c)
  const span = sim.columns.length + 1

  return (
    <div className="stmt">
      {(sim.title || sim.subtitle) && (
        <div className="stmt-head">
          {sim.title && <div className="stmt-title">{sim.title}</div>}
          {sim.subtitle && <div className="stmt-sub">{sim.subtitle}</div>}
        </div>
      )}
      <table className="stmt-table">
        {named && (
          <thead>
            <tr>
              <th />
              {sim.columns.map((c, i) => <th key={i} scope="col" className="num">{c}</th>)}
            </tr>
          </thead>
        )}
        <tbody>
          {sim.rows.map((r, ri) =>
            r.type === 'heading' ? (
              <tr key={ri} className="stmt-heading"><th colSpan={span} scope="colgroup">{r.label}</th></tr>
            ) : (
              <tr key={ri} className={`stmt-row ${r.rule === 'single' ? 'rule-single' : ''} ${r.rule === 'double' ? 'rule-double' : ''}`}>
                <th scope="row" style={{ paddingLeft: `${0.5 + (r.indent || 0) * 1.25}rem` }}>{r.label}</th>
                {r.cells.map((c, ci) => {
                  if (c.mode === 'empty') return <td key={ci} />
                  if (c.mode === 'given') return <td key={ci} className="num stmt-given">{fmtMoney(c.value)}</td>
                  if (mode === 'input') {
                    return (
                      <td key={ci} className="stmt-cell">
                        <input
                          className="input input-money input-cell"
                          inputMode="decimal"
                          autoComplete="off"
                          aria-label={`${r.label}${named && sim.columns[ci] ? `, ${sim.columns[ci]}` : ''}`}
                          placeholder="0"
                          disabled={disabled}
                          value={values[c.id] ?? ''}
                          onChange={(e) => onChange({ ...values, [c.id]: e.target.value })}
                        />
                      </td>
                    )
                  }
                  if (mode === 'problem') return <td key={ci} className="stmt-blank"><span aria-label="blank" /></td>
                  if (mode === 'key') return <td key={ci} className="num stmt-key">{fmtMoney(keyCells[c.id].value)}</td>
                  const mine = values[c.id]
                  return (
                    <td key={ci} className={`num stmt-review ${marks[c.id] ? 'stmt-ok' : 'stmt-bad'}`}>
                      <span className={`mark ${marks[c.id] ? 'mark-ok' : 'mark-bad'}`}>{marks[c.id] ? '✓' : '✗'}</span>
                      {mine === undefined ? '(blank)' : fmtMoney(mine)}
                      {!marks[c.id] && <span className="stmt-should">should be {fmtMoney(keyCells[c.id].value)}</span>}
                    </td>
                  )
                })}
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  )
}
