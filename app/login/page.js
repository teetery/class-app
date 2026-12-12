'use client'

import { useEffect, useState } from 'react'
import {
  EMAIL_DOMAIN,
  friendlyAuthError,
  getMyProfile,
  normalizeEmail,
  activateWithClassCode,
  sendLoginCode,
  verifyLoginCode,
} from '@/lib/auth'

// Where to go after signing in: the page the visitor originally asked for.
function nextPath() {
  const next = new URLSearchParams(window.location.search).get('next')
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/'
}

export default function LoginPage() {
  const [step, setStep] = useState('email') // 'email' | 'code' | 'class' (the instructor's single code for day one)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  // After a code is sent, asking for another waits a little: mail can take a minute or two, and the first one still works.
  const [wait, setWait] = useState(0)
  useEffect(() => {
    if (wait <= 0) return undefined
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])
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
      setWait(45)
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

  // First day: the instructor's class code signs a new student in on this device, no email needed.
  async function handleClassCode(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    const clean = normalizeEmail(email)
    if (!clean) return
    if (code.trim().length < 6) {
      setError('Enter the 6-digit class code.')
      return
    }
    setBusy(true)
    try {
      await activateWithClassCode(clean, code)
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
      setNotice('Another code is on its way. Use whichever arrives first; both work.')
      setWait(45)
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
          <button type="button" className="btn btn-quiet btn-block" onClick={() => { setStep('class'); setError(''); setCode('') }}>
            I have a code from my instructor
          </button>
        </form>
      ) : step === 'class' ? (
        <form className="card stack" onSubmit={handleClassCode}>
          <div>
            <h2 className="card-title">Sign in with a code from your instructor</h2>
            <p className="muted">Use the 6-digit class code from the first day, or the one-time code your instructor gave you if you’re locked out. No email needed.</p>
          </div>
          <div className="field">
            <label htmlFor="email2">Pitt email</label>
            <input id="email2" className="input" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" placeholder={`username@${EMAIL_DOMAIN}`} value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="classcode">Code</label>
            <input id="classcode" className="input input-code" inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-block" disabled={busy}>
            {busy ? 'Joining…' : 'Join'}
          </button>
          <button type="button" className="btn btn-quiet btn-block" onClick={() => { setStep('email'); setError(''); setCode('') }}>
            Email me a code instead
          </button>
        </form>
      ) : (
        <form className="card stack" onSubmit={handleCode}>
          <div>
            <h2 className="card-title">Enter your code</h2>
            <p className="muted">
              We sent a 6-digit code to <strong>{email}</strong>. It can take a minute or two, so check your junk folder too.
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
            <button type="button" className="btn btn-quiet btn-small" onClick={resend} disabled={busy || wait > 0} title="Your first code keeps working">
              {wait > 0 ? `Send another code (${wait}s)` : 'Send another code'}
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
