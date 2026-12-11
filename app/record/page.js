'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import ReviewItem from '@/components/ReviewItem'
import { api } from '@/lib/api'
import { dateLabel, formatNumber } from '@/lib/format'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'

export default function RecordPage() {
  const { profile, loading } = useProfile()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await api('/my/history'))
      setError('')
    } catch (err) {
      setError(err.retryable ? 'We couldn’t reach the server. This will try again.' : err.message)
      throw err
    }
  }, [])

  // answers get shown during class, so the record can change while the page is open
  useLive(load, { enabled: Boolean(profile), pollMs: 30000 })

  if (loading || !profile) {
    return (
      <>
        <TopBar />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap wrap-narrow stack-lg">
        <div>
          <h1 className="page-title">My record</h1>
          <p className="muted">Your attendance and points, class by class.</p>
        </div>

        {error && !data && <p className="error" role="alert">{error}</p>}
        {!data && !error && <p className="muted">Loading…</p>}

        {data?.mode === 'off' && (
          <div className="card stack">
            <h2 className="card-title">Not turned on</h2>
            <p className="muted">Your instructor hasn’t turned on this page. Your grades are in Canvas.</p>
            <Link className="btn" href="/class">Back to class</Link>
          </div>
        )}

        {data && data.mode !== 'off' && (
          <>
            <RecordSummary totals={data.totals} mode={data.mode} />
            {data.totals.missed.length > 0 && (
              <section className="stack">
                <h2 className="section-title">Classes you missed</h2>
                <ul className="missed-list">
                  {data.totals.missed.map((m) => (
                    <li key={m.session_id}>
                      <strong>{m.title}</strong> <span className="muted">{dateLabel(m.started_at)}</span>
                    </li>
                  ))}
                </ul>
                <p className="muted small">Think a mistake was made? Check with your instructor.</p>
              </section>
            )}

            <section className="stack">
              <h2 className="section-title">Class by class</h2>
              {data.sessions.length === 0 ? (
                <div className="card waiting">
                  <p className="waiting-title">Nothing here yet</p>
                  <p className="muted">After your first class, it shows up here.</p>
                </div>
              ) : (
                <ul className="record-list">
                  {data.sessions.map((s) => (
                    <SessionRecord key={s.session_id} s={s} mode={data.mode} />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </>
  )
}

function Stat({ label, big, sub }) {
  return (
    <div className="stat">
      <p className="stat-label">{label}</p>
      <p className="stat-big">{big}</p>
      {sub && <p className="stat-sub">{sub}</p>}
    </div>
  )
}

function RecordSummary({ totals, mode }) {
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)
  return (
    <section className="stack">
      <div className="stat-grid">
        {totals.classes_with_attendance > 0 ? (
          <Stat
            label="Attendance"
            big={`${totals.attended} of ${totals.classes_with_attendance}`}
            sub={`classes (${pct(totals.attended, totals.classes_with_attendance)}%)`}
          />
        ) : (
          <Stat label="Attendance" big="–" sub="No attendance taken yet" />
        )}
        {mode === 'scores' && (
          <Stat
            label="Points so far"
            big={totals.possible ? `${formatNumber(totals.earned)} of ${formatNumber(totals.possible)}` : '–'}
            sub={totals.possible ? `${formatNumber(totals.percent)}%` : 'Nothing released yet'}
          />
        )}
      </div>
      {mode === 'scores' && totals.held_back > 0 && (
        <p className="notice">
          {totals.held_back} {totals.held_back === 1 ? 'question isn’t' : 'questions aren’t'} counted yet. A question counts once your instructor has shown its answer.
        </p>
      )}
    </section>
  )
}

function SessionRecord({ s, mode }) {
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState(null)
  const [err, setErr] = useState('')

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && !detail) {
      try {
        setDetail(await api(`/my/history/${s.session_id}`))
      } catch (e) {
        setErr(e.message)
      }
    }
  }

  const attendance =
    s.attended === null ? (
      <span className="chip chip-pending">Attendance not taken</span>
    ) : s.attended ? (
      <span className="chip chip-live">Present</span>
    ) : (
      <span className="chip chip-absent">Absent</span>
    )

  return (
    <li className="record-item">
      <div className="record-head">
        <div className="grow stack" style={{ gap: 6 }}>
          <span className="row row-wrap" style={{ gap: 8 }}>
            <span className="session-name">{s.title}</span>
            {s.status === 'live' && <span className="chip chip-live">Live now</span>}
            {s.mode === 'quiz' && <span className="chip chip-quiz">Quiz</span>}
          </span>
          <span className="muted small">
            {dateLabel(s.started_at)} · {s.sections.join(', ')}
          </span>
          <span className="row row-wrap" style={{ gap: 8 }}>{attendance}</span>
        </div>
        {mode === 'scores' && (
          <div className="record-score">
            {s.released > 0 ? (
              <>
                <span className="record-points">{formatNumber(s.earned)}<span className="count-of"> / {formatNumber(s.possible)}</span></span>
                <span className="muted small">{formatNumber(s.percent)}%</span>
              </>
            ) : (
              <span className="muted small">{s.asked > 0 ? 'Not released yet' : 'No questions'}</span>
            )}
          </div>
        )}
      </div>

      {mode === 'scores' && s.held_back > 0 && s.released > 0 && (
        <p className="muted small">{s.held_back} more {s.held_back === 1 ? 'question isn’t' : 'questions aren’t'} counted until the answer is shown.</p>
      )}

      {mode === 'scores' && s.released > 0 && (
        <div>
          <button type="button" className="btn btn-secondary btn-small" aria-expanded={open} onClick={toggle}>
            {open ? 'Hide my answers' : 'Review my answers'}
          </button>
        </div>
      )}

      {open && (
        <div className="stack">
          {err && <p className="error" role="alert">{err}</p>}
          {!detail && !err && <p className="muted">Loading…</p>}
          {detail && (
            <ul className="review-list">
              {detail.questions.map((x) => (
                <ReviewItem key={x.question.id} q={x.question} response={x.response} correct={x.key} review={x.review} explanation={x.explanation} />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}
