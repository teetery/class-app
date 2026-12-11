'use client'

import { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import Countdown from '@/components/Countdown'
import NowCard from '@/components/NowCard'
import { api } from '@/lib/api'
import { answeredLine, nextStep, stepRequest } from '@/lib/classFlow'
import { KIND_LABELS, formatKey, pointsLabel } from '@/lib/format'
import { useLive } from '@/lib/useLive'
import { useNextStepKeys } from '@/lib/useNextStepKeys'
import { useProfile } from '@/lib/useProfile'
import { useServerClock } from '@/lib/useCountdown'

export default function RunControl() {
  const { runId } = useParams()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'
  const clock = useServerClock()

  const [data, setData] = useState(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  const [minutes, setMinutes] = useState('')

  const load = useCallback(async () => {
    try {
      const d = await api(`/instructor/runs/${runId}`)
      clock.sync(d.now)
      setData(d)
    } catch (err) {
      if (err.status === 404) setMissing(true)
      else throw err
    }
  }, [runId, clock])

  useLive(load, { channels: [`run:${runId}`], enabled: isInstructor, pollMs: 5000 })

  // Every button goes through here: run it, show any error, refresh.
  async function act(fn) {
    setError('')
    document.activeElement?.blur?.() // so the Space key still means "next step" afterwards
    try {
      await fn()
    } catch (err) {
      setError(err.message)
    }
    await load()
  }
  const patchRun = (body) => api(`/instructor/runs/${runId}`, { method: 'PATCH', body })
  const patchQ = (qid, body) => api(`/instructor/runs/${runId}/questions/${qid}`, { method: 'PATCH', body })
  const post = (path, body = {}) => api(`/instructor/runs/${runId}/${path}`, { method: 'POST', body })

  useNextStepKeys({
    enabled: isInstructor,
    step: data ? nextStep(data.run, data.questions) : null,
    runId,
    onDone: load,
  })

  if (loading || !profile) {
    return (
      <>
        <TopBar />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }
  if (!isInstructor || missing) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">{missing ? 'Class not found' : 'Instructors only'}</h1>
            <Link className="btn" href={isInstructor ? '/instructor' : '/class'}>Back</Link>
          </div>
        </main>
      </>
    )
  }
  if (!data) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }

  const { run, questions, summary, settings } = data
  const live = run.status === 'live'
  const isQuiz = run.mode === 'quiz'
  const open = questions.filter((q) => q.status === 'open')
  const anyAsked = questions.some((q) => q.status !== 'pending')
  const denominator = summary.attendance > 0 ? summary.attendance : summary.enrolled
  const denomLabel = summary.attendance > 0 ? 'checked in' : 'in this section'

  const quizDefaultSeconds = questions.reduce((s, q) => s + (q.timer_seconds ?? settings.default_timer_seconds), 0)
  const quizDefaultMinutes = Math.round((quizDefaultSeconds / 60) * 10) / 10

  async function endClass() {
    if (!window.confirm('End this class? Open questions will close and attendance will stop.')) return
    await act(() => patchRun({ status: 'ended' }))
  }

  async function startQuiz() {
    let seconds
    if (minutes.trim() !== '') {
      const m = Number(minutes)
      if (!Number.isFinite(m) || m < 0) return setError('Enter the quiz time in minutes (0 for no limit).')
      seconds = Math.round(m * 60)
    }
    await act(() => post('open', seconds === undefined ? {} : { seconds }))
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap stack-lg">
        <header className="control-head">
          <div className="grow stack" style={{ gap: 8 }}>
            <div className="row row-wrap" style={{ gap: 8 }}>
              <span className={`chip ${live ? 'chip-live' : 'chip-ended'}`}>{live ? 'Live' : 'Ended'}</span>
              {isQuiz && <span className="chip chip-quiz">Quiz</span>}
              <strong>{run.section.name}</strong>
            </div>
            <h1 className="page-title">{run.title}</h1>
          </div>
          <div className="row row-wrap">
            <a className="btn" href={`/present/${run.id}`} target="_blank" rel="noopener noreferrer">Open projector view</a>
            <Link className="btn btn-secondary" href={`/instructor/${run.session_id}`}>Edit questions</Link>
            <Link className="btn btn-secondary" href={`/instructor/${run.session_id}/grades`}>Grades</Link>
          </div>
        </header>

        {error && <p className="error" role="alert">{error}</p>}

        {live && !isQuiz && (
          <NowCard
            run={run}
            questions={questions}
            summary={summary}
            clock={clock}
            onStep={(step) => act(() => { const r = stepRequest(step, runId); return api(r.path, { method: r.method, body: r.body }) })}
            onExtend={(qid) => act(() => patchQ(qid, { extend_seconds: 30 }))}
            onShowCode={() => act(() => patchRun({ show_attendance: true }))}
            onEnd={endClass}
          />
        )}

        <section className="card-compact">
          <div className="row spread row-wrap">
            <p>
              <strong>Attendance</strong>{' '}
              <span className="muted">
                <span className="progress-count">{summary.attendance}</span>
                {summary.enrolled > 0 && <> of <span className="progress-count">{summary.enrolled}</span></>} checked in
                {run.attendance_open && <> · code changes every {settings.attendance_rotate_seconds} seconds</>}
              </span>
            </p>
            {live && (
              <button className={run.attendance_open ? 'btn btn-secondary btn-small' : 'btn btn-small'} onClick={() => act(() => patchRun({ attendance_open: !run.attendance_open }))}>
                {run.attendance_open ? 'Close attendance' : 'Open attendance'}
              </button>
            )}
          </div>
          {run.attendance_open && <p className="hint">The code is on the projector window. Keep that window open and visible; if it stops refreshing, the code stops working within seconds.</p>}
        </section>

        {isQuiz && live && (
          <section className="card stack">
            <h2 className="card-title">Quiz</h2>
            {open.length === 0 ? (
              <>
                <p className="muted">
                  {anyAsked ? 'The quiz is closed. You can start it again, or review the answers below.' : 'Students see every question at once and share one timer.'}
                </p>
                <div className="row row-wrap">
                  <div className="field">
                    <label htmlFor="minutes">Time for the whole quiz (minutes)</label>
                    <input id="minutes" className="input input-short" inputMode="decimal" placeholder={String(quizDefaultMinutes)} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                  </div>
                  <button className="btn align-end" disabled={questions.length === 0} onClick={startQuiz}>
                    {anyAsked ? 'Start the quiz again' : 'Start the quiz'}
                  </button>
                </div>
                <p className="hint">Leave it blank for {quizDefaultMinutes} minutes (each question’s time limit added together). Enter 0 for no limit.</p>
              </>
            ) : (
              <>
                <Countdown
                  closesAt={open[0].closes_at}
                  clock={clock}
                  startedAt={open[0].opened_at ? Date.parse(open[0].opened_at) : undefined}
                />
                {open[0].closes_at == null && <p className="muted">No time limit.</p>}
                <p className="muted">
                  <span className="progress-count">{summary.students_answered}</span> {summary.students_answered === 1 ? 'student has' : 'students have'} submitted answers
                  {denominator > 0 && <> of <span className="progress-count">{denominator}</span> {denomLabel}</>}.
                </p>
                <div className="row row-wrap">
                  {open[0].closes_at != null && (
                    <button className="btn btn-secondary" onClick={() => act(() => patchQ(open[0].id, { extend_seconds: 60 }))}>Add 1 minute</button>
                  )}
                  <button className="btn" onClick={() => act(() => post('close'))}>End the quiz now</button>
                </div>
              </>
            )}
            {open.length === 0 && anyAsked && (
              <div className="row row-wrap">
                <button className="btn btn-secondary" onClick={() => act(() => api(`/instructor/runs/${runId}/reveal`, { method: 'PATCH', body: { reveal: !questions.every((q) => q.reveal) } }))}>
                  {questions.every((q) => q.reveal) ? 'Hide all answers from students' : 'Show every answer to students'}
                </button>
              </div>
            )}
          </section>
        )}

        <section className="stack">
          <h2 className="section-title">Questions</h2>
          <ol className="qlist">
            {questions.map((q, i) => {
              const onProjector = run.focus_question_id === q.id
              const answered = summary.counts[q.id] || 0
              return (
                <li key={q.id} className={`qrow ${q.status === 'open' ? 'qrow-open' : ''}`}>
                  <div className="qrow-head">
                    <span className="qrow-num">Q{i + 1}</span>
                    <p className="qrow-prompt">{q.prompt}</p>
                    <span className={`chip chip-${q.status}`}>{q.status === 'pending' ? 'Not asked' : q.status === 'open' ? 'Open' : 'Closed'}</span>
                  </div>
                  <p className="muted small qrow-meta">
                    {q.scenario_title && <><span className="chip chip-pending">{q.scenario_title}</span>{' '}</>}
                    {KIND_LABELS[q.kind]}. {pointsLabel(q)}.
                    {q.status !== 'pending' && <> {answeredLine(answered, denominator, denomLabel)}.</>}
                    {onProjector && <> <span className="chip chip-quiz">On projector</span></>}
                  </p>
                  <p className="key-line qrow-meta small">
                    {q.correct ? <>Answer: <strong>{formatKey(q, q.correct)}</strong></> : <span className="muted">No right answer</span>}
                    {q.status === 'closed' && q.reveal && <span className="muted"> Shown to students.</span>}
                  </p>
                  {q.status === 'open' && !isQuiz && q.closes_at != null && (
                    <div className="qrow-meta">
                      <Countdown closesAt={q.closes_at} clock={clock} startedAt={q.opened_at ? Date.parse(q.opened_at) : undefined} size="small" />
                    </div>
                  )}

                  {live && (
                    <div className="row row-wrap qrow-actions">
                      {!isQuiz && q.status === 'pending' && (
                        <button className="btn btn-small" onClick={() => act(() => post('open', { question_ids: [q.id] }))}>Ask now</button>
                      )}
                      {!isQuiz && q.status === 'open' && (
                        <>
                          <button className="btn btn-small" onClick={() => act(() => post('close', { question_ids: [q.id] }))}>Close now</button>
                          {q.closes_at != null && (
                            <button className="btn btn-secondary btn-small" onClick={() => act(() => patchQ(q.id, { extend_seconds: 30 }))}>Add 30 seconds</button>
                          )}
                        </>
                      )}
                      {!isQuiz && q.status === 'closed' && (
                        <button className="btn btn-secondary btn-small" onClick={() => act(() => post('open', { question_ids: [q.id] }))}>Ask again</button>
                      )}
                      {q.status !== 'pending' && (
                        <button className="btn btn-secondary btn-small" disabled={onProjector} onClick={() => act(() => patchRun({ focus_question_id: q.id }))}>
                          {onProjector ? 'On the projector' : 'Show on projector'}
                        </button>
                      )}
                      {q.status !== 'pending' && (
                        <button className="btn btn-secondary btn-small" onClick={() => act(() => patchQ(q.id, { show_results: !q.show_results }))}>
                          {q.show_results ? 'Hide results chart' : 'Show results chart'}
                        </button>
                      )}
                      {q.status === 'closed' && q.correct && (
                        <button className="btn btn-secondary btn-small" onClick={() => act(() => patchQ(q.id, { reveal: !q.reveal }))}>
                          {q.reveal ? 'Hide answer' : 'Show answer'}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </section>

        {live && (
          <div>
            <button className="btn btn-quiet btn-danger-text" onClick={endClass}>End class</button>
          </div>
        )}
      </main>
    </>
  )
}
