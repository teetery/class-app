'use client'

import { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import AddQuestionForm from '@/components/AddQuestionForm'
import QuestionRow from '@/components/QuestionRow'
import { api } from '@/lib/api'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'

export default function ControlPanel() {
  const { id } = useParams()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'

  const [session, setSession] = useState(null)
  const [questions, setQuestions] = useState([])
  const [summary, setSummary] = useState({ attendance: 0, counts: {} })
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    try {
      const d = await api(`/instructor/sessions/${id}`)
      setSession(d.session)
      setQuestions(d.questions)
      setSummary(d.summary)
    } catch (err) {
      if (err.status === 404) setSession(null)
      else throw err
    }
    setLoaded(true)
  }, [id])

  useLive(load, { sessionId: id, enabled: isInstructor, pollMs: 5000 })

  async function updateSession(patch) {
    setError('')
    try {
      await api(`/instructor/sessions/${id}`, { method: 'PATCH', body: patch })
    } catch (err) {
      setError(err.message)
    }
    await load()
  }

  async function endSession() {
    if (!window.confirm('End this session? Open questions will close and attendance will stop.')) return
    await updateSession({ status: 'ended' })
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
            <Link className="btn" href="/join">Go to student view</Link>
          </div>
        </main>
      </>
    )
  }

  if (loaded && !session) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">Session not found</h1>
            <Link className="btn" href="/instructor">Back to sessions</Link>
          </div>
        </main>
      </>
    )
  }

  if (!session) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }

  const live = session.status === 'live'

  return (
    <>
      <TopBar profile={profile}>
        <Link className="btn btn-quiet btn-small" href="/instructor">All sessions</Link>
      </TopBar>

      <main className="wrap stack-lg">
        <header className="control-head">
          <div className="grow">
            <h1 className="page-title">{session.title}</h1>
            <p className="muted">
              Students join with class code <span className="code-tag">{session.join_code}</span>
              {!live && ', this session has ended'}
            </p>
          </div>
          <div className="row row-wrap">
            <a
              className="btn"
              href={`/present/${session.id}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open projector view
            </a>
            <Link className="btn btn-secondary" href={`/instructor/${session.id}/grades`}>
              Grades
            </Link>
          </div>
        </header>

        {error && <p className="error" role="alert">{error}</p>}

        <section className="card stack">
          <div className="row spread row-wrap">
            <div>
              <h2 className="card-title">Attendance</h2>
              <p className="muted">
                {summary.attendance} {summary.attendance === 1 ? 'student' : 'students'} checked in
              </p>
            </div>
            {live && (
              <button
                className={session.attendance_open ? 'btn btn-secondary' : 'btn'}
                onClick={() => updateSession({ attendance_open: !session.attendance_open })}
              >
                {session.attendance_open ? 'Close attendance' : 'Open attendance'}
              </button>
            )}
          </div>
          {session.attendance_open && (
            <p className="notice">
              The code appears on the projector view. Keep that tab visible: the code stops working if the
              tab sits in the background for more than a minute.
            </p>
          )}
        </section>

        <div className="grid-2">
          <section className="stack">
            <h2 className="section-title">Questions</h2>
            {questions.length === 0 ? (
              <p className="muted">No questions yet. Add one to get started.</p>
            ) : (
              <ol className="qlist">
                {questions.map((q, i) => (
                  <QuestionRow
                    key={q.id}
                    q={q}
                    index={i}
                    correct={q.correct}
                    count={summary.counts?.[q.id] || 0}
                    onChange={load}
                  />
                ))}
              </ol>
            )}
            {live && (
              <div>
                <button className="btn btn-quiet btn-danger-text" onClick={endSession}>
                  End session
                </button>
              </div>
            )}
          </section>

          <aside className="sticky-col">
            <AddQuestionForm sessionId={session.id} onAdded={load} />
          </aside>
        </div>
      </main>
    </>
  )
}
