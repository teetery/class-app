'use client'

import { useState } from 'react'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'

// "Is email the slow part?" Sends a test message to the instructor's own address and shows how long our server took to
// hand it over and exactly when it was sent. If the message then takes minutes to reach the inbox, the delay is after
// our server: in the sending service's queue or in the school's mail filters.
export default function EmailCheck({ send = () => api('/instructor/test-email', { method: 'POST' }) }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  async function run() {
    setBusy(true)
    setError('')
    setResult(null)
    try {
      setResult(await send())
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  const time = result ? new Date(result.sentAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : ''

  return (
    <fieldset className="fieldset email-check">
      <legend>Sign-in email</legend>
      <p className="muted">
        Codes should reach an inbox in a few seconds. To see where time is lost, send yourself a test and watch when it arrives.
      </p>
      <div>
        <button type="button" className="btn btn-secondary" onClick={run} disabled={busy}>
          <Icon name="paper-plane" />
          {busy ? 'Sending…' : 'Send me a test email'}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {result && (
        <div className="notice stack" role="status">
          <p>
            <strong>Sent at {time}.</strong>{' '}
            {result.host
              ? `${result.host}${result.port ? `:${result.port}` : ''} took it in ${result.acceptedMs} ms.`
              : 'No mail service is set up on this server, so nothing was really sent.'}
          </p>
          {result.host && (
            <ul className="email-hints">
              <li><strong>Arrives within seconds:</strong> email is fine.</li>
              <li><strong>Takes minutes:</strong> the delay is after our server. Open your sending service’s activity log and look at this message: “queued” or “deferred” points to the service itself, and “delivered” already but late points to the school’s mail filter.</li>
              <li><strong>Our server took over a few seconds:</strong> check SMTP_HOST and SMTP_PORT, and that port 587 or 465 isn’t being slowed on your network.</li>
            </ul>
          )}
        </div>
      )}
    </fieldset>
  )
}
