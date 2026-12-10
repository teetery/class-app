'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { dateLabel } from '@/lib/format'
import { useProfile } from '@/lib/useProfile'

export default function InstructorHome() {
  const router = useRouter()
  const { profile, loading } = useProfile()
  const [sessions, setSessions] = useState(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isInstructor = profile?.role === 'instructor'

  const loadSessions = useCallback(async () => {
    try {
      const { sessions: list } = await api('/instructor/sessions')
      setSessions(list)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    if (isInstructor) loadSessions()
  }, [isInstructor, loadSessions])

  useEffect(() => {
    setTitle(
      `Class on ${new Date().toLocaleDateString([], { month: 'short', day: 'numeric' })}`
    )
  }, [])

  async function createSession(e) {
    e.preventDefault()
    setError('')
    const clean = title.trim()
    if (!clean) return setError('Give the session a name.')
    setBusy(true)
    try {
      const { session } = await api('/instructor/sessions', { method: 'POST', body: { title: clean } })
      router.push(`/instructor/${session.id}`)
    } catch (err) {
      setError(err.message)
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

  if (!isInstructor) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">Instructors only</h1>
            <p className="muted">
              Your account is set up as a student account. To make it an instructor account, follow the
              last step in the setup guide.
            </p>
            <Link className="btn" href="/join">Go to student view</Link>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile}>
        <Link className="btn btn-quiet btn-small" href="/join">Student view</Link>
      </TopBar>
      <main className="wrap stack-lg">
        <form className="card stack" onSubmit={createSession}>
          <h1 className="card-title">Start a class session</h1>
          <div className="row row-wrap">
            <div className="field grow">
              <label htmlFor="title">Session name</label>
              <input
                id="title"
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <button className="btn align-end" disabled={busy}>
              {busy ? 'Creating…' : 'Create session'}
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>

        <section className="stack">
          <h2 className="section-title">Your sessions</h2>
          {sessions === null ? (
            <p className="muted">Loading…</p>
          ) : sessions.length === 0 ? (
            <p className="muted">No sessions yet. Create one above to get a class code.</p>
          ) : (
            <ul className="session-list">
              {sessions.map((s) => (
                <li key={s.id} className="session-item">
                  <div className="grow">
                    <p className="session-name">{s.title}</p>
                    <p className="muted small">
                      {dateLabel(s.created_at)}
                      {s.status === 'ended' ? ', ended' : ''}
                    </p>
                  </div>
                  <span className="code-tag" title="Class code">{s.join_code}</span>
                  <div className="row">
                    <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}`}>
                      Run
                    </Link>
                    <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}/grades`}>
                      Grades
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  )
}
