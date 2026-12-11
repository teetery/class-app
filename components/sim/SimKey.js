'use client'

import EntryTable from './EntryTable'
import StatementTable from './StatementTable'
import { fmtNum } from '@/lib/sim'

function TAccountKey({ account }) {
  return (
    <section className="tacc tacc-key" aria-label={`T-account: ${account.name}`}>
      <h4 className="tacc-name">{account.name}</h4>
      <div className="tacc-body">
        <div className="tacc-side">
          <span className="tacc-head">Debit</span>
          {account.begin?.side === 'D' && <span className="tacc-begin">Beg. {fmtNum(account.begin.amount)}</span>}
          {account.debits.map((x, i) => <span key={i} className="tacc-given">{fmtNum(x)}</span>)}
        </div>
        <div className="tacc-side tacc-credit">
          <span className="tacc-head">Credit</span>
          {account.begin?.side === 'C' && <span className="tacc-begin">Beg. {fmtNum(account.begin.amount)}</span>}
          {account.credits.map((x, i) => <span key={i} className="tacc-given">{fmtNum(x)}</span>)}
        </div>
      </div>
      <div className="tacc-end">
        <span className="tacc-end-label">Ending balance</span>
        <strong className="mono">{account.balance.amount === 0 ? '0' : `${fmtNum(account.balance.amount)} ${account.balance.side === 'D' ? 'Dr' : 'Cr'}`}</strong>
      </div>
    </section>
  )
}

// The answer to an accounting problem, for one set of numbers.
export default function SimKey({ q, answerKey }) {
  if (q.kind === 'journal') return <EntryTable entries={answerKey.entries} />
  if (q.kind === 'taccount') {
    return <div className="tgrid">{answerKey.accounts.map((a) => <TAccountKey key={a.name} account={a} />)}</div>
  }
  return <StatementTable sim={q.sim} mode="key" keyCells={answerKey.cells} />
}
