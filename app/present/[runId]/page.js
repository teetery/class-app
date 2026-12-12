'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { QRCodeSVG } from 'qrcode.react'
import Countdown from '@/components/Countdown'
import SimKey from '@/components/sim/SimKey'
import SimProblem from '@/components/sim/SimProblem'
import { api } from '@/lib/api'
import { nextStep, projectorShows, stepRequest } from '@/lib/classFlow'
import { KIND_LABELS, formatKey, formatNumber, isSim, matchesKey, percent, pointsLabel } from '@/lib/format'
import Prompt from '@/components/Prompt'
import { ReactionLayer } from '@/components/Reactions'
import { useLive } from '@/lib/useLive'
import { useNextStepKeys } from '@/lib/useNextStepKeys'
import { useProfile } from '@/lib/useProfile'
import { useServerClock } from '@/lib/useCountdown'

export default function PresentPage() {
  const { runId } = useParams()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'
  const clock = useServerClock()

  const [data, setData] = useState(null)
  const [origin, setOrigin] = useState('')
  const [code, setCode] = useState(null)
  const [rotatedAt, setRotatedAt] = useState(0)
  const [now, setNow] = useState(0)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const load = useCallback(async () => {
    const d = await api(`/instructor/runs/${runId}/present`)
    clock.sync(d.now)
    setData(d)
  }, [runId, clock])

  const reactions = useRef(null)
  useLive(load, { channels: [`run:${runId}`], enabled: isInstructor, pollMs: 5000, onReaction: (list) => reactions.current?.burst(list) })

  // While attendance is open, make a new code on the schedule the instructor chose.
  const attendanceOpen = Boolean(data?.run.attendance_open)
  const rotateMs = (data?.attendance_window?.rotate_seconds ?? 20) * 1000
  useEffect(() => {
    if (!isInstructor || !attendanceOpen) return undefined
    let stopped = false

    const rotate = async () => {
      try {
        const { code: fresh } = await api(`/instructor/runs/${runId}/attendance-code`, { method: 'POST' })
        if (!stopped && fresh) {
          setCode(fresh)
          setRotatedAt(Date.now())
          setNow(Date.now())
        }
      } catch (err) {
        console.error(err)
      }
    }

    rotate()
    const timer = setInterval(rotate, rotateMs)
    const tick = setInterval(() => setNow(Date.now()), 250)
    const onVisible = () => {
      if (document.visibilityState === 'visible') rotate()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearInterval(timer)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isInstructor, attendanceOpen, runId, rotateMs])

  const act = async (fn) => {
    document.activeElement?.blur?.() // so Space keeps meaning "next step"
    try {
      await fn()
    } catch (err) {
      console.error(err)
    }
    await load()
  }
  const patchQ = (qid, body) => api(`/instructor/runs/${runId}/questions/${qid}`, { method: 'PATCH', body })
  const goFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen?.()
  }
  // Space or the right arrow does the next step, like advancing slides; F goes full screen.
  useNextStepKeys({
    enabled: isInstructor,
    step: data ? nextStep(data.run, data.questions) : null,
    runId,
    onDone: load,
    onFullscreen: goFullscreen,
  })

  if (loading || !profile) return <div className="stage"><p className="stage-note">Loading…</p></div>
  if (!isInstructor) {
    return (
      <div className="stage">
        <div className="stage-note">
          <p>This screen is for instructors.</p>
          <Link className="btn" href="/">Back</Link>
        </div>
      </div>
    )
  }
  if (!data) return <div className="stage"><p className="stage-note">Loading…</p></div>

  const { run, questions, summary, focus } = data
  const isQuiz = run.mode === 'quiz'
  const joinUrl = origin ? `${origin}/class` : ''
  const host = origin ? origin.replace(/^https?:\/\//, '') : ''
  const focusQ = focus ? questions.find((q) => q.id === focus.id) : null
  const open = questions.filter((q) => q.status === 'open')
  const asked = questions.some((q) => q.status !== 'pending')

  // "37 of 120": checked-in students if attendance is being taken, otherwise the section's roster
  const denominator = summary.attendance > 0 ? summary.attendance : summary.enrolled
  const denomLabel = summary.attendance > 0 ? 'checked in' : 'in this section'

  const remaining = Math.min(1, Math.max(0, 1 - (now - rotatedAt) / rotateMs))
  const shownCode = code ? `${code.slice(0, 3)} ${code.slice(3)}` : '--- ---'

  const screen = projectorShows(run, questions)

  let body
  if (screen === 'attendance') {
    body = (
      <div className="stage-split">
        <div>
          <h1 className="stage-heading">Check in</h1>
          <ol className="stage-steps">
            <li>Scan the code or go to {host || 'the class site'}</li>
            <li>Open <strong>{run.title}</strong></li>
            <li>Type the 6-digit code shown here</li>
          </ol>
          {joinUrl && (
            <div className="qr-box">
              <QRCodeSVG value={joinUrl} size={220} level="M" />
            </div>
          )}
        </div>
        <div className="stage-center">
          <div className="big-code" aria-label={`Attendance code ${code || ''}`}>{shownCode}</div>
          <div className="code-timer" aria-hidden="true">
            <div className="code-timer-fill" style={{ width: `${remaining * 100}%` }} />
          </div>
          <p className="stage-lede">A new code every {rotateMs / 1000} seconds</p>
          <p className="stage-count">
            <span className="mono">{summary.attendance}</span>
            {summary.enrolled > 0 && <span className="muted"> / <span className="mono">{summary.enrolled}</span></span>} checked in
          </p>
        </div>
      </div>
    )
  } else if (focusQ) {
    body = (
      <QuestionStage
        q={focusQ}
        index={questions.findIndex((q) => q.id === focusQ.id)}
        total={questions.length}
        focus={focus}
        clock={clock}
        denominator={denominator}
        denomLabel={denomLabel}
      />
    )
  } else if (isQuiz && asked) {
    const first = open[0]
    body = (
      <div className="stage-split">
        <div className="stack-lg">
          <div>
            <p className="stage-meta"><span>Quiz</span><span>{run.section.name}</span></p>
            <h1 className="stage-heading">{run.title}</h1>
          </div>
          {first ? (
            <Countdown closesAt={first.closes_at} clock={clock} startedAt={first.opened_at ? Date.parse(first.opened_at) : undefined} size="big" />
          ) : (
            <p className="stage-lede">The quiz is closed.</p>
          )}
        </div>
        <div className="stack-lg">
          <div className="count-panel">
            <span className="count-number">
              {summary.students_answered}
              {denominator >= summary.students_answered && denominator > 0 && <span className="count-of"> / {denominator}</span>}
            </span>
            <span className="count-caption">{denominator > 0 ? `students submitted · ${denominator} ${denomLabel}` : 'students submitted'}</span>
          </div>
          <ol className="quiz-list" aria-label="Questions">
            {questions.map((q, i) => (
              <li key={q.id} className="quiz-item">
                <span className="mono">Q{i + 1}</span>
                <span>{q.prompt}</span>
                <span className="mono">{q.answered}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    )
  } else {
    body = (
      <div className="stage-split">
        <div>
          <p className="stage-meta"><span>{run.section.name}</span>{isQuiz && <span>Quiz</span>}</p>
          <h1 className="stage-heading">{run.title}</h1>
          <p className="stage-lede">
            Open {host || 'the class site'} on your phone or laptop. Your class appears automatically{isQuiz ? ', and the quiz starts when your instructor says so.' : '.'}
          </p>
        </div>
        <div className="stage-center">
          {joinUrl && (
            <div className="qr-box qr-large">
              <QRCodeSVG value={joinUrl} size={340} level="M" />
            </div>
          )}
        </div>
      </div>
    )
  }

  const showControls = run.status === 'live'
  return (
    <div className="stage">
      <ReactionLayer ref={reactions} />
      <div className="stage-body">{body}</div>

      <footer className="stage-foot">
        {attendanceOpen && screen === 'question' ? (
          <span className="foot-code">
            Check in at {host}: <strong className="mono">{shownCode}</strong>
          </span>
        ) : (
          <span>{host}</span>
        )}
        <span>{run.section.name}</span>
      </footer>

      {showControls && (
        <div className="ctl-bar" role="toolbar" aria-label="Presenter controls">
          {!isQuiz && nextStep(run, questions) && nextStep(run, questions).kind !== 'end' && (
            <button className="btn btn-small" onClick={() => {
              const r = stepRequest(nextStep(run, questions), runId)
              act(() => api(r.path, { method: r.method, body: r.body }))
            }}>{nextStep(run, questions).label} (Space)</button>
          )}
          {!isQuiz && focusQ?.status === 'open' && (
            <>
              <button className="btn btn-small" onClick={() => act(() => api(`/instructor/runs/${runId}/close`, { method: 'POST', body: { question_ids: [focusQ.id] } }))}>Close now</button>
              {focusQ.closes_at != null && (
                <button className="btn btn-secondary btn-small" onClick={() => act(() => patchQ(focusQ.id, { extend_seconds: 30 }))}>Add 30 seconds</button>
              )}
            </>
          )}
          {isQuiz && open.length > 0 && (
            <button className="btn btn-small" onClick={() => act(() => api(`/instructor/runs/${runId}/close`, { method: 'POST', body: {} }))}>End quiz now</button>
          )}
          {focusQ && focusQ.status !== 'pending' && (
            <button className="btn btn-secondary btn-small" onClick={() => act(() => patchQ(focusQ.id, { show_results: !focusQ.show_results }))}>
              {focusQ.show_results ? 'Hide results chart' : 'Show results chart'}
            </button>
          )}
          {focusQ?.status === 'closed' && focusQ.has_key && (
            <button className="btn btn-secondary btn-small" onClick={() => act(() => patchQ(focusQ.id, { reveal: !focusQ.reveal }))}>
              {focusQ.reveal ? 'Hide answer' : 'Show answer'}
            </button>
          )}
          {attendanceOpen && screen !== 'attendance' && (
            <button className="btn btn-secondary btn-small" onClick={() => act(() => api(`/instructor/runs/${runId}`, { method: 'PATCH', body: { show_attendance: true } }))}>Show check-in code</button>
          )}
          <button className="btn btn-secondary btn-small" onClick={() => act(() => api(`/instructor/runs/${runId}`, { method: 'PATCH', body: { attendance_open: !attendanceOpen } }))}>
            {attendanceOpen ? 'Close attendance' : 'Show attendance code'}
          </button>
          <button className="btn btn-secondary btn-small" onClick={goFullscreen}>Full screen</button>
          <Link className="btn btn-quiet btn-small" href={`/instructor/runs/${runId}`}>Control panel</Link>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

const LETTERS = 'ABCDEFGH'

function QuestionStage({ q, index, total, focus, clock, denominator, denomLabel }) {
  const results = focus.results // null until the instructor chooses to show the chart
  const keyData = focus.key // null until the answer is revealed
  const open = q.status === 'open'
  const revealed = Boolean(keyData)
  const answered = q.answered
  const sim = isSim(q)
  const simQ = { ...q, sim: focus.sim }
  // everyone has different numbers, so for these we count how many got it all, some, or none of it
  const byCredit = Boolean(results && 'full' in results)

  let rows = []
  if (q.kind === 'mc') {
    rows = q.choices.map((label, i) => ({
      key: i,
      mark: LETTERS[i],
      label,
      n: results ? Number(results.by_choice?.[String(i)] || 0) : 0,
      isCorrect: revealed ? keyData.index === i : false,
    }))
  } else if (results && !byCredit) {
    rows = (results.top || []).map((t, i) => ({
      key: i,
      mark: null,
      label: q.kind === 'numeric' ? formatNumber(t.answer) : t.answer,
      n: Number(t.n),
      isCorrect: revealed ? matchesKey(q, keyData, t.answer) : false,
    }))
  }
  const max = rows.reduce((m, r) => Math.max(m, r.n), 0)
  const total_ = results?.total || 0
  const creditRows = byCredit
    ? [
        { label: 'Fully correct', n: results.full, good: true },
        { label: 'Partly correct', n: results.partial },
        { label: 'No credit', n: results.none },
      ]
    : []
  const creditMax = creditRows.reduce((m, r) => Math.max(m, r.n), 0)

  return (
    <div className="stage-split">
      <div className="stack-lg">
        <div>
          <p className="stage-meta">
            <span>Question {index + 1} of {total}</span>
            <span>{KIND_LABELS[q.kind]}</span>
            <span>{pointsLabel(q)}</span>
          </p>
          {focus.background && (
            <section className="scenario-card stage-scenario">
              <h2 className="scenario-title">{q.scenario_title}</h2>
              <p className="scenario-text">{focus.background}</p>
            </section>
          )}
          <Prompt text={q.prompt} image={q.image} as="h1" className="stage-prompt" />
        </div>

        {sim && focus.sim && (
          <div className="stage-sim">
            {revealed ? (
              <>
                <p className="stage-answer">Answer, using these example numbers</p>
                <SimKey q={simQ} answerKey={keyData} />
              </>
            ) : (
              <SimProblem q={simQ} />
            )}
            <p className="stage-fine">Every student has different numbers. This is one example.</p>
          </div>
        )}

        {revealed && !sim && (
          <p className="stage-answer">
            Answer: <strong>{formatKey(q, keyData)}</strong>
          </p>
        )}
        {revealed && focus.explanation && <p className="stage-explain">{focus.explanation}</p>}
      </div>

      <div className="stack-lg">
        {open && q.closes_at != null && (
          <Countdown closesAt={q.closes_at} clock={clock} startedAt={q.opened_at ? Date.parse(q.opened_at) : undefined} size="big" />
        )}

        {/* Only the count, never which answers. The chart below appears when the instructor asks for it. */}
        <div className="count-panel">
          <span className="count-number">
            {answered}
            {denominator >= answered && denominator > 0 && <span className="count-of"> / {denominator}</span>}
          </span>
          <span className="count-caption">
            {open ? 'answered so far' : 'answered'}
            {denominator > 0 ? ` · ${denominator} ${denomLabel}` : ''}
          </span>
        </div>

        {q.kind === 'mc' && (
          <div className="stage-choices">
            {rows.map((r) => (
              <div key={r.key} className={`tally-row ${r.isCorrect ? 'tally-correct' : ''} ${revealed && !r.isCorrect ? 'tally-dim' : ''}`}>
                <span className="tally-mark">{r.mark}</span>
                <span className="tally-label">{r.label}</span>
                {results && (
                  <>
                    <span className="tally-count">
                      {r.n}
                      <span className="tally-pct"> {percent(r.n, total_)}%</span>
                    </span>
                    <span className="tally-bar" aria-hidden="true">
                      <span className="tally-fill" style={{ width: `${max ? (r.n / max) * 100 : 0}%` }} />
                    </span>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {q.kind !== 'mc' && results && !byCredit && (
          <div>
            <p className="tally-caption">Most common answers</p>
            <div className="stage-choices">
              {rows.length === 0 && <p className="tally-empty">No answers.</p>}
              {rows.map((r) => (
                <div key={r.key} className={`tally-row ${r.isCorrect ? 'tally-correct' : ''} ${revealed && !r.isCorrect ? 'tally-dim' : ''}`}>
                  <span className="tally-mark" />
                  <span className="tally-label">{r.label}</span>
                  <span className="tally-count">
                    {r.n}
                    <span className="tally-pct"> {percent(r.n, total_)}%</span>
                  </span>
                  <span className="tally-bar" aria-hidden="true">
                    <span className="tally-fill" style={{ width: `${max ? (r.n / max) * 100 : 0}%` }} />
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {byCredit && (
          <div className="stage-choices">
            {creditRows.map((r) => (
              <div key={r.label} className={`tally-row ${r.good && revealed ? 'tally-correct' : ''}`}>
                <span className="tally-mark" />
                <span className="tally-label">{r.label}</span>
                <span className="tally-count">
                  {r.n}
                  <span className="tally-pct"> {percent(r.n, total_)}%</span>
                </span>
                <span className="tally-bar" aria-hidden="true">
                  <span className="tally-fill" style={{ width: `${creditMax ? (r.n / creditMax) * 100 : 0}%` }} />
                </span>
              </div>
            ))}
          </div>
        )}

        {results && (
          <div className="tally-total">
            <span>Answers</span>
            <span className="mono">{total_}</span>
          </div>
        )}
        {results && byCredit && total_ > 0 && (
          <p className="stage-score">
            Average credit <span className="mono">{Math.round(results.avg * 100)}%</span>
          </p>
        )}
        {revealed && results && !byCredit && total_ > 0 && (
          <p className="stage-score">
            <span className="mono">{percent(results.correct, total_)}%</span> answered correctly
          </p>
        )}
      </div>
    </div>
  )
}
