'use client'

// A dropdown of accounts, grouped by type (Assets, Liabilities, ...).
export default function AccountSelect({ value, onChange, chart, restrict, disabled, label = 'Account' }) {
  return (
    <select className="select" aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose an account…</option>
      {restrict
        ? restrict.map((a) => <option key={a} value={a}>{a}</option>)
        : (chart || []).map((g) => (
            <optgroup key={g.type} label={g.type}>
              {g.accounts.map((a) => <option key={a} value={a}>{a}</option>)}
            </optgroup>
          ))}
    </select>
  )
}
