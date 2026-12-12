'use client'

import Icon from '@/components/Icon'
import { formatNumber, keyIncludes, matchesKey, percent } from '@/lib/format'

const LETTERS = 'ABCDEFGH'

// The results of one question, drawn as bars in whatever style the person chose (it uses the same bar
// classes as the projector, so the style settings apply). Once the answer is shown, the right
// answer is highlighted green and the rest fade back.
export default function ResultsChart({ q, results, keyData, onHide, columns = false, feelings = true }) {
  if (!results) return null
  const revealed = Boolean(keyData)
  const total = results.total || 0
  let rows = []
  let caption = null

  if (q.kind === 'mc') {
    rows = q.choices.map((label, i) => ({
      key: i,
      mark: LETTERS[i],
      label,
      n: Number(results.by_choice?.[String(i)] || 0),
      right: revealed && keyIncludes(keyData, i),
    }))
  } else if (results.parts) {
    // matching and sorting: how many got each item, or each place in the order, right
    caption = q.kind === 'sort' ? 'Got each place right' : 'Got each item right'
    rows = results.parts.map((p, i) => ({ key: i, label: p.label, n: p.right }))
  } else if ('full' in results) {
    // accounting problems and formula answers: everyone has different numbers, so count how much of it was right
    rows = [
      { key: 'full', label: 'All of it', n: results.full, right: revealed },
      { key: 'partial', label: 'Part of it', n: results.partial },
      { key: 'none', label: 'None of it', n: results.none },
    ]
  } else if (results.open) {
    return (
      <div className="stack">
        <WordCloud words={results.open.words} />
        <OpenList items={results.open.items} onHide={onHide} />
        {feelings && <Feelings counts={results.confidence} />}
      </div>
    )
  } else {
    caption = 'Most common answers'
    rows = (results.top || []).map((t, i) => ({
      key: i,
      label: q.kind === 'numeric' ? formatNumber(t.answer) : t.answer,
      n: Number(t.n),
      right: revealed && matchesKey(q, keyData, t.answer),
    }))
  }
  // bars for parts are measured against everyone who answered (100% = all of them got that part right)
  const max = results.parts ? results.partsTotal || 0 : rows.reduce((m, r) => Math.max(m, r.n), 0)

  // Columns: multiple choice and accounting problems stand up from the floor, one bar after another, and when the answer is
  // shown the right one pops in green while the rest fade.
  if (columns && (q.kind === 'mc' || 'full' in results)) {
    const problem = q.kind !== 'mc'
    return (
      <div className="results">
        <div className={`vbars ${problem ? 'vbars-problem' : ''}`} role="img" aria-label="How the class answered">
          {rows.map((r, i) => (
            <div key={r.key} className={`vbar vbar-${problem ? r.key : i} ${r.right ? 'vbar-correct' : ''} ${revealed && !r.right ? 'vbar-dim' : ''}`} style={{ '--h': `${max ? Math.max((r.n / max) * 100, r.n ? 4 : 0) : 0}%`, '--i': i }}>
              <span className="vbar-track">
                <span className="vbar-fill">
                  <span className="vbar-count">
                    {r.right && <Icon name="check" label="Correct" />}
                    {r.n}
                  </span>
                </span>
              </span>
              {r.mark && <span className="vbar-mark">{r.mark}</span>}
              {problem && <span className="vbar-label">{r.label}</span>}
            </div>
          ))}
        </div>
        <p className="vbars-total">{total} {total === 1 ? 'answer' : 'answers'}</p>
        {feelings && <Feelings counts={results.confidence} />}
      </div>
    )
  }

  return (
    <div className="results">
      {caption && <p className="tally-caption">{caption}</p>}
      <div className="stage-choices">
        {rows.length === 0 && <p className="tally-empty">No answers yet.</p>}
        {rows.map((r) => (
          <div key={r.key} className={`tally-row ${r.right ? 'tally-correct' : ''} ${revealed && !r.right ? 'tally-dim' : ''}`}>
            <span className="tally-mark">{r.right ? <Icon name="check" label="Correct" /> : r.mark}</span>
            <span className="tally-label">{r.label}</span>
            <span className="tally-count">
              {r.n}
              <span className="tally-pct"> {percent(r.n, total)}%</span>
            </span>
            <span className="tally-bar" aria-hidden="true">
              <span className="tally-fill" style={{ width: `${max ? (r.n / max) * 100 : 0}%` }} />
            </span>
          </div>
        ))}
      </div>
      {feelings && <Feelings counts={results.confidence} />}
    </div>
  )
}

// How many said "Got it!" and how many said "I'm lost", drawn like the answer bars.
export function Feelings({ counts }) {
  if (!counts || counts.got + counts.lost === 0) return null
  const n = counts.got + counts.lost
  return (
    <div className="feelings" role="group" aria-label="How sure students are">
      <span className="feelings-row feeling-got">
        <Icon name="thumbs-up" label="Got it" />
        <strong>{counts.got}</strong>
        <span className="tally-bar" aria-hidden="true"><span className="tally-fill" style={{ width: `${(counts.got / n) * 100}%` }} /></span>
      </span>
      <span className="feelings-row feeling-lost">
        <Icon name="circle-question" label="I'm lost" />
        <strong>{counts.lost}</strong>
        <span className="tally-bar" aria-hidden="true"><span className="tally-fill" style={{ width: `${(counts.lost / n) * 100}%` }} /></span>
      </span>
    </div>
  )
}

// Words people typed, sized by how often they came up.
export function WordCloud({ words }) {
  if (!words || words.length === 0) return <p className="tally-empty">No responses yet.</p>
  const max = words[0].n
  return (
    <p className="word-cloud" aria-label="Word cloud of the responses">
      {words.map((w, i) => (
        <span key={w.word} className={`word word-${i % 4}`} style={{ fontSize: `${0.95 + (w.n / max) * 1.9}em` }} title={`${w.n}×`}>
          {w.word}
        </span>
      ))}
    </p>
  )
}

// Every response, anonymously. The instructor can hide an off-topic one from the cloud and the list.
export function OpenList({ items, onHide }) {
  if (!items || items.length === 0) return null
  return (
    <ul className="open-list">
      {items.map((it) => (
        <li key={it.id} className={it.hidden ? 'open-hidden' : ''}>
          <span>{it.text}</span>
          {onHide && (
            <button type="button" className="btn btn-quiet btn-small btn-icon" aria-label={it.hidden ? 'Show this response' : 'Hide this response'} title={it.hidden ? 'Show' : 'Hide'} onClick={() => onHide(it.id, !it.hidden)}>
              <Icon name={it.hidden ? 'eye' : 'eye-slash'} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
