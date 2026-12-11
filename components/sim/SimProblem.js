'use client'

import EntryTable from './EntryTable'
import StatementTable from './StatementTable'
import { fmtNum } from '@/lib/sim'

// The problem as given, with nothing filled in (the projector and the instructor's preview).
export default function SimProblem({ q }) {
  const sim = q.sim
  if (!sim) return null
  if (q.kind === 'journal') {
    return (
      <p className="muted">
        Students record {sim.entries.length === 1 ? 'one journal entry' : `${sim.entries.length} journal entries`}
        {sim.entries.some((e) => e.label) && <>: {sim.entries.map((e) => e.label).filter(Boolean).join('; ')}</>}.
      </p>
    )
  }
  if (q.kind === 'taccount') {
    return (
      <div className="stack">
        <EntryTable entries={sim.entries} />
        <p className="sim-chips">
          {sim.accounts.map((a) => (
            <span key={a.name} className="chip">
              {a.name}{a.begin ? `, beginning ${fmtNum(a.begin.amount)} ${a.begin.side === 'D' ? 'Dr' : 'Cr'}` : ''}
            </span>
          ))}
        </p>
      </div>
    )
  }
  return <StatementTable sim={sim} mode="problem" />
}
