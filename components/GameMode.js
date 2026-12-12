'use client'

import { useEffect, useState } from 'react'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'

// Game mode: every question is worth the same number of points (1000 unless changed), split between taking part and
// getting it right. 50/50 of 1000 is 500 and 500. Scores are whole points.
export default function GameMode({ initial = null, onSaved }) {
  const [on, setOn] = useState(false)
  const [pct, setPct] = useState(50)
  const [total, setTotal] = useState('1000')
  const [applyAll, setApplyAll] = useState(false)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const apply = (s) => {
      setOn(Boolean(s.game_mode))
      setPct(Number(s.game_participation_percent ?? 50))
      setTotal(String(s.game_total_points ?? 1000))
    }
    if (initial) apply(initial)
    else api('/instructor/settings').then((d) => apply(d.settings)).catch((e) => setError(e.message))
  }, [initial])

  const totalN = Math.round(Number(total))
  const totalOk = Number.isInteger(totalN) && totalN >= 10 && totalN <= 100000
  const taking = totalOk ? Math.round((totalN * pct) / 100) : 0
  const right = totalOk ? totalN - taking : 0

  async function save() {
    if (on && !totalOk) return setError('Enter a total between 10 and 100000 points.')
    setBusy(true)
    setError('')
    setMsg('')
    try {
      await api('/instructor/settings', { method: 'PUT', body: { game_mode: on, game_participation_percent: pct, ...(on ? { game_total_points: totalN } : {}), apply_to_existing: on && applyAll } })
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
          <strong>Make every question worth the same big number of points.</strong> Instead of 1 + 1, each question is worth the total you choose (1000 to start), split between taking part and getting it right. Accounting problems still give partial credit for each part that’s right, rounded to a whole point.
        </span>
      </label>
      {on && (
        <>
          <div className="field">
            <label htmlFor="gametotal">Points per question</label>
            <input id="gametotal" className="input input-short" inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^0-9]/g, ''))} />
          </div>
          <div className="field">
            <label htmlFor="gamepct">How those points are split</label>
            <input id="gamepct" className="range" type="range" min="0" max="100" step="5" value={pct} onChange={(e) => setPct(Number(e.target.value))} />
            <p className="game-split" aria-live="polite">
              <span><strong className="mono">{taking}</strong> for taking part</span>
              <span><strong className="mono">{right}</strong> for getting it right</span>
            </p>
            <p className="hint">Slide toward the left to reward showing up, toward the right to reward being correct. The middle is half and half.</p>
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
