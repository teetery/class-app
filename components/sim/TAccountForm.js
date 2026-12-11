'use client'

import EntryTable from './EntryTable'
import { fmtNum } from '@/lib/sim'

function PostingInputs({ values, onChange, label, disabled }) {
  return (
    <>
      {values.map((v, i) => (
        <input
          key={i}
          className="input input-money tacc-input"
          inputMode="decimal"
          autoComplete="off"
          aria-label={`${label} posting ${i + 1}`}
          placeholder="0"
          disabled={disabled}
          value={v}
          onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))}
        />
      ))}
      {values.length < 8 && !disabled && (
        <button type="button" className="btn btn-quiet btn-small tacc-add" onClick={() => onChange([...values, ''])}>
          + posting
        </button>
      )}
    </>
  )
}

function TAccount({ account, ask, d, onChange, disabled }) {
  const postingsGiven = ask === 'balance'
  return (
    <section className="tacc" aria-label={`T-account: ${account.name}`}>
      <h4 className="tacc-name">{account.name}</h4>
      <div className="tacc-body">
        <div className="tacc-side">
          <span className="tacc-head">Debit</span>
          {account.begin?.side === 'D' && <span className="tacc-begin">Beg. {fmtNum(account.begin.amount)}</span>}
          {postingsGiven
            ? account.debits.map((x, i) => <span key={i} className="tacc-given">{fmtNum(x)}</span>)
            : <PostingInputs values={d.debits} label={`${account.name} debit`} disabled={disabled} onChange={(debits) => onChange({ debits })} />}
        </div>
        <div className="tacc-side tacc-credit">
          <span className="tacc-head">Credit</span>
          {account.begin?.side === 'C' && <span className="tacc-begin">Beg. {fmtNum(account.begin.amount)}</span>}
          {postingsGiven
            ? account.credits.map((x, i) => <span key={i} className="tacc-given">{fmtNum(x)}</span>)
            : <PostingInputs values={d.credits} label={`${account.name} credit`} disabled={disabled} onChange={(credits) => onChange({ credits })} />}
        </div>
      </div>
      <div className="tacc-end">
        <span className="tacc-end-label">Ending balance</span>
        <select className="select tacc-side-select" aria-label={`${account.name} ending balance side`} disabled={disabled} value={d.balSide} onChange={(e) => onChange({ balSide: e.target.value })}>
          <option value="">Dr or Cr</option>
          <option value="D">Debit</option>
          <option value="C">Credit</option>
        </select>
        <input
          className="input input-money tacc-input"
          inputMode="decimal"
          autoComplete="off"
          aria-label={`${account.name} ending balance amount`}
          placeholder="0"
          disabled={disabled}
          value={d.balAmount}
          onChange={(e) => onChange({ balAmount: e.target.value })}
        />
      </div>
    </section>
  )
}

// T-accounts to fill in: the transactions are shown, the student posts them
// (or, in "balance" mode, just works out each ending balance).
export default function TAccountForm({ sim, draft, onChange, disabled }) {
  return (
    <div className="sim-stack">
      <div>
        <h3 className="sim-subhead">{sim.ask === 'balance' ? 'Transactions (already posted)' : 'Transactions to post'}</h3>
        <EntryTable entries={sim.entries} />
      </div>
      <div className="tgrid">
        {sim.accounts.map((a) => (
          <TAccount
            key={a.name}
            account={a}
            ask={sim.ask}
            d={draft.accounts[a.name]}
            disabled={disabled}
            onChange={(patch) => onChange({ accounts: { ...draft.accounts, [a.name]: { ...draft.accounts[a.name], ...patch } } })}
          />
        ))}
      </div>
    </div>
  )
}
