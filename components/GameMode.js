'use client'

import { useEffect, useState } from 'react'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'

// Game mode: every question is worth 1000 points, split between taking part and getting it right. 50/50 is 500 and 500.
export default function GameMode({ initial = null, onSaved }) {
  const [on, setOn] = useState(false)
  const [pct, setPct] = useState(50)
  const [applyAll, setApplyAll] = useState(false)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const apply = (s) => {
      setOn(Boolean(s.game_mode))
      setPct(Number(s.game_participation_percent ?? 50))
    }
    if (initial) apply(initial)
    else api('/instructor/settings').then((d) => apply(d.settings)).catch((e) => setError(e.message))
  }, [initial])

  const taking = Math.round((1000 * pct) / 100)
  const right = 1000 - taking

  async function save() {
    setBusy(true)
    setError('')
    setMsg('')
    try {
      await api('/instructor/settings', { method: 'PUT', body: { game_mode: on, game_participation_percent: pct, apply_to_existing: on && applyAll } })
      setMsg(on ? (applyAll ? 'Saved, and every question now uses these points.' : 'Saved. New questions use these points.') : 'Saved. Game mode is off.')
      onSaved?.()
    } catch (e) {
      setError(e.message)
    }
    setBusy(false)
  }

  return (
    <section className="card stack game-mode">
      <h2 className="card-title"><Icon name="trophy" /> Game mode</h2>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
        <span>
          <strong>Make every question worth 1000 points.</strong> Instead of 1 + 1, each question is worth 1000, split between taking part and getting it right. Accounting problems still give partial credit for each part that’s right.
        </span>
      </label>
      {on && (
        <>
          <div className="field">
            <label htmlFor="gamepct">How the 1000 points are split</label>
            <input id="gamepct" className="range" type="range" min="0" max="100" step="5" value={pct} onChange={(e) => setPct(Number(e.target.value))} />
            <p className="game-split" aria-live="polite">
              <span><strong className="mono">{taking}</strong> for taking part</span>
              <span><strong className="mono">{right}</strong> for getting it right</span>
            </p>
            <p className="hint">Slide toward the left to reward showing up, toward the right to reward being correct. The middle is 500 and 500.</p>
          </div>
          <label className="check">
            <input type="checkbox" checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)} />
            <span>Also change the questions I’ve already written to these points, and re-mark everyone’s answers.</span>
          </label>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {msg && <p className="status-good" role="status"><Icon name="check" /> {msg}</p>}
      <div>
        <button type="button" className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save game mode'}</button>
      </div>
    </section>
  )
}
