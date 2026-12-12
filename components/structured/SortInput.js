'use client'

import Icon from '@/components/Icon'

// Sorting: the items in an order of the student's own, with buttons to move each one up or down.
export default function SortInput({ q, value, disabled, onChange }) {
  const order = value.order || q.items.map((it) => it.i)
  const text = (i) => q.items.find((it) => it.i === i)?.text ?? ''
  const move = (pos, by) => {
    const next = [...order]
    const to = pos + by
    if (to < 0 || to >= next.length) return
    ;[next[pos], next[to]] = [next[to], next[pos]]
    onChange({ order: next })
  }
  return (
    <ol className="sort-list" aria-label="Put these in order">
      {order.map((id, pos) => (
        <li key={id} className="sort-row">
          <span className="sort-num">{pos + 1}</span>
          <span className="sort-text">{text(id)}</span>
          <button type="button" className="btn btn-secondary btn-icon" disabled={disabled || pos === 0} aria-label={`Move “${text(id)}” up`} onClick={() => move(pos, -1)}>
            <Icon name="arrow-up" />
          </button>
          <button type="button" className="btn btn-secondary btn-icon" disabled={disabled || pos === order.length - 1} aria-label={`Move “${text(id)}” down`} onClick={() => move(pos, 1)}>
            <Icon name="arrow-down" />
          </button>
        </li>
      ))}
    </ol>
  )
}
