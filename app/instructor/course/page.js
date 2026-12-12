'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import Icon from '@/components/Icon'
import Modal from '@/components/Modal'
import { api } from '@/lib/api'
import { moodOf } from '@/lib/vibe'
import { useProfile } from '@/lib/useProfile'

const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// The gradebook for the whole course: who they are, how often they came, how many of the available points they've
// earned, and how they said they were doing the last time.
export default function CourseGradebook() {
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'
  const [data, setData] = useState(null)
  const [section, setSection] = useState('')
  const [error, setError] = useState('')
  const [sort, setSort] = useState({ key: 'name', dir: 1 })
  const [vibes, setVibes] = useState(null) // { student, list }
  const [rescue, setRescue] = useState(null) // { student, code, expires_at }

  const load = useCallback(async () => {
    try {
      setData(await api(`/instructor/course${section ? `?section=${encodeURIComponent(section)}` : ''}`))
    } catch (e) {
      setError(e.message)
    }
  }, [section])
  useEffect(() => {
    if (isInstructor) load()
  }, [isInstructor, load])

  const rows = useMemo(() => {
    const list = [...(data?.rows || [])]
    const val = {
      name: (r) => (r.name || r.email).toLowerCase(),
      attendance: (r) => (r.classes ? r.attended / r.classes : -1),
      points: (r) => r.percent ?? -1,
      vibe: (r) => moodOf(r.vibe?.mood)?.score ?? 0,
    }[sort.key]
    list.sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.dir)
    return list
  }, [data, sort])

  async function showVibes(r) {
    try {
      const d = await api(`/instructor/students/${r.id}/vibes`)
      setVibes({ student: r, list: d.vibes })
    } catch (e) {
      setError(e.message)
    }
  }
  async function makeRescue(r) {
    try {
      setRescue({ student: r, ...(await api(`/instructor/students/${r.id}/rescue-code`, { method: 'POST' })) })
    } catch (e) {
      setError(e.message)
    }
  }
  const head = (key, label) => (
    <th scope="col" className={key === 'name' ? '' : 'num'}>
      <button type="button" className="th-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? -s.dir : 1 }))}>
        {label}
        {sort.key === key && <Icon name={sort.dir === 1 ? 'caret-up' : 'chevron-down'} />}
      </button>
    </th>
  )

  if (loading || !profile) {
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
        <main className="wrap wrap-narrow"><div className="card"><h1 className="card-title">Instructors only</h1></div></main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap wrap-wide stack-lg">
        <div className="row row-wrap between">
          <h1 className="page-title">Course gradebook</h1>
          <label className="field field-inline">
            <span>Section</span>
            <select className="select" value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {(data?.sections || []).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {!data ? (
          <p className="muted">Loading…</p>
        ) : rows.length === 0 ? (
          <div className="card"><p className="muted">No students have chosen this section yet.</p></div>
        ) : (
          <div className="table-wrap card">
            <table className="gradebook course-table">
              <thead>
                <tr>
                  {head('name', 'Student')}
                  {head('attendance', 'Attendance')}
                  {head('points', 'Points')}
                  {head('vibe', 'Vibe')}
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row" className="who-cell">
                      <strong>{r.name || r.email.split('@')[0]}</strong>
                      <span className="muted small">{r.email}{!section && r.sections.length > 0 ? ` · ${r.sections.join(', ')}` : ''}</span>
                    </th>
                    <td className="num mono">{r.classes ? `${r.attended}/${r.classes}` : '–'}</td>
                    <td className="num">
                      {r.percent === null ? '–' : (
                        <span className="pct-cell" title={`${r.earned} of ${r.possible} points`}>
                          <span className="pct-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, r.percent)}%` }} /></span>
                          <strong className="mono">{r.percent}%</strong>
                        </span>
                      )}
                    </td>
                    <td className="num">
                      {r.vibe ? (
                        <button type="button" className="vibe-btn" aria-label={`${moodOf(r.vibe.mood)?.label}. Show vibe history`} title="Show vibe history" onClick={() => showVibes(r)}>
                          {moodOf(r.vibe.mood)?.emoji}
                        </button>
                      ) : '–'}
                    </td>
                    <td className="num">
                      <button type="button" className="btn btn-quiet btn-small" title="A one-time code so this student can sign in without email" onClick={() => makeRescue(r)}>
                        <Icon name="key" /> Sign-in code
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          Attendance counts the classes where you took attendance. Points count only questions whose answers you’ve shown. <Link href="/instructor">Back to sessions</Link>
        </p>
      </main>

      {vibes && (
        <Modal title={`${vibes.student.name || vibes.student.email}: vibe history`} onClose={() => setVibes(null)}>
          {vibes.list.length === 0 ? (
            <p className="muted">No vibe checks yet.</p>
          ) : (
            <ul className="vibe-people">
              {vibes.list.map((v, i) => (
                <li key={i} className={v.mood === 'bad' || v.mood === 'not_great' ? 'vibe-concern' : ''}>
                  <span className="vibe-emoji" role="img" aria-label={moodOf(v.mood)?.label}>{moodOf(v.mood)?.emoji}</span>
                  <span>
                    <strong>{moodOf(v.mood)?.label}</strong> <span className="muted small">{when(v.at)} · {v.class_title}</span>
                    {v.note && <span className="vibe-note"> {v.note}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}

      {rescue && (
        <Modal title={`Sign-in code for ${rescue.student.name || rescue.student.email}`} onClose={() => setRescue(null)}>
          <p className="activation-code" aria-label="Sign-in code">{rescue.code}</p>
          <p className="muted">
            Give this to the student. On the sign-in screen they tap <strong>I have a code from my instructor</strong>, then enter their Pitt email and this code. It works <strong>once</strong>, for 30 minutes (until {when(rescue.expires_at)}), and only for this student.
          </p>
        </Modal>
      )}
    </>
  )
}
