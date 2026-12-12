'use client'

import { useState } from 'react'
import Icon from '@/components/Icon'
import { MOODS, VIBE_NOTE_MAX } from '@/lib/vibe'

// Shown right after a student checks in, before they can join the class: "How are things going so far?"
// A mood is required; the note is optional. Students are told who sees it.
export default function VibeCheck({ onSubmit }) {
  const [mood, setMood] = useState(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function send(e) {
    e.preventDefault()
    if (!mood || busy) return
    setBusy(true)
    setError('')
    try {
      await onSubmit(mood, note.trim())
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <form className="card stack vibe" onSubmit={send} aria-labelledby="vibe-title">
      <h2 id="vibe-title" className="card-title">How are things going so far?</h2>
      <div className="vibe-moods" role="radiogroup" aria-labelledby="vibe-title">
        {MOODS.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={mood === m.id}
            className={`vibe-mood ${mood === m.id ? 'is-picked' : ''}`}
            onClick={() => setMood(m.id)}
          >
            <span className="vibe-emoji" aria-hidden="true">{m.emoji}</span>
            <span className="vibe-label">{m.label}</span>
          </button>
        ))}
      </div>
      <label className="field">
        <span>{"Any extra information you'd like to provide?"}</span>
        <textarea className="textarea" rows={3} maxLength={VIBE_NOTE_MAX} placeholder="Optional" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <p className="muted small">
        <Icon name="lock" /> Your instructor sees this. Other students don’t.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn btn-big btn-block" disabled={!mood || busy}>
        <Icon name="check" />
        {busy ? 'Sending…' : 'Continue'}
      </button>
    </form>
  )
}
