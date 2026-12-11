'use client'

import { useEffect, useState } from 'react'
import { api } from '@/lib/api'

// A list of sections to tick. Students pick the one (or more) they belong to,
// and from then on they see that section's class without typing any code.
export default function SectionPicker({ selected, onSave, saveLabel = 'Save sections', busy = false, error = '' }) {
  const [sections, setSections] = useState(null)
  const [picked, setPicked] = useState(selected)

  useEffect(() => {
    api('/sections').then((d) => setSections(d.sections)).catch(() => setSections([]))
  }, [])

  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  if (sections === null) return <p className="muted">Loading sections…</p>
  if (sections.length === 0) {
    return <p className="notice">Your instructor hasn’t added any sections yet. Check back soon.</p>
  }

  return (
    <div className="stack">
      <div className="pick-list" role="group" aria-label="Sections">
        {sections.map((s) => (
          <label key={s.id} className={`pick ${picked.includes(s.id) ? 'pick-selected' : ''}`}>
            <input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
            <span>{s.name}</span>
          </label>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="btn btn-block" disabled={busy || picked.length === 0} onClick={() => onSave(picked)}>
        {busy ? 'Saving…' : saveLabel}
      </button>
    </div>
  )
}
