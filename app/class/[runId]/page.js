'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import Countdown from '@/components/Countdown'
import SimInput from '@/components/sim/SimInput'
import BurnBar from '@/components/BurnBar'
import Confidence from '@/components/Confidence'
import Prompt from '@/components/Prompt'
import Drumroll from '@/components/Drumroll'
import { ReactionBar, ReactionLayer } from '@/components/Reactions'
import ConnectionBanner from '@/components/ConnectionBanner'
import Icon from '@/components/Icon'
import MatchInput from '@/components/structured/MatchInput'
import SaveStatus from '@/components/SaveStatus'
import SortInput from '@/components/structured/SortInput'
import VibeCheck from '@/components/VibeCheck'
import { StudentWall } from '@/components/Wall'
import ReviewItem from '@/components/ReviewItem'
import { api } from '@/lib/api'
import { useAnswerQueue, useOnline } from '@/lib/useAnswerQueue'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'
import { useServerClock, useTick } from '@/lib/useCountdown'
import { answerFromDraft, draftFromAnswer, emptyDraft, hasInput, partialAnswerFromDraft } from '@/lib/simClient'
import { KIND_LABELS, formatNumber, isSim, ordinal, parseNumeric, shortPoints, timeLabel } from '@/lib/format'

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

  // emoji from classmates float up the waiting screen (not while a question is open)
  const reactionLayer = useRef(null)
  const showReactions = useRef(false)
  useLive(load, { channels: [`run:${runId}`], jitterMs: 1200, onReaction: (list) => showReactions.current && reactionLayer.current?.burst(list) })

  // The question wall (anonymous): ask, upvote, take down your own
  const shownBefore = useRef(null)
  useEffect(() => {
    if (data) shownBefore.current = new Set(Object.keys(data.keys || {}))
  }, [data])

  const wallPost = async (text) => {
    await api(`/runs/${runId}/wall`, { method: 'POST', body: { text } })
    await load()
  }
  const wallVote = async (id) => {
    try {
      await api(`/runs/${runId}/wall/${id}/vote`, { method: 'POST' })
    } catch {
      /* it was taken down meanwhile */
    }
    await load()
  }
  const sendVibe = async (mood, note) => {
    await api(`/runs/${runId}/vibe`, { method: 'POST', body: { mood, note } })
    await load()
  }
  const wallWithdraw = async (id) => {
    try {
      await api(`/runs/${runId}/wall/${id}`, { method: 'DELETE' })
    } catch {
      /* already gone */
    }
    await load()
  }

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

  const { run, questions, responses, keys, reviews, explanations, rank, chart, checkedInAt } = data
  // answers that were shown while this person had the page open get the animation; ones from before they arrived do not
  const justShown = new Set(shownBefore.current === null ? [] : Object.keys(keys).filter((id) => !shownBefore.current.has(id)))
  const isQuiz = run.mode === 'quiz'
  const closed = questions.filter((q) => q.status === 'closed')
  const reviewList = isQuiz ? closed : [...closed].sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)) || b.position - a.position)
  // The newest answer that has been shown stays picked out until the next question comes up.
  const latestRevealId = [...closed].filter((q) => keys[q.id]).sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)))[0]?.id
  // A question with a right answer has closed but its answer hasn't been shown yet: this is the drumroll.
  const waitingForAnswer = !isQuiz && open.length === 0 ? [...closed].reverse().find((q) => q.points_correct > 0 && !keys[q.id]) ?? null : null
  showReactions.current = open.length === 0
  // While nothing is open, the newest answer that has been shown gets a section of its own above the rest.
  const recentQ = !isQuiz && open.length === 0 && latestRevealId ? closed.find((q) => q.id === latestRevealId) ?? null : null
  const olderList = reviewList.filter((q) => q !== recentQ)
  // Right after checking in: "How are things going so far?" Nothing else until it's answered.
  if (data.vibe_required) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow stack-lg">
          <ConnectionBanner online={online} trouble={trouble || answers.snapshot.trouble} pending={answers.snapshot.pending} />
          {checkedInAt && (
            <p className="status-good" role="status">
              <Icon name="check" /> Checked in at {timeLabel(checkedInAt)}
            </p>
          )}
          <VibeCheck onSubmit={sendVibe} />
        </main>
      </>
    )
  }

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
            {checkedInAt && (
              <span className="chip chip-present" role="status">
                <Icon name="check" /> Present · {timeLabel(checkedInAt)}
              </span>
            )}
          </div>
          {open.length === 0 && (
            <>
              <p className="run-section">{run.section.name}</p>
              <h1 className="run-title">{run.title}</h1>
            </>
          )}
        </div>

        {run.status === 'live' && open.length === 0 && rank && <BurnBar rank={rank} />}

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
            <>
              {waitingForAnswer ? (
                <div className="card waiting">
                  <Drumroll questionId={waitingForAnswer.id} />
                </div>
              ) : (
                <div className="card waiting">
                  <p className="waiting-title">
                    <Icon name="clock" /> {isQuiz && closed.length === 0 ? 'Quiz not started' : 'Next question coming'}
                  </p>
                  <p className="muted">This page updates by itself.</p>
                </div>
              )}
              {!isQuiz && <ReactionBar runId={runId} />}
            </>
          )
        )}

        {run.status === 'live' && data.wall_enabled && <StudentWall posts={data.wall} onPost={wallPost} onVote={wallVote} onWithdraw={wallWithdraw} />}

        {recentQ && (
          <section className="stack" aria-label="Most recent">
            <h2 className="section-title">Most recent</h2>
            <ul className="review-list">
              <ReviewItem q={recentQ} response={responses[recentQ.id]} correct={keys[recentQ.id]} review={reviews?.[recentQ.id]} explanation={explanations?.[recentQ.id]} fresh={justShown.has(recentQ.id)} latest />
            </ul>
          </section>
        )}

        {olderList.length > 0 && (
          <section className="stack">
            <h2 className="section-title">{isQuiz ? 'Your quiz' : 'Earlier questions'}</h2>
            <ul className="review-list">
              {olderList.map((q) => (
                <ReviewItem key={q.id} q={q} response={responses[q.id]} correct={keys[q.id]} review={reviews?.[q.id]} explanation={explanations?.[q.id]} fresh={justShown.has(q.id)} />
              ))}
            </ul>
          </section>
        )}

        <ReactionLayer ref={reactionLayer} />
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
      className="card checkin-card"
      onSubmit={(e) => {
        e.preventDefault()
        if (code.length === 6) send(code)
      }}
    >
      <div className="checkin-row">
        <Icon name="user-check" label="Check in" />
        <input
          ref={input}
          className="input input-code"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          aria-label="Attendance code"
          placeholder="Check-in code"
          readOnly={busy}
          value={code}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 6)
            setCode(v)
            if (v.length === 6) send(v)
          }}
        />
      </div>
      {busy && <p className="muted" role="status">{notice || 'Checking…'}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

// ---------------------------------------------------------------------------

function initialDraft(q, response) {
  if (isSim(q)) return draftFromAnswer(q.kind, q.sim, response?.answer) ?? emptyDraft(q.kind, q.sim)
  const a = response?.answer
  if (q.kind === 'mc') return { choice: a && a.index != null ? a.index : null, choices: a?.indexes ?? (a && a.index != null ? [a.index] : []) }
  if (q.kind === 'match') return { map: a?.map ?? q.items.map(() => null) }
  if (q.kind === 'sort') return { order: a?.order ?? q.items.map((it) => it.i) }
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
  // answers typed or changed since they were last sent (a one-answer multiple-choice tap is sent at once, so never dirty)
  const [dirty, setDirty] = useState({})
  // how sure each answer was said to be: what was just tapped, until the server confirms it
  const [feel, setFeel] = useState({})

  // What has happened to each answer: from the queue, or, if nothing has been sent from this page, what is already saved.
  const snap = queue.snapshot
  const statusOf = (q) => snap.byQuestion[q.id] || (responses[q.id] ? { state: 'saved', savedAt: responses[q.id].submitted_at, locked: Boolean(responses[q.id].locked) } : null)
  const isLockedIn = (q) => Boolean(statusOf(q)?.locked)
  const everSaved = questions.some((q) => statusOf(q)?.state === 'saved')
  const waiting = questions.filter((q) => statusOf(q)?.state === 'waiting').length

  const timed = questions.some((q) => q.closes_at)
  useTick(timed)
  const lockedOut = (q) => q.closes_at != null && clock.now() >= q.closes_at
  const allLocked = questions.every(lockedOut)

  // Changing an answer takes back how sure you said you were: that feeling was about the old one.
  const setDraft = (id, patch) => {
    setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }))
    setDirty((d) => ({ ...d, [id]: true }))
    setFeel((f) => ({ ...f, [id]: null }))
  }
  // A one-answer multiple-choice question is sent the moment it's tapped: there is no Submit to forget.
  const pick = (q, idx) => {
    setDrafts((d) => ({ ...d, [q.id]: { ...d[q.id], choice: idx } }))
    setDirty((d) => ({ ...d, [q.id]: false }))
    setFeel((f) => ({ ...f, [q.id]: null }))
    setErrors((e) => ({ ...e, [q.id]: undefined }))
    queue.submit({ [q.id]: { index: idx } })
  }
  // "Select all that apply": tick any number, then Submit.
  const toggle = (q, idx) => {
    const cur = drafts[q.id].choices || []
    setDraft(q.id, { choices: cur.includes(idx) ? cur.filter((i) => i !== idx) : [...cur, idx].sort((a, b) => a - b) })
  }
  const isMulti = (q) => q.kind === 'mc' && q.multi
  const sendsOnTap = (q) => q.kind === 'mc' && !q.multi
  const autoSaves = (q) => isSim(q) // accounting problems are saved a moment after each change, so nothing typed is lost
  const needsSubmit = questions.some((q) => !sendsOnTap(q) && !autoSaves(q))
  const unsent = questions.filter((q) => dirty[q.id] && !lockedOut(q) && !sendsOnTap(q) && !autoSaves(q)).length

  // Save what has been entered so far, shortly after the typing pauses. Half-typed lines wait until they're finished.
  const autoSent = useRef({})
  useEffect(() => {
    const timers = questions.map((q) => {
      if (!autoSaves(q) || !dirty[q.id] || lockedOut(q) || isLockedIn(q)) return null
      const part = partialAnswerFromDraft(q.kind, q.sim, drafts[q.id])
      if (!part) return null
      const sig = JSON.stringify(part.answer)
      if (autoSent.current[q.id] === sig) return null
      return setTimeout(() => {
        autoSent.current[q.id] = sig
        queue.submit({ [q.id]: part.answer })
        setDirty((d) => ({ ...d, [q.id]: false }))
      }, 900)
    })
    return () => timers.forEach((t) => t && clearTimeout(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts, dirty])

  // When time runs out, send whatever has been entered but not submitted, so there is at least partial credit. The server
  // still takes answers for a moment after the clock reaches zero, so this goes once just before and once at zero.
  const flush = (qid) => {
    const q = questions.find((x) => x.id === qid)
    if (!q || sendsOnTap(q) || autoSaves(q) || !dirty[qid] || isLockedIn(q) || !hasAnswer(q)) return
    const r = answerOf(q)
    if (r.error) return // half-typed and not a real answer: nothing to send
    queue.submit({ [qid]: r.answer })
    setDirty((d) => ({ ...d, [qid]: false }))
  }
  const flushRef = useRef(flush)
  flushRef.current = flush
  const deadlines = questions.map((q) => `${q.id}:${q.closes_at ?? ''}`).join('|')
  useEffect(() => {
    const timers = []
    for (const q of questions) {
      if (q.closes_at == null) continue
      for (const lead of [1500, 0]) {
        const wait = q.closes_at - lead - clock.now()
        if (wait >= 0) timers.push(setTimeout(() => flushRef.current(q.id), wait))
      }
    }
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadlines])

  // Unlock: take the lock off, so the answer can be changed again (and locked again).
  const unlock = (q) => {
    const r = answerOf(q)
    if (r.error) return setErrors((e) => ({ ...e, [q.id]: r.error }))
    const level = feelingOf(q)
    queue.submit({ [q.id]: r.answer }, level ? { [q.id]: level } : {}, { [q.id]: false })
  }

  // Lock in: this is my answer, and I'm done. Asks twice (it's a deliberate step).
  const [armed, setArmed] = useState({})
  const lockIn = (q) => {
    if (!armed[q.id]) {
      setArmed((a) => ({ ...a, [q.id]: true }))
      setTimeout(() => setArmed((a) => ({ ...a, [q.id]: false })), 4000)
      return
    }
    const r = answerOf(q)
    if (r.error) return setErrors((e) => ({ ...e, [q.id]: r.error }))
    setArmed((a) => ({ ...a, [q.id]: false }))
    const level = feelingOf(q)
    queue.submit({ [q.id]: r.answer }, level ? { [q.id]: level } : {}, { [q.id]: true })
    setDirty((d) => ({ ...d, [q.id]: false }))
  }
  const hasAnswer = (q) => {
    const d = drafts[q.id]
    if (isSim(q)) return hasInput(q.kind, d)
    if (q.kind === 'mc') return isMulti(q) ? (d.choices || []).length > 0 : d.choice != null
    if (q.kind === 'match') return (d.map || []).some((o) => o !== null)
    if (q.kind === 'sort') return true // the starting order is itself an answer; sending it is the student's choice
    return d.text.trim() !== ''
  }
  // The answer as it would be sent, or what is wrong with it.
  const answerOf = (q) => {
    const d = drafts[q.id]
    if (isSim(q)) return answerFromDraft(q.kind, q.sim, d)
    if (q.kind === 'mc') return { answer: isMulti(q) ? { indexes: d.choices } : { index: d.choice } }
    if (q.kind === 'match') return { answer: { map: d.map } }
    if (q.kind === 'sort') return { answer: { order: d.order } }
    if (q.kind === 'numeric') {
      const v = parseNumeric(d.text)
      return v === null ? { error: 'Enter a number, like 12,500 or (3,200).' } : { answer: { value: v } }
    }
    return { answer: { text: d.text.trim() } }
  }
  const feelingOf = (q) => (feel[q.id] !== undefined ? feel[q.id] : statusOf(q)?.confidence ?? responses[q.id]?.confidence ?? null)
  // "Got it!" / "I'm lost": the same answer is sent again with how sure they are attached.
  const sayHowSure = (q, level) => {
    const r = answerOf(q)
    if (r.error) return setErrors((e) => ({ ...e, [q.id]: r.error }))
    setFeel((f) => ({ ...f, [q.id]: level }))
    queue.submit({ [q.id]: r.answer }, level ? { [q.id]: level } : {})
  }
  const answeredCount = questions.filter(hasAnswer).length

  function submit(e) {
    e.preventDefault()
    setTop('')
    const answers = {}
    const problems = {}
    for (const q of questions) {
      if (lockedOut(q) || !hasAnswer(q)) continue
      const r = answerOf(q)
      if (r.error) problems[q.id] = r.error
      else answers[q.id] = r.answer
    }
    setErrors(problems)
    if (Object.keys(problems).length) return
    if (Object.keys(answers).length === 0) {
      setTop(quiz ? 'Answer at least one question first.' : 'Answer the question first.')
      return
    }
    // Handed to the queue: it sends now, and keeps trying if the connection is bad. An answer that hasn't changed
    // keeps the "Got it!" or "I'm lost" that was already given with it.
    const keep = {}
    for (const q of questions) if (answers[q.id] && !dirty[q.id] && feelingOf(q)) keep[q.id] = feelingOf(q)
    queue.submit(answers, keep)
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
        const lockedIn = isLockedIn(q)
        const frozen = locked || lockedIn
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
                <span><Icon name="trophy" /> {shortPoints(q)}</span>
              </div>
              <Prompt text={q.prompt} image={q.image} className="q-prompt" />

              {isSim(q) && (
                <SimInput q={q} chart={chart} draft={d} disabled={frozen} onChange={(patch) => setDraft(q.id, patch)} />
              )}

              {q.kind === 'mc' && (
                <div className="choices" role={isMulti(q) ? 'group' : 'radiogroup'} aria-label={isMulti(q) ? 'Answer choices, pick all that apply' : 'Answer choices'}>
                  {q.choices.map((c, idx) => {
                    const on = isMulti(q) ? (d.choices || []).includes(idx) : d.choice === idx
                    return (
                      <button
                        type="button"
                        role={isMulti(q) ? 'checkbox' : 'radio'}
                        aria-checked={on}
                        key={idx}
                        disabled={frozen}
                        className={`choice ${on ? 'choice-selected' : ''}`}
                        onClick={() => (isMulti(q) ? toggle(q, idx) : pick(q, idx))}
                      >
                        <span className="choice-letter">{isMulti(q) && on ? <Icon name="check" /> : String.fromCharCode(65 + idx)}</span>
                        <span className="choice-text">{c}</span>
                      </button>
                    )
                  })}
                </div>
              )}

              {q.kind === 'match' && <MatchInput q={q} value={d} disabled={frozen} onChange={(patch) => setDraft(q.id, patch)} />}
              {q.kind === 'sort' && <SortInput q={q} value={d} disabled={frozen} onChange={(patch) => setDraft(q.id, patch)} />}

              {q.kind === 'numeric' && (
                <div className="row">
                  <input
                    className="input input-number grow"
                    inputMode="decimal"
                    autoComplete="off"
                    aria-label="Your answer"
                    placeholder="0"
                    disabled={frozen}
                    value={d.text}
                    onChange={(e) => setDraft(q.id, { text: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label="Switch between positive and negative"
                    disabled={frozen}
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
                  disabled={frozen}
                  value={d.text}
                  onChange={(e) => setDraft(q.id, { text: e.target.value })}
                />
              )}

              {errors[q.id] && <p className="error" role="alert">{errors[q.id]}</p>}
              {lockedIn && !locked && (
                <p className="locked-note" role="status">
                  <Icon name="lock" /> Locked in. Sit tight while the rest of the class finishes.
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => unlock(q)}>
                    <Icon name="lock-open" /> Unlock to change
                  </button>
                </p>
              )}
              {dirty[q.id] && !locked && !sendsOnTap(q) && !autoSaves(q) && (
                <p className="unsent-note" role="status">
                  <strong>Not submitted yet.</strong> Tap Submit to send {status?.state === 'saved' ? 'your change' : 'it'}.
                </p>
              )}
              {!(dirty[q.id] && status?.state === 'saved') && <SaveStatus status={status} quiz={quiz} onRetry={queue.retryNow} />}
              {quiz && status?.state === 'saved' && !locked && (
                <div className="answer-row">
                  <Confidence value={feelingOf(q)} disabled={Boolean(dirty[q.id])} onPick={(level) => sayHowSure(q, level)} />
                </div>
              )}
              {sendsOnTap(q) && !locked && !status && <p className="hint"><Icon name="hand-point-up" /> Tap to answer. You can change it until time is up.</p>}
              {isMulti(q) && !locked && !status && !dirty[q.id] && <p className="hint"><Icon name="list-check" /> Pick all that apply.</p>}
              {locked && (
                <p className="warning">
                  Time’s up.
                  {dirty[q.id] && !sendsOnTap(q)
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

      {(needsSubmit || quiz || (!quiz && statusOf(first)?.state === 'saved' && !lockedOut(first))) && (
        <div className="sticky-bar">
          {top && <p className="error" role="alert">{top}</p>}
          {quiz && (
            <p className="progress-count muted" role="status">
              {answeredCount}/{questions.length} answered
              {waiting > 0 ? ` · ${waiting} not saved yet` : everSaved ? ' · saved' : ''}
            </p>
          )}

          {/* one question: once it's in, the Submit button moves over to make room for "Got it!" and "I'm lost" */}
          {!quiz && statusOf(first)?.state === 'saved' && waiting === 0 && !lockedOut(first) ? (
            <div className="answer-row">
              {needsSubmit && !isLockedIn(first) && (
                <button className="btn btn-compact" disabled={!dirty[first.id]} aria-label="Update answer" title="Update answer">
                  <Icon name="check" />
                  <span className="btn-label">Update</span>
                </button>
              )}
              {!isLockedIn(first) && (
                <button
                  type="button"
                  className={`btn btn-compact btn-lock ${armed[first.id] ? 'is-armed' : ''}`}
                  disabled={Boolean(dirty[first.id]) && !autoSaves(first)}
                  aria-label={armed[first.id] ? 'Tap again to lock in' : 'Lock in answer'}
                  title="Lock in your answer. You can't change it after."
                  onClick={() => lockIn(first)}
                >
                  <Icon name="lock" />
                  <span className="btn-label">{armed[first.id] ? 'Tap again' : 'Lock in'}</span>
                </button>
              )}
              <Confidence value={feelingOf(first)} disabled={Boolean(dirty[first.id])} onPick={(level) => sayHowSure(first, level)} />
            </div>
          ) : (
            (needsSubmit || waiting > 0) && (
              <button className="btn btn-big btn-block" disabled={allLocked || (waiting === 0 && unsent === 0 && everSaved && quiz)}>
                <Icon name={waiting > 0 ? 'rotate-right' : unsent === 0 && everSaved && quiz ? 'check' : 'paper-plane'} />
                {waiting > 0
                  ? 'Try sending again'
                  : quiz
                    ? unsent === 0 && everSaved
                      ? 'Saved'
                      : everSaved
                        ? 'Save my answers again'
                        : 'Submit my answers'
                    : 'Submit answer'}
              </button>
            )
          )}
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

