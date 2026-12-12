'use client'

import Prompt from '@/components/Prompt'

import { useMemo, useState } from 'react'
import SimInput from '@/components/sim/SimInput'
import SimKey from '@/components/sim/SimKey'
import { buildChart, groupChart } from '@/lib/accounts'
import { KIND_LABELS, fmtNumber, isSim } from '@/lib/format'
import { emptyDraft } from '@/lib/simClient'
import { buildEnv, evalExpr, keyFor, renderSim, renderText, specAccountNames } from '@/lib/sim'

// Works out what ONE sample student would see for a question, using the same
// engine the server uses to grade, so what you preview is what students get.
function previewOf(q, scenario, index, student) {
  const scenarioObj = scenario ? { id: 'preview-scenario', defs: scenario.defs, same: scenario.same } : null
  const env = buildEnv({ id: `preview-${index}`, defs: q.defs, same: q.same }, scenarioObj, student)
  const out = {
    prompt: renderText(q.prompt, env),
    background: scenario ? renderText(scenario.background, env) : null,
    scenarioTitle: scenario?.title ?? null,
    sim: null,
    key: null,
    numericKey: null,
  }
  if (isSim(q)) {
    out.sim = renderSim(q.kind, q.spec, env)
    out.key = keyFor(q.kind, q.spec, env)
  } else if (q.kind === 'numeric' && q.correct && typeof q.correct.value === 'string') {
    out.numericKey = { value: Math.round(evalExpr(q.correct.value, env) * 100) / 100, tolerance: q.correct.tolerance }
  }
  return out
}

function PreviewItem({ q, number, p, chart }) {
  const [draft, setDraft] = useState(() => (p.sim ? emptyDraft(q.kind, p.sim) : null))
  const view = { ...q, prompt: p.prompt, sim: p.sim }
  return (
    <section className="preview-item">
      <div className="q-meta">
        <span>Question {number}</span>
        <span>{KIND_LABELS[q.kind]}</span>
      </div>
      {p.background && (
        <div className="scenario-card">
          <h3 className="scenario-title">{p.scenarioTitle}</h3>
          <p className="scenario-text">{p.background}</p>
        </div>
      )}
      <Prompt text={p.prompt} className="q-prompt" />
      {p.sim && <SimInput q={view} chart={chart} draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />}
      <div className="preview-key">
        <h4 className="sim-subhead">Answer key for these numbers</h4>
        {p.key && <SimKey q={view} answerKey={p.key} />}
        {p.numericKey && (
          <p className="key-line">
            <strong>{fmtNumber(p.numericKey.value)}</strong>
            {p.numericKey.tolerance > 0 && <span className="muted"> (within {fmtNumber(p.numericKey.tolerance)})</span>}
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * Shows each accounting problem, and each question with random numbers, the way a student
 * sees it. "Show another student" reshuffles the numbers to check they all work.
 */
export default function SimPreview({ parsed, settings }) {
  const [round, setRound] = useState(1)

  const items = useMemo(() => {
    const out = []
    parsed.questions.forEach((q, i) => {
      const scenario = q.scenario === null || q.scenario === undefined ? null : parsed.scenarios[q.scenario]
      const interesting = isSim(q) || q.defs.length > 0 || scenario || (q.kind === 'numeric' && typeof q.correct?.value === 'string')
      if (!interesting) return
      try {
        out.push({ q, number: i + 1, p: previewOf(q, scenario, i, `sample-student-${round}`) })
      } catch {
        /* a problem the parser already reported */
      }
    })
    return out
  }, [parsed, round])

  const chart = useMemo(() => {
    const names = parsed.questions.flatMap((q) => specAccountNames(q.kind, q.spec))
    return groupChart(buildChart(settings.extra_accounts, names))
  }, [parsed, settings.extra_accounts])

  if (items.length === 0) return null

  return (
    <section className="stack preview-pane" aria-label="Preview">
      <div className="row spread row-wrap">
        <div>
          <h2 className="section-title">Preview as a student</h2>
          <p className="muted small">
            This is sample student {round}. Every student gets their own numbers. Try a few to make sure they all work.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => setRound((r) => r + 1)}>
          Show another student
        </button>
      </div>
      {items.slice(0, 8).map((it) => (
        <PreviewItem key={`${it.number}-${round}`} q={it.q} number={it.number} p={it.p} chart={chart} />
      ))}
      {items.length > 8 && <p className="muted small">Showing the first 8 of {items.length}.</p>}
    </section>
  )
}
