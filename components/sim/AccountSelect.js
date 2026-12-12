'use client'

import { useEffect, useId, useRef, useState } from 'react'

// The accounts that match what was typed: names that start with it first, then names that merely contain it.
export function matchAccounts(options, text) {
  const q = String(text || '').trim().toLowerCase()
  if (!q) return options
  const rank = (o) => (o.name.toLowerCase().startsWith(q) ? 0 : o.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) ? 1 : 2)
  return options.filter((o) => o.name.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b))
}

// Pick an account by typing a few letters: the list narrows as you type ("rec" finds Accounts Receivable), then tap one or
// use the arrow keys and Enter. Only real accounts can be chosen, so a typo can't become an answer. With nothing typed,
// the whole list is shown, grouped by type (Assets, Liabilities, ...).
export default function AccountSelect({ value, onChange, chart, restrict, disabled, label = 'Account' }) {
  const listId = useId()
  const [text, setText] = useState(value || '')
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false) // narrow the list only once they've typed
  const [hi, setHi] = useState(0)
  const box = useRef(null)

  useEffect(() => setText(value || ''), [value])

  const all = restrict ? restrict.map((a) => ({ name: a, type: '' })) : (chart || []).flatMap((g) => g.accounts.map((a) => ({ name: a, type: g.type })))
  const q = typed ? text.trim() : ''
  const shown = matchAccounts(all, q)

  const choose = (name) => {
    onChange(name)
    setText(name)
    setOpen(false)
    setTyped(false)
  }
  const settle = () => {
    // leaving the box: an exact name counts, an empty box clears, anything else goes back to the last real choice
    const exact = all.find((o) => o.name.toLowerCase() === text.trim().toLowerCase())
    if (exact) choose(exact.name)
    else if (!text.trim()) {
      onChange('')
      setOpen(false)
    } else {
      setText(value || '')
      setOpen(false)
      setTyped(false)
    }
  }
  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setHi((h) => Math.min(h + 1, shown.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHi((h) => Math.max(h - 1, 0))
    } else if (e.key === 'Enter' && open && shown[hi]) {
      e.preventDefault()
      choose(shown[hi].name)
    } else if (e.key === 'Escape') {
      setOpen(false)
      setText(value || '')
    }
  }

  let lastType = null
  return (
    <div className="combo" ref={box}>
      <input
        className="input combo-input"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Type to find an account…"
        disabled={disabled}
        value={text}
        onFocus={(e) => {
          setOpen(true)
          e.target.select()
        }}
        onChange={(e) => {
          setText(e.target.value)
          setTyped(true)
          setOpen(true)
          setHi(0)
        }}
        onBlur={settle}
        onKeyDown={onKey}
      />
      {open && !disabled && (
        <ul className="combo-list" id={listId} role="listbox">
          {shown.length === 0 && <li className="combo-none">No account matches “{text.trim()}”.</li>}
          {shown.map((o, i) => {
            const header = !q && o.type && o.type !== lastType
            lastType = o.type
            return (
              <li key={o.name} role="presentation">
                {header && <span className="combo-group">{o.type}</span>}
                <span
                  role="option"
                  aria-selected={i === hi || o.name === value}
                  className={`combo-opt ${i === hi ? 'is-active' : ''} ${o.name === value ? 'is-chosen' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault() // keep the box focused so the tap isn't swallowed by the blur
                    choose(o.name)
                  }}
                  onMouseEnter={() => setHi(i)}
                >
                  {o.name}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
