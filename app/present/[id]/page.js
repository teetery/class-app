'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { QRCodeSVG } from 'qrcode.react'
import { api } from '@/lib/api'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'
import { KIND_LABELS, formatKey, formatNumber, matchesKey, percent } from '@/lib/format'

const ROTATE_MS = 30000
const LETTERS = 'ABCDEFGH'

export default function PresentPage() {
  const { id } = useParams()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'

  const [session, setSession] = useState(null)
  const [questions, setQuestions] = useState([])
  const [summary, setSummary] = useState({ attendance: 0, counts: {} })
  const [focus, setFocus] = useState(null) // { id, results, key }
  const [origin, setOrigin] = useState('')
  const [code, setCode] = useState(null)
  const [rotatedAt, setRotatedAt] = useState(0)
  const [now, setNow] = useState(0)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const load = useCallback(async () => {
    const d = await api(`/instructor/sessions/${id}/present`)
    setSession(d.session)
    setQuestions(d.questions)
    setSummary(d.summary)
    setFocus(d.focus)
  }, [id])

  useLive(load, { sessionId: id, enabled: isInstructor, pollMs: 5000 })

  // While attendance is open, make a new code every 30 seconds.
  const attendanceOpen = Boolean(session?.attendance_open)
  useEffect(() => {
    if (!isInstructor || !attendanceOpen) return undefined
    let stopped = false

    const rotate = async () => {
      try {
        const { code: fresh } = await api(`/instructor/sessions/${id}/attendance-code`, { method: 'POST' })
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
    const timer = setInterval(rotate, ROTATE_MS)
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
  }, [isInstructor, attendanceOpen, id])

  async function setStatus(questionId, status) {
    await api(`/instructor/questions/${questionId}`, { method: 'PATCH', body: { status } })
    await load()
  }
  async function toggleReveal(q) {
    await api(`/instructor/questions/${q.id}`, { method: 'PATCH', body: { reveal: !q.reveal } })
    await load()
  }
  async function toggleAttendance() {
    await api(`/instructor/sessions/${id}`, { method: 'PATCH', body: { attendance_open: !attendanceOpen } })
    await load()
  }
  function goFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen?.()
  }

  if (loading) return <div className="stage"><p className="stage-note">Loading…</p></div>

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

  if (!session) return <div className="stage"><p className="stage-note">Loading…</p></div>

  const joinUrl = origin ? `${origin}/s/${session.join_code}` : ''
  const host = origin ? origin.replace(/^https?:\/\//, '') : ''
  const focusQ = focus ? questions.find((q) => q.id === focus.id) : null
  const focusIndex = focusQ ? questions.findIndex((q) => q.id === focusQ.id) : -1

  const remaining = Math.min(1, Math.max(0, 1 - (now - rotatedAt) / ROTATE_MS))
  const shownCode = code ? `${code.slice(0, 3)} ${code.slice(3)}` : '--- ---'

  let body
  if (attendanceOpen) {
    body = (
      <div className="stage-split">
        <div className="stage-left">
          <h1 className="stage-heading">Check in</h1>
          <ol className="stage-steps">
            <li>Scan the code or go to {host || 'the class site'}</li>
            <li>Join class <strong className="mono">{session.join_code}</strong></li>
            <li>Type the 6-digit code shown here</li>
          </ol>
          {joinUrl && (
            <div className="qr-box">
              <QRCodeSVG value={joinUrl} size={220} level="M" />
            </div>
          )}
        </div>
        <div className="stage-right stage-center">
          <div className="big-code" aria-label={`Attendance code ${code || ''}`}>{shownCode}</div>
          <div className="code-timer" aria-hidden="true">
            <div className="code-timer-fill" style={{ width: `${remaining * 100}%` }} />
          </div>
          <p className="stage-count">
            <span className="mono">{summary.attendance}</span> checked in
          </p>
        </div>
      </div>
    )
  } else if (focusQ && focus) {
    body = (
      <QuestionStage
        q={focusQ}
        index={focusIndex}
        results={focus.results}
        keyData={focus.key}
        checkedIn={summary.attendance}
      />
    )
  } else {
    body = (
      <div className="stage-split">
        <div className="stage-left">
          <h1 className="stage-heading">{session.title}</h1>
          <p className="stage-lede">Scan the code to join. The next question will appear here.</p>
          <p className="stage-lede">
            Or go to {host} and enter class code <strong className="mono">{session.join_code}</strong>
          </p>
        </div>
        <div className="stage-right stage-center">
          {joinUrl && (
            <div className="qr-box qr-large">
              <QRCodeSVG value={joinUrl} size={340} level="M" />
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="stage">
      <div className="stage-body">{body}</div>

      <footer className="stage-foot">
        <span>{host}</span>
        <span>
          Class code <strong className="mono">{session.join_code}</strong>
        </span>
      </footer>

      <div className="ctl-bar" role="toolbar" aria-label="Presenter controls">
        {focusQ?.status === 'open' && (
          <button className="btn btn-small" onClick={() => setStatus(focusQ.id, 'closed')}>
            Close question
          </button>
        )}
        {focusQ?.status === 'closed' && focusQ.graded && (
          <button className="btn btn-small" onClick={() => toggleReveal(focusQ)}>
            {focusQ.reveal ? 'Hide answer' : 'Show answer'}
          </button>
        )}
        <button className="btn btn-secondary btn-small" onClick={toggleAttendance}>
          {attendanceOpen ? 'Close attendance' : 'Show attendance code'}
        </button>
        <button className="btn btn-secondary btn-small" onClick={goFullscreen}>
          Full screen
        </button>
        <Link className="btn btn-quiet btn-small" href={`/instructor/${id}`}>
          Control panel
        </Link>
      </div>
    </div>
  )
}

function QuestionStage({ q, index, results, keyData, checkedIn }) {
  const total = results?.total || 0
  const revealed = q.status === 'closed' && q.reveal && q.graded && keyData
  const open = q.status === 'open'

  let rows = []
  if (q.kind === 'mc') {
    rows = (q.choices || []).map((label, i) => {
      const n = Number(results?.by_choice?.[String(i)] || 0)
      return {
        key: i,
        mark: LETTERS[i],
        label,
        n,
        isCorrect: revealed ? keyData.index === i : false,
      }
    })
  } else {
    rows = (results?.top || []).map((t, i) => ({
      key: i,
      mark: null,
      label: q.kind === 'numeric' ? formatNumber(t.answer) : t.answer,
      n: Number(t.n),
      isCorrect: revealed ? matchesKey(q, keyData, t.answer) : false,
    }))
  }
  const max = rows.reduce((m, r) => Math.max(m, r.n), 0)

  return (
    <div className="stage-split">
      <div className="stage-left">
        <p className="stage-meta">
          Question {index + 1}. {KIND_LABELS[q.kind]}
          {open ? '' : ', closed'}
        </p>
        <h1 className="stage-prompt">{q.prompt}</h1>
        {revealed && (
          <p className="stage-answer">
            Answer: <strong>{formatKey(q, keyData)}</strong>
          </p>
        )}
      </div>

      <div className="stage-right">
        {q.kind !== 'mc' && <p className="tally-caption">Most common answers</p>}
        <div className="tally">
          {rows.length === 0 && (
            <p className="tally-empty">{open ? 'Waiting for answers…' : 'No answers.'}</p>
          )}
          {rows.map((r) => (
            <div
              key={r.key}
              className={`tally-row ${r.isCorrect ? 'tally-correct' : ''} ${
                revealed && !r.isCorrect ? 'tally-dim' : ''
              }`}
            >
              {r.mark ? <span className="tally-mark">{r.mark}</span> : <span className="tally-mark" />}
              <span className="tally-label">{r.label}</span>
              <span className="tally-count">
                {r.n}
                <span className="tally-pct"> {percent(r.n, total)}%</span>
              </span>
              <span className="tally-bar" aria-hidden="true">
                <span
                  className="tally-fill"
                  style={{ width: `${max ? (r.n / max) * 100 : 0}%` }}
                />
              </span>
            </div>
          ))}
        </div>

        <div className="tally-total">
          <span>{open ? 'Answers so far' : 'Answers'}</span>
          <span className="mono">
            {total}
            {checkedIn > 0 && <span className="tally-of"> of {checkedIn} checked in</span>}
          </span>
        </div>

        {revealed && total > 0 && (
          <p className="stage-score">
            <span className="mono">{percent(results.correct, total)}%</span> answered correctly
          </p>
        )}
      </div>
    </div>
  )
}
