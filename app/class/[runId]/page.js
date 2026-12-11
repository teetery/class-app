'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import Countdown from '@/components/Countdown'
import SimInput from '@/components/sim/SimInput'
import ConnectionBanner from '@/components/ConnectionBanner'
import SaveStatus from '@/components/SaveStatus'
import ReviewItem from '@/components/ReviewItem'
import { api } from '@/lib/api'
import { useAnswerQueue, useOnline } from '@/lib/useAnswerQueue'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'
import { useServerClock, useTick } from '@/lib/useCountdown'
import { answerFromDraft, draftFromAnswer, emptyDraft, hasInput } from '@/lib/simClient'
import { KIND_LABELS, formatNumber, isSim, parseNumeric, pointsLabel, timeLabel } from '@/lib/format'

export default function StudentRunPage() {
  const { runId } = useParams()
  const { profile } = useProfile()
  const clock = useServerClock()
  const [data, setData] = useState(null)
  const [missing, setMissing] = useState(false)
  const [forbidden, setForbidden] = useState('')
  const [trouble, setTrouble] = useState(false)
  const online = useOnline()

  const load = useCallback(async () => {
    try {
      const d = await api(`/runs/${runId}/state`)
      clock.sync(d.now)
      setData(d)
      setForbidden('')
      setTrouble(false)
    } catch (err) {
      if (err.status === 404) setMissing(true)
      else if (err.status === 403) setForbidden(err.message)
      else {
        setTrouble(err.retryable !== false)
        throw err
      }
    }
  }, [runId, clock])

  // Answers are sent through a queue that holds and retries them if the connection drops.
  const answers = useAnswerQueue(runId, profile?.id, clock, load)

  useLive(load, { channels: [`run:${runId}`], jitterMs: 1200 })

  // When a timer runs out, ask the server for the result a moment later.
  const open = data ? data.questions.filter((q) => q.status === 'open') : []
  const deadlines = open.map((q) => q.closes_at).filter(Boolean)
  const nextDeadline = deadlines.length ? Math.min(...deadlines) : null
  useEffect(() => {
    if (nextDeadline == null) return undefined
    const wait = Math.max(0, nextDeadline - clock.now()) + 1800 + Math.random() * 800
    const t = setTimeout(load, wait)
    return () => clearTimeout(t)
  }, [nextDeadline, clock, load])

  if (missing || forbidden) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">{missing ? 'Class not found' : 'This class is for another section'}</h1>
            <p className="muted">{missing ? 'That class may have been removed.' : forbidden}</p>
            <Link className="btn" href={missing ? '/class' : '/settings'}>
              {missing ? 'Back to your class' : 'Change my section'}
            </Link>
          </div>
        </main>
      </>
    )
  }

  if (!data) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow stack">
          <ConnectionBanner online={online} trouble={trouble} pending={answers.snapshot.pending} />
          <p className="muted">Loading…</p>
        </main>
      </>
    )
  }

  const { run, questions, responses, keys, reviews, explanations, chart, checkedInAt } = data
  const isQuiz = run.mode === 'quiz'
  const closed = questions.filter((q) => q.status === 'closed')
  const reviewList = isQuiz ? closed : [...closed].reverse()
  const wide = questions.some(isSim)

  return (
    <>
      <TopBar profile={profile} />
      <main className={`wrap ${wide ? '' : 'wrap-narrow'} stack-lg`} style={wide ? { maxWidth: 760 } : undefined}>
        <ConnectionBanner online={online} trouble={trouble || answers.snapshot.trouble} pending={answers.snapshot.pending} />

        <div className="run-head">
          <div className="row row-wrap" style={{ gap: 6 }}>
            {run.status === 'live' ? <span className="chip chip-live">Live</span> : <span className="chip chip-ended">Ended</span>}
            {isQuiz && <span className="chip chip-quiz">Quiz</span>}
            {checkedInAt && <span className="chip chip-live" role="status">Checked in · {timeLabel(checkedInAt)}</span>}
          </div>
          <p className="run-section">{run.section.name}</p>
          <h1 className="run-title">{run.title}</h1>
        </div>

        <AttendanceCard run={run} checkedInAt={checkedInAt} rotateSeconds={data.attendance_window?.rotate_seconds ?? 20} onDone={load} />

        <UnsavedNotice
          statuses={answers.snapshot.byQuestion}
          questions={questions}
          openIds={new Set(open.map((q) => q.id))}
          onDismiss={answers.dismiss}
          onRetry={answers.retryNow}
        />

        {open.length > 0 && !answers.ready ? (
          <p className="muted">Loading…</p>
        ) : open.length > 0 ? (
          <AnswerForm
            key={open.map((q) => q.id).join(',')}
            run={run}
            questions={open}
            responses={responses}
            chart={chart}
            clock={clock}
            quiz={isQuiz}
            queue={answers}
          />
        ) : (
          run.status === 'live' && (
            <div className="card waiting">
              <p className="waiting-title">{isQuiz && closed.length === 0 ? 'The quiz hasn’t started yet' : 'Waiting for the next question'}</p>
              <p className="muted">This page updates by itself. You don’t need to refresh.</p>
            </div>
          )
        )}

        {reviewList.length > 0 && (
          <section className="stack">
            <h2 className="section-title">{isQuiz ? 'Your quiz' : 'Earlier questions'}</h2>
            <ul className="review-list">
              {reviewList.map((q) => (
                <ReviewItem key={q.id} q={q} response={responses[q.id]} correct={keys[q.id]} review={reviews?.[q.id]} explanation={explanations?.[q.id]} />
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  )
}

// ---------------------------------------------------------------------------

function AttendanceCard({ run, checkedInAt, rotateSeconds, onDone }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef(null)

  if (checkedInAt) return null // the header shows it
  if (!run.attendance_open) {
    return run.status === 'live' ? <p className="status-line">Attendance isn’t open yet.</p> : null
  }

  // The code changes every few seconds, so there's no time to hunt for a button:
  // it's sent the moment the sixth digit is typed. If the connection blips, it tries
  // again a few times (a code is only good for about half a minute anyway).
  async function send(value) {
    if (busy) return
    setError('')
    setNotice('')
    setBusy(true)
    for (let attempt = 0; ; attempt++) {
      try {
        await api(`/runs/${run.id}/checkin`, { method: 'POST', body: { code: value }, timeoutMs: 8000 })
        setCode('')
        setNotice('')
        setBusy(false)
        onDone()
        return
      } catch (err) {
        if (err.retryable && attempt < 4) {
          setNotice('No connection. Trying again…')
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
          continue
        }
        setNotice('')
        setError(
          err.retryable
            ? 'We couldn’t reach the server. Check your connection, then type the code that’s on the screen now.'
            : `${err.message} The code changes every ${rotateSeconds} seconds, so type the one on the screen now.`
        )
        setCode('') // clear it so the new code can be typed straight away
        setBusy(false)
        input.current?.focus()
        return
      }
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (code.length === 6) send(code)
      }}
    >
      <div>
        <h2 className="card-title">Check in</h2>
        <p className="muted">
          Type the 6-digit code on the projector right away. It changes every {rotateSeconds} seconds.
        </p>
      </div>
      <input
        ref={input}
        className="input input-code"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        aria-label="Attendance code"
        placeholder="------"
        readOnly={busy}
        value={code}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 6)
          setCode(v)
          if (v.length === 6) send(v)
        }}
      />
      {busy && <p className="muted" role="status">{notice || 'Checking…'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

// ---------------------------------------------------------------------------

function initialDraft(q, response) {
  if (isSim(q)) return draftFromAnswer(q.kind, q.sim, response?.answer) ?? emptyDraft(q.kind, q.sim)
  const a = response?.answer
  if (q.kind === 'mc') return { choice: a ? a.index : null }
  if (q.kind === 'numeric') return { text: a ? formatNumber(a.value) : '' }
  return { text: a?.text ?? '' }
}

// The story that several questions share, shown once above the first of them.
function Scenario({ title, text }) {
  return (
    <section className="scenario-card" aria-label={`Scenario: ${title}`}>
      <h2 className="scenario-title">{title}</h2>
      <p className="scenario-text">{text}</p>
    </section>
  )
}

// One or several open questions, answered together. A live class has one open
// question at a time; a quiz has them all open at once under one timer.
function AnswerForm({ questions, responses, chart, clock, quiz, queue }) {
  const [drafts, setDrafts] = useState(() => Object.fromEntries(questions.map((q) => [q.id, initialDraft(q, responses[q.id])])))
  const [errors, setErrors] = useState({})
  const [top, setTop] = useState('')
  // answers typed or changed since they were last sent (a multiple-choice tap is sent at once, so never dirty)
  const [dirty, setDirty] = useState({})

  // What has happened to each answer: from the queue, or, if nothing has been sent from this page, what is already saved.
  const snap = queue.snapshot
  const statusOf = (q) => snap.byQuestion[q.id] || (responses[q.id] ? { state: 'saved', savedAt: responses[q.id].submitted_at } : null)
  const everSaved = questions.some((q) => statusOf(q)?.state === 'saved')
  const waiting = questions.filter((q) => statusOf(q)?.state === 'waiting').length

  const timed = questions.some((q) => q.closes_at)
  useTick(timed)
  const lockedOut = (q) => q.closes_at != null && clock.now() >= q.closes_at
  const allLocked = questions.every(lockedOut)

  const setDraft = (id, patch) => {
    setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }))
    setDirty((d) => ({ ...d, [id]: true }))
  }
  // Multiple choice is sent the moment it's tapped: there is no Submit to forget.
  const pick = (q, idx) => {
    setDrafts((d) => ({ ...d, [q.id]: { ...d[q.id], choice: idx } }))
    setDirty((d) => ({ ...d, [q.id]: false }))
    setErrors((e) => ({ ...e, [q.id]: undefined }))
    queue.submit({ [q.id]: { index: idx } })
  }
  const needsSubmit = questions.some((q) => q.kind !== 'mc')
  const unsent = questions.filter((q) => dirty[q.id] && !lockedOut(q) && q.kind !== 'mc').length
  const hasAnswer = (q) => {
    const d = drafts[q.id]
    if (isSim(q)) return hasInput(q.kind, d)
    return q.kind === 'mc' ? d.choice != null : d.text.trim() !== ''
  }
  const answeredCount = questions.filter(hasAnswer).length

  function submit(e) {
    e.preventDefault()
    setTop('')
    const answers = {}
    const problems = {}
    for (const q of questions) {
      if (lockedOut(q) || !hasAnswer(q)) continue
      const d = drafts[q.id]
      if (isSim(q)) {
        const r = answerFromDraft(q.kind, q.sim, d)
        if (r.error) problems[q.id] = r.error
        else answers[q.id] = r.answer
      } else if (q.kind === 'mc') answers[q.id] = { index: d.choice }
      else if (q.kind === 'numeric') {
        const v = parseNumeric(d.text)
        if (v === null) problems[q.id] = 'Enter a number, like 12,500 or (3,200).'
        else answers[q.id] = { value: v }
      } else answers[q.id] = { text: d.text.trim() }
    }
    setErrors(problems)
    if (Object.keys(problems).length) return
    if (Object.keys(answers).length === 0) {
      setTop(quiz ? 'Answer at least one question first.' : 'Answer the question first.')
      return
    }
    // Handed to the queue: it sends now, and keeps trying if the connection is bad.
    queue.submit(answers)
    setDirty((d) => ({ ...d, ...Object.fromEntries(Object.keys(answers).map((id) => [id, false])) }))
  }

  const first = questions[0]
  let lastScenario = null

  return (
    <form className="stack-lg" onSubmit={submit}>
      {quiz && first.closes_at && (
        <div className="quiz-head">
          <Countdown closesAt={first.closes_at} clock={clock} startedAt={first.opened_at ? Date.parse(first.opened_at) : undefined} />
        </div>
      )}

      {questions.map((q, i) => {
        const d = drafts[q.id]
        const locked = lockedOut(q)
        const status = statusOf(q)
        const showScenario = q.background && q.scenario_title !== lastScenario
        lastScenario = q.scenario_title
        return (
          <div key={q.id} className="stack-lg">
            {showScenario && <Scenario title={q.scenario_title} text={q.background} />}
            <section className="qcard" aria-label={quiz ? `Question ${i + 1}` : 'Question'}>
              {!quiz && q.closes_at && (
                <div className="qcard-timer">
                  <Countdown closesAt={q.closes_at} clock={clock} startedAt={q.opened_at ? Date.parse(q.opened_at) : undefined} />
                </div>
              )}
              <div className="q-meta">
                {quiz && <span>Question {i + 1} of {questions.length}</span>}
                {isSim(q) && <span>{KIND_LABELS[q.kind]}</span>}
                <span>{pointsLabel(q)}</span>
              </div>
              <p className="q-prompt">{q.prompt}</p>

              {isSim(q) && (
                <SimInput q={q} chart={chart} draft={d} disabled={locked} onChange={(patch) => setDraft(q.id, patch)} />
              )}

              {q.kind === 'mc' && (
                <div className="choices" role="radiogroup" aria-label="Answer choices">
                  {q.choices.map((c, idx) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={d.choice === idx}
                      key={idx}
                      disabled={locked}
                      className={`choice ${d.choice === idx ? 'choice-selected' : ''}`}
                      onClick={() => pick(q, idx)}
                    >
                      <span className="choice-letter">{String.fromCharCode(65 + idx)}</span>
                      <span className="choice-text">{c}</span>
                    </button>
                  ))}
                </div>
              )}

              {q.kind === 'numeric' && (
                <div className="row">
                  <input
                    className="input input-number grow"
                    inputMode="decimal"
                    autoComplete="off"
                    aria-label="Your answer"
                    placeholder="0"
                    disabled={locked}
                    value={d.text}
                    onChange={(e) => setDraft(q.id, { text: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label="Switch between positive and negative"
                    disabled={locked}
                    onClick={() => setDraft(q.id, { text: d.text.trim().startsWith('-') ? d.text.trim().slice(1) : '-' + d.text.trim() })}
                  >
                    +/−
                  </button>
                </div>
              )}

              {q.kind === 'text' && (
                <textarea
                  className="textarea"
                  rows={3}
                  aria-label="Your answer"
                  disabled={locked}
                  value={d.text}
                  onChange={(e) => setDraft(q.id, { text: e.target.value })}
                />
              )}

              {errors[q.id] && <p className="error" role="alert">{errors[q.id]}</p>}
              {dirty[q.id] && !locked && q.kind !== 'mc' && (
                <p className="unsent-note" role="status">
                  <strong>Not submitted yet.</strong> Tap Submit to send {status?.state === 'saved' ? 'your change' : 'it'}.
                </p>
              )}
              {!(dirty[q.id] && status?.state === 'saved') && <SaveStatus status={status} quiz={quiz} onRetry={queue.retryNow} />}
              {q.kind === 'mc' && !locked && !status && <p className="hint">Tap an answer to send it. You can change it until time runs out.</p>}
              {locked && (
                <p className="warning">
                  Time’s up.
                  {dirty[q.id] && q.kind !== 'mc'
                    ? ' What you were typing was not submitted.'
                    : status?.state === 'saved'
                      ? ' Your saved answer counts.'
                      : status?.state === 'waiting'
                        ? ' This answer hasn’t reached the server.'
                        : ''}
                </p>
              )}
            </section>
          </div>
        )
      })}

      {(needsSubmit || quiz) && (
        <div className="sticky-bar">
          {top && <p className="error" role="alert">{top}</p>}
          {quiz && (
            <p className="progress-count muted" role="status">
              {answeredCount} of {questions.length} answered
              {waiting > 0 ? ` · ${waiting} not saved yet` : everSaved ? ' · saved' : ''}
            </p>
          )}
          {needsSubmit && (
            <button className="btn btn-big btn-block" disabled={allLocked || (waiting === 0 && unsent === 0 && everSaved)}>
              {waiting > 0
                ? 'Try sending again'
                : unsent === 0 && everSaved
                  ? 'Saved ✓'
                  : quiz
                    ? everSaved ? 'Save my answers again' : 'Submit my answers'
                    : everSaved ? 'Update answer' : 'Submit answer'}
            </button>
          )}
          {quiz && everSaved && waiting === 0 && <p className="muted small">You can keep editing and saving until the timer ends.</p>}
        </div>
      )}
    </form>
  )
}

// Answers that couldn't be saved but whose question has since closed: the student should know.
function UnsavedNotice({ statuses, questions, openIds, onDismiss, onRetry }) {
  const items = Object.entries(statuses).filter(([qid, st]) => !openIds.has(qid) && (st.state === 'waiting' || st.state === 'rejected'))
  if (items.length === 0) return null
  return (
    <div className="unsaved-list">
      {items.map(([qid, st]) => {
        const q = questions.find((x) => x.id === qid)
        const label = q ? `“${q.prompt.length > 60 ? q.prompt.slice(0, 60) + '…' : q.prompt}”` : 'a question'
        return (
          <div key={qid} className="save-warning" role="alert">
            <p>
              <strong>Your answer to {label} wasn’t saved.</strong> {st.error}
            </p>
            {st.state === 'waiting' ? (
              <button type="button" className="btn btn-small" onClick={onRetry}>Try again now</button>
            ) : (
              <button type="button" className="btn btn-secondary btn-small" onClick={() => onDismiss(qid)}>OK</button>
            )}
          </div>
        )
      })}
    </div>
  )
}

