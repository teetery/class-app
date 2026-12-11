'use client'

// Matching: each item has a menu of options. (The options come already shuffled, and each student's order is their own.)
export default function MatchInput({ q, value, disabled, onChange }) {
  const map = value.map || q.items.map(() => null)
  return (
    <ul className="match-list">
      {q.items.map((it) => (
        <li key={it.i} className="match-row">
          <span className="match-item">{it.text}</span>
          <select
            className="select match-select"
            aria-label={`Match: ${it.text}`}
            disabled={disabled}
            value={map[it.i] ?? ''}
            onChange={(e) => {
              const next = [...map]
              next[it.i] = e.target.value === '' ? null : Number(e.target.value)
              onChange({ map: next })
            }}
          >
            <option value="">Choose…</option>
            {q.options.map((o) => (
              <option key={o.i} value={o.i}>{o.text}</option>
            ))}
          </select>
        </li>
      ))}
    </ul>
  )
}
