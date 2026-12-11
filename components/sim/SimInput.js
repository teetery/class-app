'use client'

import JournalForm from './JournalForm'
import StatementTable from './StatementTable'
import TAccountForm from './TAccountForm'

// The right form for the kind of problem.
export default function SimInput({ q, chart, draft, onChange, disabled }) {
  if (q.kind === 'journal') return <JournalForm sim={q.sim} chart={chart} draft={draft} onChange={onChange} disabled={disabled} />
  if (q.kind === 'taccount') return <TAccountForm sim={q.sim} draft={draft} onChange={onChange} disabled={disabled} />
  return <StatementTable sim={q.sim} mode="input" values={draft.cells} disabled={disabled} onChange={(cells) => onChange({ cells })} />
}
