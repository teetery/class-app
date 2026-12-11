'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { dateLabel } from '@/lib/format'
import { useProfile } from '@/lib/useProfile'

const MODES = [
  { id: 'live', name: 'Live questions', blurb: 'Ask one question at a time and watch answers come in.' },
  { id: 'quiz', name: 'Quiz', blurb: 'Show every question at once, with one timer for the whole thing.' },
]

export default function InstructorHome() {
  const router = useRouter()
  const { profile, loading } = useProfile()
  const [sessions, setSessions] = useState(null)
  const [title, setTitle] = useState('')
  const [mode, setMode] = useState('live')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isInstructor = profile?.role === 'instructor'

  const load = useCallback(async () => {
    try {
      setSessions((await api('/instructor/sessions')).sessions)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    if (isInstructor) load()
  }, [isInstructor, load])

  async function create(e) {
    e.preventDefault()
    setError('')
    if (!title.trim()) return setError('Give the session a name.')
    setBusy(true)
    try {
      const { session } = await api('/instructor/sessions', { method: 'POST', body: { title, mode } })
      router.push(`/instructor/${session.id}`)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  if (loading || !profile) {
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
            <p className="muted">Your account is a student account.</p>
            <Link className="btn" href="/class">Go to your class</Link>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap stack-lg">
        <form className="card stack" onSubmit={create}>
          <h1 className="card-title">New session</h1>
          <p className="muted">A session is a set of questions. You can run it for one section, then run it again for another, and every score is kept.</p>
          <div className="field">
            <label htmlFor="title">Name</label>
            <input id="title" className="input" placeholder="Week 5: Accruals" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <fieldset className="fieldset">
            <legend>Type</legend>
            <div className="mode-picker">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={mode === m.id}
                  className={`mode-option ${mode === m.id ? 'mode-selected' : ''}`}
                  onClick={() => setMode(m.id)}
                >
                  <strong>{m.name}</strong>
                  <span>{m.blurb}</span>
                </button>
              ))}
            </div>
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <div>
            <button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create session'}</button>
          </div>
        </form>

        <section className="stack">
          <div className="row spread row-wrap">
            <h2 className="section-title">Your sessions</h2>
            <Link className="btn btn-secondary btn-small" href="/instructor/settings">Defaults and sections</Link>
          </div>
          {sessions === null ? (
            <p className="muted">Loading…</p>
          ) : sessions.length === 0 ? (
            <p className="muted">No sessions yet. Create one above.</p>
          ) : (
            <ul className="session-list">
              {sessions.map((s) => {
                const live = s.runs.find((r) => r.status === 'live')
                return (
                  <li key={s.id} className="session-item">
                    <div className="grow stack" style={{ gap: 6 }}>
                      <span className="row row-wrap" style={{ gap: 8 }}>
                        <span className="session-name">{s.title}</span>
                        {s.mode === 'quiz' && <span className="chip chip-quiz">Quiz</span>}
                        {live && <span className="chip chip-live">Live: {live.section_name}</span>}
                      </span>
                      <span className="muted small">
                        {s.question_count} {s.question_count === 1 ? 'question' : 'questions'}
                        {s.runs.length > 0 && <>. Run for {[...new Set(s.runs.map((r) => r.section_name))].join(', ')}</>}
                        {' '}({dateLabel(s.created_at)})
                      </span>
                    </div>
                    <div className="row row-wrap">
                      {live && <Link className="btn btn-small" href={`/instructor/runs/${live.id}`}>Control panel</Link>}
                      <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}`}>Open</Link>
                      <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}/grades`}>Grades</Link>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </main>
    </>
  )
}
