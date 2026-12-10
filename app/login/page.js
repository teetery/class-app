'use client'

import { useEffect, useState } from 'react'
import {
  EMAIL_DOMAIN,
  friendlyAuthError,
  getMyProfile,
  normalizeEmail,
  sendLoginCode,
  verifyLoginCode,
} from '@/lib/auth'

// Where to go after signing in: the page the visitor originally asked for.
function nextPath() {
  const next = new URLSearchParams(window.location.search).get('next')
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

export default function LoginPage() {
  const [step, setStep] = useState('email') // 'email' | 'code'
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Already signed in on this device? Skip the form.
  useEffect(() => {
    let cancelled = false
    getMyProfile()
      .then((user) => {
        if (user && !cancelled) window.location.replace(nextPath())
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  async function handleEmail(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    const clean = normalizeEmail(email)
    if (!clean) return
    setBusy(true)
    try {
      await sendLoginCode(clean)
      setEmail(clean)
      setStep('code')
    } catch (err) {
      setError(friendlyAuthError(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCode(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    if (code.trim().length < 6) {
      setError('Enter the 6-digit code from the email.')
      return
    }
    setBusy(true)
    try {
      await verifyLoginCode(email, code)
      window.location.assign(nextPath())
    } catch (err) {
      setError(friendlyAuthError(err))
      setBusy(false)
    }
  }

  async function resend() {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await sendLoginCode(email)
      setNotice('A new code is on its way.')
    } catch (err) {
      setError(friendlyAuthError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="wrap wrap-narrow login">
      <h1 className="brand-large">Pitt Accounting</h1>

      {step === 'email' ? (
        <form className="card stack" onSubmit={handleEmail}>
          <div>
            <h2 className="card-title">Sign in</h2>
            <p className="muted">We’ll email you a 6-digit code. No password needed.</p>
          </div>
          <div className="field">
            <label htmlFor="email">Pitt email</label>
            <input
              id="email"
              className="input"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              placeholder={`username@${EMAIL_DOMAIN}`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-block" disabled={busy}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </form>
      ) : (
        <form className="card stack" onSubmit={handleCode}>
          <div>
            <h2 className="card-title">Enter your code</h2>
            <p className="muted">
              We sent a 6-digit code to <strong>{email}</strong>. It can take a minute to arrive.
            </p>
          </div>
          <div className="field">
            <label htmlFor="code">6-digit code</label>
            <input
              id="code"
              className="input input-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={10}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              autoFocus
              required
            />
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {notice && <p className="notice" role="status">{notice}</p>}
          <button className="btn btn-block" disabled={busy}>
            {busy ? 'Checking…' : 'Sign in'}
          </button>
          <div className="row spread">
            <button type="button" className="btn btn-quiet btn-small" onClick={resend} disabled={busy}>
              Send a new code
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => {
                setStep('email')
                setCode('')
                setError('')
                setNotice('')
              }}
            >
              Use a different email
            </button>
          </div>
        </form>
      )}
    </main>
  )
}
