'use client'

import AccountSelect from './AccountSelect'
import { newLine } from '@/lib/simClient'

// One or more journal entries to fill in: pick an account, enter a debit or a credit.
export default function JournalForm({ sim, chart, draft, onChange, disabled }) {
  const setEntry = (ei, lines) => onChange({ entries: draft.entries.map((l, i) => (i === ei ? lines : l)) })
  const setLine = (ei, li, patch) => setEntry(ei, draft.entries[ei].map((l, j) => (j === li ? { ...l, ...patch } : l)))

  return (
    <div className="sim-stack">
      {sim.entries.map((entry, ei) => {
        const lines = draft.entries[ei]
        return (
          <fieldset className="je" key={ei} disabled={disabled}>
            <legend>{entry.label || (sim.entries.length > 1 ? `Entry ${ei + 1}` : 'Journal entry')}</legend>
            <div className="je-head" aria-hidden="true">
              <span>Account</span>
              <span>Debit</span>
              <span>Credit</span>
              <span />
            </div>
            {lines.map((line, li) => (
              <div className="je-line" key={li}>
                <AccountSelect
                  label={`Line ${li + 1} account`}
                  value={line.account}
                  chart={chart}
                  restrict={sim.accounts}
                  disabled={disabled}
                  onChange={(account) => setLine(ei, li, { account })}
                />
                <label className="je-amount">
                  <span className="je-amount-label">Debit</span>
                  <input
                    className="input input-money"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    value={line.debit}
                    onChange={(e) => setLine(ei, li, { debit: e.target.value, credit: e.target.value ? '' : line.credit })}
                  />
                </label>
                <label className="je-amount">
                  <span className="je-amount-label">Credit</span>
                  <input
                    className="input input-money"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    value={line.credit}
                    onChange={(e) => setLine(ei, li, { credit: e.target.value, debit: e.target.value ? '' : line.debit })}
                  />
                </label>
                {lines.length > 2 ? (
                  <button type="button" className="btn btn-quiet btn-small" aria-label={`Remove line ${li + 1}`} onClick={() => setEntry(ei, lines.filter((_, j) => j !== li))}>
                    Remove
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))}
            {lines.length < 8 && (
              <div>
                <button type="button" className="btn btn-quiet btn-small" onClick={() => setEntry(ei, [...lines, newLine()])}>
                  Add a line
                </button>
              </div>
            )}
          </fieldset>
        )
      })}
    </div>
  )
}
