'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import ActivationCard from '@/components/ActivationCard'
import EmailCheck from '@/components/EmailCheck'
import CanvasSettings from '@/components/CanvasSettings'
import GameMode from '@/components/GameMode'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { parseNumeric } from '@/lib/format'
import { useProfile } from '@/lib/useProfile'

// How long a check-in code can be passed along: shown for `rotate` seconds, then good for `grace` more.
const WINDOW_PRESETS = [
  { id: 'strict', name: 'Strict', rotate: 12, grace: 6 },
  { id: 'standard', name: 'Standard', rotate: 20, grace: 10 },
  { id: 'relaxed', name: 'Relaxed', rotate: 30, grace: 20 },
]

export default function InstructorSettings() {
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'

  const [settings, setSettings] = useState(null)
  const [sections, setSections] = useState([])
  const [form, setForm] = useState({ timer: '', pp: '', pc: '', accounts: '', rotate: '20', grace: '10', history: 'scores', rank: true, wall: true, vibe: true })
  const [customWindow, setCustomWindow] = useState(false)
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState({})
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState({ defaults: '', sections: '' })

  const load = useCallback(async () => {
    const d = await api('/instructor/settings')
    setSettings(d.settings)
    setSections(d.sections)
    setForm({
      timer: String(d.settings.default_timer_seconds),
      pp: String(d.settings.default_points_participation),
      pc: String(d.settings.default_points_correct),
      accounts: d.settings.extra_accounts || '',
      rotate: String(d.settings.attendance_rotate_seconds),
      grace: String(d.settings.attendance_grace_seconds),
      history: d.settings.student_history_mode,
      rank: Boolean(d.settings.show_rank),
      wall: Boolean(d.settings.wall_enabled),
      vibe: Boolean(d.settings.vibe_check_required),
    })
    setCustomWindow(!WINDOW_PRESETS.some((w) => w.rotate === d.settings.attendance_rotate_seconds && w.grace === d.settings.attendance_grace_seconds))
  }, [])

  useEffect(() => {
    if (isInstructor) load().catch((e) => setErr((x) => ({ ...x, defaults: e.message })))
  }, [isInstructor, load])

  async function saveDefaults(e) {
    e.preventDefault()
    setErr((x) => ({ ...x, defaults: '' }))
    setMsg('')
    const timer = Number(form.timer)
    const pp = parseNumeric(form.pp)
    const pc = parseNumeric(form.pc)
    if (!Number.isInteger(timer)) return setErr((x) => ({ ...x, defaults: 'The timer must be a whole number of seconds.' }))
    if (pp === null || pc === null) return setErr((x) => ({ ...x, defaults: 'Points must be numbers.' }))
    try {
      const d = await api('/instructor/settings', {
        method: 'PUT',
        body: {
          default_timer_seconds: timer,
          default_points_participation: pp,
          default_points_correct: pc,
          extra_accounts: form.accounts,
          attendance_rotate_seconds: Number(form.rotate),
          attendance_grace_seconds: Number(form.grace),
          student_history_mode: form.history,
          show_rank: form.rank,
          wall_enabled: form.wall,
          vibe_check_required: form.vibe,
        },
      })
      setSettings(d.settings)
      setMsg('Saved. New questions will use these defaults.')
    } catch (e2) {
      setErr((x) => ({ ...x, defaults: e2.message }))
    }
  }

  async function sectionCall(fn) {
    setErr((x) => ({ ...x, sections: '' }))
    try {
      await fn()
      await load()
    } catch (e2) {
      setErr((x) => ({ ...x, sections: e2.message }))
    }
  }

  if (loading || !profile || (isInstructor && !settings && !err.defaults)) {
    return (
      <>
        <TopBar profile={profile} />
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
            <Link className="btn" href="/class">Back</Link>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap wrap-narrow stack-lg">
        <h1 className="page-title">Instructor settings</h1>

        <CanvasSettings />

        <GameMode onSaved={() => setTimeout(() => window.location.reload(), 900)} />

        <form className="card stack" onSubmit={saveDefaults}>
          <div>
            <h2 className="card-title">Question defaults</h2>
            <p className="muted">Used for any question that doesn’t set its own. Each question can still override them.</p>
          </div>
          <div className="field">
            <label htmlFor="timer">Time per question (seconds)</label>
            <input id="timer" className="input input-short" inputMode="numeric" value={form.timer} onChange={(e) => setForm({ ...form, timer: e.target.value })} />
            <p className="hint">Between 5 and 3600, or 0 for no timer. A quiz’s timer defaults to this many seconds for each question, added together.</p>
          </div>
          <div className="field">
            <label htmlFor="window">How long a check-in code works</label>
            <select
              id="window"
              className="select"
              value={customWindow ? 'custom' : (WINDOW_PRESETS.find((w) => String(w.rotate) === form.rotate && String(w.grace) === form.grace)?.id ?? 'custom')}
              onChange={(e) => {
                const preset = WINDOW_PRESETS.find((w) => w.id === e.target.value)
                if (preset) {
                  setCustomWindow(false)
                  setForm({ ...form, rotate: String(preset.rotate), grace: String(preset.grace) })
                } else setCustomWindow(true)
              }}
            >
              {WINDOW_PRESETS.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}: about {w.rotate + w.grace} seconds (a new code every {w.rotate}, the old one good for {w.grace} more)
                </option>
              ))}
              <option value="custom">Custom…</option>
            </select>
            {customWindow && (
              <div className="row row-wrap">
                <label className="field">
                  <span>New code every (seconds)</span>
                  <input className="input input-short" inputMode="numeric" value={form.rotate} onChange={(e) => setForm({ ...form, rotate: e.target.value })} />
                </label>
                <label className="field">
                  <span>Old code still works for (seconds)</span>
                  <input className="input input-short" inputMode="numeric" value={form.grace} onChange={(e) => setForm({ ...form, grace: e.target.value })} />
                </label>
              </div>
            )}
            <p className="hint">
              This is the longest a code can be passed to someone who isn’t in the room. A shorter window makes sharing harder but gives students less time to type;
              Standard works for most classes. Students’ check-in submits as soon as they type the sixth digit.
            </p>
          </div>
          <div className="field">
            <label htmlFor="history">What students see on their “My record” page</label>
            <select id="history" className="select" value={form.history} onChange={(e) => setForm({ ...form, history: e.target.value })}>
              <option value="scores">Attendance and points</option>
              <option value="attendance">Attendance only</option>
              <option value="off">Nothing (they use Canvas)</option>
            </select>
            <p className="hint">
              Points only count once you’ve shown a question’s answer, so a total never gives away which answers were wrong. Their attendance is only shown for
              classes where you took it.
            </p>
          </div>
          <fieldset className="fieldset">
            <legend>In class</legend>
            <label className="check">
              <input type="checkbox" checked={form.rank} onChange={(e) => setForm({ ...form, rank: e.target.checked })} />
              <span>
                <strong>Private rank.</strong> Each student sees where they stand (for example “3rd of 28”) on their own phone only. It counts only answers you’ve shown.
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={form.vibe} onChange={(e) => setForm({ ...form, vibe: e.target.checked })} />
              <span>
                <strong>Vibe check.</strong> After entering the attendance code, students answer “How are things going so far?” (😀 to 😞, with an optional note) before they can join. You see each answer, with names.
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={form.wall} onChange={(e) => setForm({ ...form, wall: e.target.checked })} />
              <span>
                <strong>Question wall.</strong> Students can ask anonymously and upvote each other’s questions. You can pin, mark answered, or hide any of them.
              </span>
            </label>
          </fieldset>
          <ActivationCard />
          <EmailCheck />
          <div className="field">
            <label htmlFor="accounts">Your own accounts (optional)</label>
            <textarea
              id="accounts"
              className="textarea"
              rows={4}
              placeholder={'Unearned Service Revenue | Liabilities\nFranchise Fees | Revenues'}
              value={form.accounts}
              onChange={(e) => setForm({ ...form, accounts: e.target.value })}
            />
            <p className="hint">
              Journal-entry problems let students pick from a standard list of accounts. Add any you need here, one per line, as “Name | Type” (Assets, Liabilities, Equity,
              Revenues, or Expenses). Any account that appears in an answer is added automatically.
            </p>
          </div>
          <div className="row row-wrap">
            <div className="field">
              <label htmlFor="pp">Points for answering</label>
              <input id="pp" className="input input-short" inputMode="decimal" value={form.pp} onChange={(e) => setForm({ ...form, pp: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="pc">Points for a correct answer</label>
              <input id="pc" className="input input-short" inputMode="decimal" value={form.pc} onChange={(e) => setForm({ ...form, pc: e.target.value })} />
            </div>
          </div>
          <p className="hint">With 1 and 1, every student who answers earns 1 point, and a correct answer earns 1 more. An incorrect student gets 1 of 2.</p>
          {err.defaults && <p className="error" role="alert">{err.defaults}</p>}
          {msg && <p className="saved-note" role="status">{msg}</p>}
          <div><button className="btn">Save defaults</button></div>
        </form>

        <section className="card stack">
          <div>
            <h2 className="card-title">Sections</h2>
            <p className="muted">Students pick their section once, and your class appears for them automatically. Archive a section to hide it from new sign-ups; its past scores stay.</p>
          </div>

          <ul className="session-list">
            {sections.map((s) => (
              <li key={s.id} className="session-item">
                <div className="grow">
                  {renaming[s.id] !== undefined ? (
                    <input className="input" aria-label="Section name" value={renaming[s.id]} onChange={(e) => setRenaming({ ...renaming, [s.id]: e.target.value })} />
                  ) : (
                    <span className="session-name">{s.name}</span>
                  )}
                  {s.archived && <span className="chip chip-pending" style={{ marginLeft: 8 }}>Archived</span>}
                </div>
                <div className="row row-wrap">
                  {renaming[s.id] !== undefined ? (
                    <>
                      <button className="btn btn-small" onClick={() => sectionCall(async () => { await api(`/instructor/sections/${s.id}`, { method: 'PATCH', body: { name: renaming[s.id] } }); setRenaming(({ [s.id]: _, ...rest }) => rest) })}>Save</button>
                      <button className="btn btn-secondary btn-small" onClick={() => setRenaming(({ [s.id]: _, ...rest }) => rest)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <button className="btn btn-secondary btn-small" onClick={() => setRenaming({ ...renaming, [s.id]: s.name })}>Rename</button>
                      <button className="btn btn-secondary btn-small" onClick={() => sectionCall(() => api(`/instructor/sections/${s.id}`, { method: 'PATCH', body: { archived: !s.archived } }))}>
                        {s.archived ? 'Restore' : 'Archive'}
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
            {sections.length === 0 && <li className="muted" style={{ padding: '12px 0' }}>No sections yet. Add the first one below.</li>}
          </ul>

          <form
            className="row row-wrap"
            onSubmit={(e) => {
              e.preventDefault()
              if (!newName.trim()) return
              sectionCall(async () => {
                await api('/instructor/sections', { method: 'POST', body: { name: newName } })
                setNewName('')
              })
            }}
          >
            <input className="input grow" aria-label="New section name" placeholder="Section 1 (Tue/Thu 9:30)" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn">Add section</button>
          </form>
          {err.sections && <p className="error" role="alert">{err.sections}</p>}
        </section>
      </main>
    </>
  )
}
