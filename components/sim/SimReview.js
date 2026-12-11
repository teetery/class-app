'use client'

import EntryTable from './EntryTable'
import SimKey from './SimKey'
import StatementTable from './StatementTable'
import { fmtNum } from '@/lib/sim'

const side = (b) => (!b ? '(blank)' : b.amount === 0 ? '0' : `${fmtNum(b.amount)} ${b.side === 'D' ? 'Dr' : 'Cr'}`)

function TAccountReview({ q, answer, answerKey, review }) {
  return (
    <div className="stack">
      {answerKey.accounts.map((k) => {
        const mine = answer.accounts[k.name] || { debits: [], credits: [], balance: null }
        const d = review?.accounts?.[k.name]
        const row = (label, yours, correct, ok) => (
          <tr>
            <th scope="row">{label}</th>
            <td>{ok === undefined ? null : <span className={`mark ${ok ? 'mark-ok' : 'mark-bad'}`}>{ok ? '✓' : '✗'}</span>}{yours}</td>
            <td className="muted">{correct}</td>
          </tr>
        )
        const list = (a) => (a.length ? a.map(fmtNum).join(', ') : '(none)')
        return (
          <table className="entry-table" key={k.name}>
            <caption>{k.name}</caption>
            <thead>
              <tr><th /><th scope="col">Yours</th><th scope="col">Correct</th></tr>
            </thead>
            <tbody>
              {q.sim.ask !== 'balance' && row('Debits', list(mine.debits), list(k.debits), d ? d.debits.every(Boolean) && d.extraDebits === 0 : undefined)}
              {q.sim.ask !== 'balance' && row('Credits', list(mine.credits), list(k.credits), d ? d.credits.every(Boolean) && d.extraCredits === 0 : undefined)}
              {row('Ending balance', side(mine.balance), side(k.balance), d ? d.balance : undefined)}
            </tbody>
          </table>
        )
      })}
    </div>
  )
}

// After the instructor reveals the answer: the student's work, marked, next to the key.
export default function SimReview({ q, answer, answerKey, review }) {
  if (q.kind === 'journal') {
    const mine = (review?.entries || []).map((e, i) => ({
      label: q.sim.entries[i]?.label || (q.sim.entries.length > 1 ? `Entry ${i + 1}` : ''),
      lines: e.lines,
    }))
    return (
      <div className="stack">
        <div>
          <h4 className="sim-subhead">Your {mine.length > 1 ? 'entries' : 'entry'}</h4>
          <EntryTable entries={mine} />
        </div>
        <div>
          <h4 className="sim-subhead">Correct {mine.length > 1 ? 'entries' : 'entry'}</h4>
          <SimKey q={q} answerKey={answerKey} />
        </div>
      </div>
    )
  }
  if (q.kind === 'taccount') return <TAccountReview q={q} answer={answer} answerKey={answerKey} review={review} />
  return <StatementTable sim={q.sim} mode="review" values={answer.cells} keyCells={answerKey.cells} marks={review?.cells || {}} />
}
