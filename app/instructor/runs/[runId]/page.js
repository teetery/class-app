'use client'

import { useCallback, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { QRCodeSVG } from 'qrcode.react'
import TopBar from '@/components/TopBar'
import Countdown from '@/components/Countdown'
import Icon from '@/components/Icon'
import NowCard from '@/components/NowCard'
import VibePanel from '@/components/VibePanel'
import { ReactionLayer } from '@/components/Reactions'
import { InstructorWall } from '@/components/Wall'
import { api } from '@/lib/api'
import { nextStep, stepRequest } from '@/lib/classFlow'
import { KIND_LABELS, formatKey } from '@/lib/format'
import { kindIcon } from '@/lib/kindIcons'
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
  const [stage, setStage] = useState(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  const [minutes, setMinutes] = useState('')

  // two views of the same class: the controls and the list, and the live results of the question in play
  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([api(`/instructor/runs/${runId}`), api(`/instructor/runs/${runId}/stage`)])
      clock.sync(d.now)
      setData(d)
      setStage(s)
    } catch (err) {
      if (err.status === 404) setMissing(true)
      else throw err
    }
  }, [runId, clock])

  const reactions = useRef(null)
  useLive(load, { channels: [`run:${runId}`], enabled: isInstructor, pollMs: 5000, onReaction: (list) => reactions.current?.burst(list) })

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
  // answers in for the question being asked now (or the one on screen)
  const nowQ = open[open.length - 1] || questions.find((q) => q.id === run.focus_question_id)
  const answersIn = nowQ ? summary.counts[nowQ.id] || 0 : 0
  // the class site: the page students open (class.pittaccounting.com in production)
  const siteUrl = typeof window !== 'undefined' ? window.location.origin : ''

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
      <main className="wrap stack-lg control">
        <header className="control-bar">
          <div className="control-left">
            <div className="control-id">
              <span className={`chip ${live ? 'chip-live' : 'chip-ended'}`}>{live ? 'Live' : 'Ended'}</span>
              {isQuiz && <span className="chip chip-quiz">Quiz</span>}
              <span className="muted">{run.section.name}</span>
            </div>
            <h1 className="control-session">{run.title}</h1>
            <div className="control-tools">
              <a className="btn btn-secondary btn-small btn-icon" href={`/present/${run.id}`} target="_blank" rel="noopener noreferrer" title="Projector view" aria-label="Projector view">
                <Icon name="expand" />
              </a>
              <Link className="btn btn-secondary btn-small btn-icon" href={`/instructor/${run.session_id}`} title="Edit questions" aria-label="Edit questions">
                <Icon name="pen" />
              </Link>
              <Link className="btn btn-secondary btn-small btn-icon" href={`/instructor/${run.session_id}/grades`} title="Grades" aria-label="Grades">
                <Icon name="table-list" />
              </Link>
            </div>
          </div>
          <div className="control-right">
            <span className="control-stat" title="Students here">
              <Icon name="users" label="Students here" /> <strong>{summary.attendance > 0 ? summary.attendance : summary.students_answered}</strong>
            </span>
            <span className="control-stat" title="Answers in for this question">
              <Icon name="check" label="Answers in" /> <strong>{answersIn}</strong>
            </span>
            <span className="control-qr" title="Scan to open the class site">
              <QRCodeSVG value={siteUrl} size={76} marginSize={0} />
            </span>
          </div>
        </header>

        {error && <p className="error" role="alert">{error}</p>}

        {live && !isQuiz && (
          <NowCard
            run={run}
            questions={questions}
            summary={summary}
            clock={clock}
            stage={stage}
            onStep={(step) => act(() => { const r = stepRequest(step, runId); return api(r.path, { method: r.method, body: r.body }) })}
            onExtend={(qid) => act(() => patchQ(qid, { extend_seconds: 30 }))}
            onAskAgain={(qid) => act(() => post('open', { question_ids: [qid] }))}
            onToggleProjector={(q) => act(() => patchQ(q.id, { show_results: !q.show_results }))}
            onShowCode={() => act(() => patchRun({ show_attendance: true }))}
            onEnd={endClass}
            onHideResponse={(id, hidden) => act(() => api(`/instructor/runs/${runId}/responses/${id}`, { method: 'PATCH', body: { hidden } }))}
          />
        )}

        {isQuiz && live && (
          <section className="card stack">
            {open.length === 0 ? (
              <>
                <h2 className="card-title"><Icon name="list-check" /> Quiz</h2>
                <div className="row row-wrap">
                  <label className="field" htmlFor="minutes">
                    <span>Minutes</span>
                    <input id="minutes" className="input input-short" inputMode="decimal" placeholder={String(quizDefaultMinutes)} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
                  </label>
                  <button className="btn btn-big align-end" disabled={questions.length === 0} onClick={startQuiz}>
                    <Icon name="play" />
                    {anyAsked ? 'Start again' : 'Start'}
                  </button>
                  {anyAsked && (
                    <button className="btn btn-secondary align-end" onClick={() => act(() => api(`/instructor/runs/${runId}/reveal`, { method: 'PATCH', body: { reveal: !questions.every((q) => q.reveal) } }))}>
                      <Icon name={questions.every((q) => q.reveal) ? 'eye-slash' : 'circle-check'} />
                      {questions.every((q) => q.reveal) ? 'Hide answers' : 'Show answers'}
                    </button>
                  )}
                </div>
                <p className="hint">Blank = {quizDefaultMinutes} min (each question’s time added up). 0 = no limit.</p>
              </>
            ) : (
              <>
                <Countdown closesAt={open[0].closes_at} clock={clock} startedAt={open[0].opened_at ? Date.parse(open[0].opened_at) : undefined} />
                {open[0].closes_at == null && <p className="muted">No time limit.</p>}
                <p className="now-count"><Icon name="users" /> {summary.students_answered}{(summary.attendance > 0 ? summary.attendance : summary.enrolled) > 0 && `/${summary.attendance > 0 ? summary.attendance : summary.enrolled}`} submitted</p>
                <div className="row row-wrap">
                  {open[0].closes_at != null && (
                    <button className="btn btn-secondary" onClick={() => act(() => patchQ(open[0].id, { extend_seconds: 60 }))}>
                      <Icon name="clock" />+1 min
                    </button>
                  )}
                  <button className="btn btn-big" onClick={() => act(() => post('close'))}>
                    <Icon name="stop" />
                    End quiz
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        <section className="attendance-row">
          <Icon name="user-check" label="Attendance" />
          <strong className="mono">{summary.attendance}{summary.enrolled > 0 && `/${summary.enrolled}`}</strong>
          <span className="muted attendance-note">{run.attendance_open ? `code every ${settings.attendance_rotate_seconds}s, on the projector window` : 'checked in'}</span>
          {live && (
            <button className={`btn btn-small ${run.attendance_open ? 'btn-secondary' : ''}`} onClick={() => act(() => patchRun({ attendance_open: !run.attendance_open }))}>
              <Icon name={run.attendance_open ? 'xmark' : 'qrcode'} />
              {run.attendance_open ? 'Close' : 'Open'}
            </button>
          )}
        </section>

        <VibePanel vibes={data.vibes} attendance={summary.attendance} />

        {live && <InstructorWall posts={data.wall} onModerate={(id, patch) => act(() => api(`/instructor/runs/${runId}/wall/${id}`, { method: 'PATCH', body: patch }))} />}

        <section className="stack">
          <ol className="qlist2">
            {questions.map((q, i) => {
              const focused = run.focus_question_id === q.id
              const answered = summary.counts[q.id] || 0
              return (
                <li key={q.id} className={`qrow2 ${q.status === 'open' ? 'qrow2-open' : ''} ${focused ? 'qrow2-focus' : ''}`}>
                  <span className="qrow2-num">Q{i + 1}</span>
                  <Icon name={kindIcon(q)} label={KIND_LABELS[q.kind]} />
                  <span className="qrow2-prompt" title={q.prompt}>{q.prompt}</span>
                  <span className={`status-dot status-${q.status}`} role="img" aria-label={q.status === 'pending' ? 'Not asked' : q.status === 'open' ? 'Open' : 'Closed'} />
                  <span className="qrow2-n mono" title="answered">{q.status === 'pending' ? '' : answered}</span>
                  {q.correct && <span className="qrow2-key muted" title="Answer">{formatKey(q, q.correct)}</span>}
                  {live && (
                    <span className="qrow2-tools">
                      {!isQuiz && q.status !== 'open' && (
                        <button className="btn btn-quiet btn-small btn-icon" title={q.status === 'pending' ? 'Ask' : 'Ask again'} aria-label={q.status === 'pending' ? `Ask question ${i + 1}` : `Ask question ${i + 1} again`} onClick={() => act(() => post('open', { question_ids: [q.id] }))}>
                          <Icon name={q.status === 'pending' ? 'play' : 'arrow-rotate-left'} />
                        </button>
                      )}
                      {q.status !== 'pending' && (
                        <button className="btn btn-quiet btn-small btn-icon" title="View results" aria-label={`View question ${i + 1}`} aria-pressed={focused} onClick={() => act(() => patchRun({ focus_question_id: q.id }))}>
                          <Icon name="eye" />
                        </button>
                      )}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </section>

        {live && (
          <div>
            <button className="btn btn-quiet btn-danger-text" onClick={endClass}>
              <Icon name="right-from-bracket" />
              End class
            </button>
          </div>
        )}
        <ReactionLayer ref={reactions} />
      </main>
    </>
  )
}
