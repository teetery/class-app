'use client'

import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import Icon from '@/components/Icon'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { dateLabel } from '@/lib/format'
import { toCSV, toMatrix, toTSV } from '@/lib/grading'
import { moodOf } from '@/lib/vibe'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'

export default function GradesPage() {
  const { id } = useParams()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'

  const [book, setBook] = useState(null)
  const [error, setError] = useState('')
  const [perQuestion, setPerQuestion] = useState(true)
  const [section, setSection] = useState('')
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    try {
      setBook(await api(`/instructor/sessions/${id}/grades`))
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load grades.')
    }
  }, [id])

  useLive(load, { enabled: isInstructor, pollMs: 15000 })

  const sections = useMemo(() => (book ? [...new Set(book.runs.map((r) => r.section))] : []), [book])
  const view = useMemo(() => {
    if (!book) return null
    return section ? { ...book, rows: book.rows.filter((r) => r.section.split(', ').includes(section)) } : book
  }, [book, section])
  const matrix = useMemo(() => (view ? toMatrix(view, { perQuestion }) : null), [view, perQuestion])

  async function copyTable() {
    const text = toTSV(matrix)
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      document.body.removeChild(area)
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2500)
  }

  function downloadCsv() {
    const blob = new Blob([toCSV(matrix)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const safe = (book?.session.title || 'grades').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
    a.href = url
    a.download = `${safe || 'grades'}${section ? '-' + section.replace(/[^a-z0-9]+/gi, '-') : ''}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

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
      <main className="wrap wrap-wide stack-lg">
        <header className="control-head">
          <div className="grow stack" style={{ gap: 6 }}>
            <Link href={`/instructor/${id}`} className="small">Back to the session</Link>
            <h1 className="page-title">Grades{book ? `: ${book.session.title}` : ''}</h1>
            {book && (
              <p className="muted">
                {view.rows.length} {view.rows.length === 1 ? 'student' : 'students'}.{' '}
                {book.runs.map((r) => `${r.section} (${dateLabel(r.started_at)})`).join(', ') || 'No classes have been run yet.'}
              </p>
            )}
          </div>
        </header>

        <div className="row row-wrap">
          {sections.length > 1 && (
            <select className="select" style={{ width: 'auto' }} aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {sections.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <label className="check">
            <input type="checkbox" checked={perQuestion} onChange={(e) => setPerQuestion(e.target.checked)} />
            <span>Include each question</span>
          </label>
          <button className="btn" onClick={copyTable} disabled={!view}>{copied ? 'Copied' : 'Copy for spreadsheet'}</button>
          <button className="btn btn-secondary" onClick={downloadCsv} disabled={!view}>Download CSV</button>
        </div>

        {error && <p className="error" role="alert">{error}</p>}
        {!book && !error && <p className="muted">Loading…</p>}
        {book && book.runs.length > 0 && <p className="muted small">If a section ran this session more than once, each student’s best score on each question counts. A blank means that student’s class never asked the question.</p>}

        {view && view.rows.length > 0 && (
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Username</th>
                  <th scope="col">Section</th>
                  <th scope="col" className="num">Attended</th>
                  {perQuestion &&
                    view.columns.map((c) => {
                      // how many in this view said "Got it" or "I'm lost" on this question
                      const got = view.rows.filter((r) => r.confidence?.[c.id] === 'got').length
                      const lost = view.rows.filter((r) => r.confidence?.[c.id] === 'lost').length
                      return (
                        <th scope="col" className="num" key={c.id}>
                          {c.label}
                          {view.has_confidence && (
                            <span className="feeling-counts" title={`${got} said Got it, ${lost} said I'm lost`}>
                              <span className="feeling feeling-got"><Icon name="thumbs-up" label="Got it" /> {got}</span>
                              <span className="feeling feeling-lost"><Icon name="circle-question" label="Lost" /> {lost}</span>
                            </span>
                          )}
                        </th>
                      )
                    })}
                  <th scope="col" className="num">Points</th>
                  <th scope="col" className="num">Percent</th>
                  {view.has_vibe && <th scope="col" className="num">Vibe</th>}
                  {view.has_confidence && (
                    <>
                      <th scope="col" className="num"><Icon name="thumbs-up" label="Got it" /></th>
                      <th scope="col" className="num"><Icon name="circle-question" label="Lost" /></th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.name || <span className="muted">No name</span>}</th>
                    <td>{r.username}</td>
                    <td>{r.section}</td>
                    <td className="num">{r.attended ? 'Yes' : 'No'}</td>
                    {perQuestion &&
                      view.columns.map((c) => (
                        <td className="num" key={c.id}>
                          {r.scores[c.id] == null ? '–' : r.scores[c.id]}
                          {r.confidence?.[c.id] === 'got' && <span className="feeling feeling-got"><Icon name="thumbs-up" label="Got it" /></span>}
                          {r.confidence?.[c.id] === 'lost' && <span className="feeling feeling-lost"><Icon name="circle-question" label="Lost" /></span>}
                        </td>
                      ))}
                    <td className="num">{r.earned} / {r.possible}</td>
                    <td className="num">{r.percent}%</td>
                    {view.has_vibe && (
                      <td className="num" title={r.vibe_note || undefined}>
                        {r.vibe ? <span role="img" aria-label={moodOf(r.vibe)?.label}>{moodOf(r.vibe)?.emoji}</span> : '–'}
                      </td>
                    )}
                    {view.has_confidence && (
                      <>
                        <td className="num">{r.got}</td>
                        <td className="num">{r.lost}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view && view.rows.length === 0 && book.runs.length > 0 && <p className="muted">No students to show yet.</p>}
      </main>
    </>
  )
}
