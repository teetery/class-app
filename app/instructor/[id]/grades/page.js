'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import { api } from '@/lib/api'
import { buildGradebook, toCSV, toMatrix, toTSV } from '@/lib/grading'
import { useProfile } from '@/lib/useProfile'

export default function GradesPage() {
  const { id } = useParams()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'

  const [session, setSession] = useState(null)
  const [raw, setRaw] = useState(null)
  const [error, setError] = useState('')
  const [perQuestion, setPerQuestion] = useState(true)
  const [copied, setCopied] = useState(false)

  const load = useCallback(async () => {
    setError('')
    try {
      const d = await api(`/instructor/sessions/${id}/grades`)
      setSession(d.session)
      setRaw({
        questions: d.questions,
        responses: d.responses,
        attendance: d.attendance,
        profiles: d.profiles,
      })
    } catch (err) {
      setError(err.message || 'Could not load grades.')
    }
  }, [id])

  useEffect(() => {
    if (isInstructor) load()
  }, [isInstructor, load])

  const book = useMemo(() => (raw ? buildGradebook(raw) : null), [raw])
  const matrix = useMemo(() => (book ? toMatrix(book, { perQuestion }) : null), [book, perQuestion])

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
    const safe = (session?.title || 'grades').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
    a.href = url
    a.download = `${safe || 'grades'}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading) {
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
            <Link className="btn" href="/join">Go to student view</Link>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile}>
        <Link className="btn btn-quiet btn-small" href={`/instructor/${id}`}>Back to session</Link>
      </TopBar>
      <main className="wrap wrap-wide stack-lg">
        <header className="control-head">
          <div className="grow">
            <h1 className="page-title">Grades{session ? `: ${session.title}` : ''}</h1>
            {book && (
              <p className="muted">
                {book.rows.length} {book.rows.length === 1 ? 'student' : 'students'},{' '}
                {book.possible} points possible
              </p>
            )}
          </div>
          <div className="row row-wrap">
            <label className="check">
              <input
                type="checkbox"
                checked={perQuestion}
                onChange={(e) => setPerQuestion(e.target.checked)}
              />
              <span>Include each question</span>
            </label>
            <button className="btn" onClick={copyTable} disabled={!book}>
              {copied ? 'Copied' : 'Copy for spreadsheet'}
            </button>
            <button className="btn btn-secondary" onClick={downloadCsv} disabled={!book}>
              Download CSV
            </button>
          </div>
        </header>

        {error && <p className="error" role="alert">{error}</p>}
        {!book && !error && <p className="muted">Loading…</p>}

        {book && book.rows.length === 0 && (
          <p className="muted">No one has checked in or answered yet.</p>
        )}

        {book && book.rows.length > 0 && (
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Username</th>
                  <th scope="col" className="num">Attended</th>
                  {perQuestion &&
                    book.columns.map((c) => (
                      <th scope="col" className="num" key={c.q.id}>{c.label}</th>
                    ))}
                  <th scope="col" className="num">Points</th>
                  <th scope="col" className="num">Percent</th>
                </tr>
              </thead>
              <tbody>
                {book.rows.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.name || <span className="muted">No name</span>}</th>
                    <td>{r.username}</td>
                    <td className="num">{r.attended ? 'Yes' : 'No'}</td>
                    {perQuestion &&
                      book.columns.map((c) => (
                        <td className="num" key={c.q.id}>
                          {r.scores[c.q.id] === undefined ? '–' : r.scores[c.q.id]}
                        </td>
                      ))}
                    <td className="num">{r.earned}</td>
                    <td className="num">{r.percent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  )
}
