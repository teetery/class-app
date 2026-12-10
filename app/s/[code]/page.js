'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'
import { formatAnswer, formatKey, formatNumber, parseNumeric, timeLabel } from '@/lib/format'

export default function StudentSessionPage() {
  const params = useParams()
  const joinCode = String(params.code || '').toUpperCase()
  const { profile } = useProfile()

  const [session, setSession] = useState(null)
  const [missing, setMissing] = useState(false)
  const [data, setData] = useState({
    questions: [],
    responses: {},
    keys: {},
    checkedInAt: null,
  })

  // Step 1: find the session from the code in the URL.
  useEffect(() => {
    let cancelled = false
    api(`/sessions/by-code/${encodeURIComponent(joinCode)}`)
      .then((d) => {
        if (!cancelled) setSession(d.session)
      })
      .catch((err) => {
        if (!cancelled && err.status === 404) setMissing(true)
      })
    return () => {
      cancelled = true
    }
  }, [joinCode])

  const sessionId = session?.id

  // Step 2: one request returns everything this student may see, and it is
  // repeated whenever the server says something changed.
  const load = useCallback(async () => {
    if (!sessionId) return
    const d = await api(`/sessions/${sessionId}/state`)
    setSession(d.session)
    setData({
      questions: d.questions,
      responses: d.responses,
      keys: d.keys,
      checkedInAt: d.checkedInAt,
    })
  }, [sessionId])

  useLive(load, { sessionId, enabled: Boolean(sessionId), jitterMs: 1200 })

  if (missing) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">Class not found</h1>
            <p className="muted">
              There’s no session with the code <strong>{joinCode}</strong>. Check the code on the screen.
            </p>
            <Link className="btn" href="/join">Enter a different code</Link>
          </div>
        </main>
      </>
    )
  }

  if (!session) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow"><p className="muted">Loading…</p></main>
      </>
    )
  }

  const { questions, responses, keys, checkedInAt } = data
  const openQuestion = [...questions].reverse().find((q) => q.status === 'open')
  const closedQuestions = questions.filter((q) => q.status === 'closed').reverse()

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap wrap-narrow stack-lg">
        <div>
          <h1 className="page-title">{session.title}</h1>
          {session.status === 'ended' && <p className="muted">This class session has ended.</p>}
        </div>

        <AttendanceCard session={session} checkedInAt={checkedInAt} onDone={load} />

        {openQuestion ? (
          <QuestionCard
            key={openQuestion.id}
            q={openQuestion}
            response={responses[openQuestion.id]}
            onSaved={load}
          />
        ) : (
          session.status === 'live' && (
            <div className="card waiting">
              <p className="waiting-title">Waiting for the next question</p>
              <p className="muted">This page updates by itself. You don’t need to refresh.</p>
            </div>
          )
        )}

        {closedQuestions.length > 0 && (
          <section className="stack">
            <h2 className="section-title">Earlier questions</h2>
            <ul className="review-list">
              {closedQuestions.map((q) => (
                <ReviewItem key={q.id} q={q} response={responses[q.id]} correct={keys[q.id]} />
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  )
}

function AttendanceCard({ session, checkedInAt, onDone }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (checkedInAt) {
    return (
      <div className="status-line status-good" role="status">
        Checked in at {timeLabel(checkedInAt)}
      </div>
    )
  }

  if (!session.attendance_open) {
    return <p className="status-line">Attendance isn’t open yet.</p>
  }

  async function submit(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await api(`/sessions/${session.id}/checkin`, { method: 'POST', body: { code } })
      setCode('')
      onDone()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <div>
        <h2 className="card-title">Check in</h2>
        <p className="muted">Enter the 6-digit code on the projector. It changes every 30 seconds.</p>
      </div>
      <div className="row">
        <input
          className="input input-code grow"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          aria-label="Attendance code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
        <button className="btn" disabled={busy || code.length < 6}>
          {busy ? 'Checking…' : 'Check in'}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
}

function QuestionCard({ q, response, onSaved }) {
  const existing = response?.answer
  const [choice, setChoice] = useState(q.kind === 'mc' && existing ? existing.index : null)
  const [text, setText] = useState(() => {
    if (!existing) return ''
    if (q.kind === 'numeric') return formatNumber(existing.value)
    if (q.kind === 'text') return existing.text ?? ''
    return ''
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedAt, setSavedAt] = useState(response ? response.submitted_at : null)

  async function submit(e) {
    e.preventDefault()
    setError('')

    let answer
    if (q.kind === 'mc') {
      if (choice === null) return setError('Pick an answer first.')
      answer = { index: choice }
    } else if (q.kind === 'numeric') {
      const value = parseNumeric(text)
      if (value === null) return setError('Enter a number, like 12,500 or (3,200).')
      answer = { value }
    } else {
      if (!text.trim()) return setError('Type your answer first.')
      answer = { text: text.trim() }
    }

    setBusy(true)
    try {
      await api(`/questions/${q.id}/respond`, { method: 'POST', body: { answer } })
      setSavedAt(new Date().toISOString())
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
    onSaved()
  }

  return (
    <form className="card stack question" onSubmit={submit}>
      <p className="q-prompt">{q.prompt}</p>

      {q.kind === 'mc' && (
        <div className="choices" role="radiogroup" aria-label="Answer choices">
          {(q.choices || []).map((c, i) => (
            <button
              type="button"
              role="radio"
              aria-checked={choice === i}
              key={i}
              className={`choice ${choice === i ? 'choice-selected' : ''}`}
              onClick={() => setChoice(i)}
            >
              <span className="choice-mark" aria-hidden="true" />
              <span>{c}</span>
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
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-secondary"
            aria-label="Switch between positive and negative"
            onClick={() => setText((t) => (t.trim().startsWith('-') ? t.trim().slice(1) : '-' + t.trim()))}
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
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      )}

      {error && <p className="error" role="alert">{error}</p>}

      <button className="btn btn-block" disabled={busy}>
        {busy ? 'Saving…' : savedAt ? 'Update answer' : 'Submit answer'}
      </button>

      {savedAt && !error && (
        <p className="saved-note" role="status">
          Answer saved at {timeLabel(savedAt)}. You can change it until the question closes.
        </p>
      )}
    </form>
  )
}

function ReviewItem({ q, response, correct }) {
  const revealed = correct !== undefined && correct !== null
  let verdict = null
  if (!response) verdict = { text: 'No answer', tone: 'none' }
  else if (!q.graded) verdict = { text: 'Participation', tone: 'neutral' }
  else if (revealed) {
    verdict = response.is_correct ? { text: 'Correct', tone: 'good' } : { text: 'Not correct', tone: 'bad' }
  }

  return (
    <li className="review-item">
      <p className="review-prompt">{q.prompt}</p>
      <dl className="review-facts">
        <div>
          <dt>Your answer</dt>
          <dd>{response ? formatAnswer(q, response.answer) : 'None'}</dd>
        </div>
        {revealed && q.graded && (
          <div>
            <dt>Correct answer</dt>
            <dd>{formatKey(q, correct)}</dd>
          </div>
        )}
      </dl>
      {verdict && <span className={`verdict verdict-${verdict.tone}`}>{verdict.text}</span>}
    </li>
  )
}
