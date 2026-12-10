'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { useProfile } from '@/lib/useProfile'

export default function JoinPage() {
  const router = useRouter()
  const { profile, loading, reload } = useProfile()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (profile?.full_name) setName(profile.full_name)
  }, [profile])

  async function saveName(e) {
    e.preventDefault()
    setError('')
    const clean = name.trim()
    if (clean.length < 2) {
      setError('Enter your name as it appears in Canvas.')
      return
    }
    setBusy(true)
    try {
      await api('/me', { method: 'PATCH', body: { full_name: clean } })
      reload()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  async function join(e) {
    e.preventDefault()
    setError('')
    const clean = code.trim().toUpperCase()
    if (!clean) return
    setBusy(true)
    try {
      const { session } = await api(`/sessions/by-code/${encodeURIComponent(clean)}`)
      router.push(`/s/${session.join_code}`)
    } catch (err) {
      setError(
        err.status === 404
          ? 'No class session has that code. Check the code on the screen.'
          : err.message
      )
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <>
        <TopBar />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }

  const needsName = profile && !profile.full_name

  return (
    <>
      <TopBar profile={profile}>
        {profile?.role === 'instructor' && (
          <Link className="btn btn-quiet btn-small" href="/instructor">Instructor</Link>
        )}
      </TopBar>
      <main className="wrap wrap-narrow">
        {needsName ? (
          <form className="card stack" onSubmit={saveName}>
            <div>
              <h1 className="card-title">What’s your name?</h1>
              <p className="muted">
                Use your name as it appears in Canvas so your grades match the right student.
              </p>
            </div>
            <div className="field">
              <label htmlFor="name">Full name</label>
              <input
                id="name"
                className="input"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn btn-block" disabled={busy}>Save name</button>
          </form>
        ) : (
          <form className="card stack" onSubmit={join}>
            <div>
              <h1 className="card-title">Join class</h1>
              <p className="muted">Enter the code shown on the screen, or scan the QR code.</p>
            </div>
            <div className="field">
              <label htmlFor="code">Class code</label>
              <input
                id="code"
                className="input input-code"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={8}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                autoFocus
                required
              />
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn btn-block" disabled={busy}>
              {busy ? 'Looking up…' : 'Join class'}
            </button>
          </form>
        )}
      </main>
    </>
  )
}
