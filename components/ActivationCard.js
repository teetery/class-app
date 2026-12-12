'use client'

import { useCallback, useEffect, useState } from 'react'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'

// The single class code for day one. Students type it with their email to sign in without waiting for an email.
export default function ActivationCard() {
  const [status, setStatus] = useState(null)
  const [hours, setHours] = useState('24')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => api('/instructor/activation').then(setStatus).catch((e) => setError(e.message)), [])
  useEffect(() => {
    load()
  }, [load])

  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      setStatus(await fn())
    } catch (e) {
      setError(e.message)
    }
    setBusy(false)
  }

  const until = status?.expires_at ? new Date(status.expires_at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : ''

  return (
    <fieldset className="fieldset activation">
      <legend>Class code for day one</legend>
      <p className="muted">
        Share one code with the room. Students type it with their email and are signed in on their own device (for five months) with no email to wait for.
        It only creates <strong>new</strong> accounts; anyone who has signed in before, and you, still use an emailed code.
      </p>
      {status?.active ? (
        <div className="activation-live">
          <p className="activation-code" aria-label="Class code">{status.code}</p>
          <p className="muted">
            Good until {until}. <strong>{status.activated}</strong> {status.activated === 1 ? 'student has' : 'students have'} joined with it.
          </p>
          <div className="row row-wrap">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => run(() => api('/instructor/activation', { method: 'DELETE' }))}>
              <Icon name="xmark" /> End the code now
            </button>
          </div>
        </div>
      ) : (
        <div className="row row-wrap">
          <label className="field">
            <span>Good for</span>
            <select className="select" value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="3">3 hours</option>
              <option value="8">8 hours</option>
              <option value="24">1 day</option>
              <option value="72">3 days</option>
              <option value="168">1 week</option>
            </select>
          </label>
          <button type="button" className="btn align-end" disabled={busy} onClick={() => run(() => api('/instructor/activation', { method: 'POST', body: { hours: Number(hours) } }))}>
            <Icon name="key" /> Make a class code
          </button>
        </div>
      )}
      {status && !status.active && status.activated > 0 && <p className="muted small">{status.activated} joined with the last one.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </fieldset>
  )
}
