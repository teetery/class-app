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
  const [sections, setSections] = useState(null)
  const [sectionId, setSectionId] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [starting, setStarting] = useState(null)
  const [clash, setClash] = useState(null)

  const isInstructor = profile?.role === 'instructor'

  const load = useCallback(async () => {
    try {
      setSessions((await api('/instructor/sessions')).sessions)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    if (!isInstructor) return
    load()
    api('/sections')
      .then(({ sections: list }) => {
        setSections(list)
        // the section you taught last time, or the only one there is
        const saved = window.localStorage.getItem('pc_section')
        setSectionId(list.some((x) => x.id === saved) ? saved : list.length === 1 ? list[0].id : '')
      })
      .catch(() => setSections([]))
  }, [isInstructor, load])

  async function startClass(session) {
    setError('')
    setClash(null)
    if (!sectionId) return setError('Choose which section you’re teaching first.')
    setStarting(session.id)
    try {
      window.localStorage.setItem('pc_section', sectionId)
      const { run } = await api(`/instructor/sessions/${session.id}/runs`, { method: 'POST', body: { section_id: sectionId } })
      router.push(`/instructor/runs/${run.id}`)
    } catch (err) {
      setError(err.message)
      if (err.details?.run_id) setClash(err.details.run_id)
      setStarting(null)
    }
  }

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

  const liveClasses = (sessions || []).flatMap((x) => x.runs.filter((r) => r.status === 'live').map((r) => ({ ...r, title: x.title })))

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap stack-lg">
        {liveClasses.length > 0 && (
          <section className="live-banner" aria-label="Classes running now">
            {liveClasses.map((r) => (
              <div key={r.id} className="live-banner-row">
                <span>
                  <span className="chip chip-live">Live now</span>{' '}
                  <strong>{r.title}</strong> <span className="muted">· {r.section_name}</span>
                </span>
                <span className="row row-wrap">
                  <Link className="btn" href={`/instructor/runs/${r.id}`}>Control panel</Link>
                  <a className="btn btn-secondary" href={`/present/${r.id}`} target="_blank" rel="noopener noreferrer">Projector view</a>
                </span>
              </div>
            ))}
          </section>
        )}

        <section className="stack">
          <div className="row spread row-wrap">
            <h1 className="section-title">Your sessions</h1>
            <span className="row row-wrap">
              <button type="button" className="btn btn-small" aria-expanded={showNew || sessions?.length === 0} onClick={() => setShowNew((v) => !v)}>+ New session</button>
              <Link className="btn btn-secondary btn-small" href="/instructor/settings">Defaults and sections</Link>
            </span>
          </div>

          {(showNew || sessions?.length === 0) && (
            <form className="card stack" onSubmit={create}>
              <h2 className="card-title">New session</h2>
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
              <div>
                <button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create session'}</button>
              </div>
            </form>
          )}

          {error && (
            <p className="error" role="alert">
              {error} {clash && <Link href={`/instructor/runs/${clash}`}>Go to that class</Link>}
            </p>
          )}

          {sessions !== null && sessions.length > 0 && (
            <div className="teaching-bar">
              {sections && sections.length > 0 ? (
                <label className="row row-wrap" style={{ gap: 10 }}>
                  <strong>Teaching:</strong>
                  <select className="select" style={{ maxWidth: 360 }} aria-label="Section you are teaching" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                    <option value="">Choose a section…</option>
                    {sections.map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </select>
                </label>
              ) : sections ? (
                <p className="notice">Add your sections first, then you can start classes from here. <Link href="/instructor/settings">Add sections</Link></p>
              ) : null}
            </div>
          )}

          {sessions === null ? (
            <p className="muted">Loading…</p>
          ) : sessions.length === 0 ? (
            <p className="muted">No sessions yet. Name your first one above.</p>
          ) : (
            <ul className="session-list">
              {sessions.map((s) => {
                const live = s.runs.find((r) => r.status === 'live')
                return (
                  <li key={s.id} className="session-item">
                    <div className="grow stack" style={{ gap: 6 }}>
                      <span className="row row-wrap" style={{ gap: 8 }}>
                        <Link href={`/instructor/${s.id}`} className="session-name">{s.title}</Link>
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
                      {live ? (
                        <Link className="btn btn-small" href={`/instructor/runs/${live.id}`}>Control panel</Link>
                      ) : (
                        <button className="btn btn-small" disabled={starting === s.id || s.question_count === 0} title={s.question_count === 0 ? 'Add questions first' : undefined} onClick={() => startClass(s)}>
                          {starting === s.id ? 'Starting…' : 'Start class'}
                        </button>
                      )}
                      <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}`}>Edit</Link>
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
