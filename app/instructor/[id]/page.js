'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import { promptSummary } from '@/lib/promptBlocks'
import QuestionForm from '@/components/QuestionForm'
import QuestionTextEditor from '@/components/QuestionTextEditor'
import { api } from '@/lib/api'
import { KIND_LABELS, dateLabel, formatKey, isSim, pointsLabel } from '@/lib/format'
import { buildEnv, renderText } from '@/lib/sim'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'

// Questions with their own numbers, formulas, or a scenario are edited as text; the simple form can't hold them.
const needsText = (q) => isSim(q) || q.kind === 'match' || q.kind === 'sort' || q.multi || q.defs.length > 0 || Boolean(q.scenario_id) || (q.kind === 'numeric' && typeof q.correct?.value === 'string')

// The question as one sample student would see it.
function examplePrompt(q, scenarios) {
  try {
    const sc = q.scenario_id ? scenarios.find((s) => s.id === q.scenario_id) : null
    if (!q.defs.length && !sc) return q.prompt
    return renderText(q.prompt, buildEnv({ id: q.id, defs: q.defs, same: q.same }, sc, 'example'))
  } catch {
    return q.prompt
  }
}

function timerLabel(q, settings) {
  if (q.timer_seconds === 0) return 'no timer'
  if (q.timer_seconds == null) return settings.default_timer_seconds ? `${settings.default_timer_seconds}s (default)` : 'no timer (default)'
  return `${q.timer_seconds}s`
}

export default function SessionEditor() {
  const { id } = useParams()
  const router = useRouter()
  const { profile, loading } = useProfile()
  const isInstructor = profile?.role === 'instructor'

  const [data, setData] = useState(null)
  const [missing, setMissing] = useState(false)
  const [tab, setTab] = useState(null) // until chosen: the paste box for an empty session, otherwise the list
  const [editingId, setEditingId] = useState(null)
  const [focusId, setFocusId] = useState(null)
  const [sectionId, setSectionId] = useState('')
  const [renaming, setRenaming] = useState(null)
  const [error, setError] = useState('')
  const [clash, setClash] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await api(`/instructor/sessions/${id}`))
    } catch (err) {
      if (err.status === 404) setMissing(true)
      else throw err
    }
  }, [id])

  useLive(load, { enabled: isInstructor, pollMs: 10000 })

  useEffect(() => {
    if (!data) return
    const saved = window.localStorage.getItem('pc_section')
    setSectionId((cur) => cur || (data.sections.some((x) => x.id === saved) ? saved : data.sections.length === 1 ? data.sections[0].id : ''))
  }, [data])

  async function startClass() {
    setError('')
    setClash(null)
    if (!sectionId) return setError('Choose a section first.')
    setBusy(true)
    try {
      window.localStorage.setItem('pc_section', sectionId)
      const { run } = await api(`/instructor/sessions/${id}/runs`, { method: 'POST', body: { section_id: sectionId } })
      router.push(`/instructor/runs/${run.id}`)
    } catch (err) {
      setError(err.message)
      if (err.details?.run_id) setClash(err.details.run_id)
      setBusy(false)
    }
  }

  async function removeRun(run) {
    if (!window.confirm(`Delete the ${run.section_name} class and everything students answered in it? This can’t be undone.`)) return
    try {
      await api(`/instructor/runs/${run.id}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function removeQuestion(q) {
    const msg = q.answer_count > 0 ? `Delete this question and its ${q.answer_count} answers? This can’t be undone.` : 'Delete this question?'
    if (!window.confirm(msg)) return
    try {
      await api(`/instructor/questions/${q.id}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function saveTitle() {
    try {
      await api(`/instructor/sessions/${id}`, { method: 'PATCH', body: { title: renaming } })
      setRenaming(null)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function deleteSession() {
    if (!window.confirm('Delete this whole session, its questions, and every score from it? This can’t be undone.')) return
    try {
      await api(`/instructor/sessions/${id}`, { method: 'DELETE' })
      router.push('/instructor')
    } catch (err) {
      setError(err.message)
    }
  }

  if (loading || !profile) {
    return (
      <>
        <TopBar />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }
  if (!isInstructor || missing) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">{missing ? 'Session not found' : 'Instructors only'}</h1>
            <Link className="btn" href={isInstructor ? '/instructor' : '/class'}>Back</Link>
          </div>
        </main>
      </>
    )
  }
  if (!data) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }

  const { session, questions, runs, sections, settings, scenarios } = data
  const liveRun = runs.find((r) => r.status === 'live')
  const isQuiz = session.mode === 'quiz'
  const activeTab = tab ?? (questions.length === 0 ? 'text' : 'questions')

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap stack-lg">
        <header className="control-head">
          <div className="grow stack" style={{ gap: 8 }}>
            <div className="row row-wrap" style={{ gap: 8 }}>
              <span className={`chip ${isQuiz ? 'chip-quiz' : ''}`}>{isQuiz ? 'Quiz' : 'Live questions'}</span>
              <Link href="/instructor" className="small">All sessions</Link>
            </div>
            {renaming !== null ? (
              <div className="row row-wrap">
                <input className="input grow" aria-label="Session name" value={renaming} onChange={(e) => setRenaming(e.target.value)} />
                <button className="btn btn-small" onClick={saveTitle}>Save</button>
                <button className="btn btn-secondary btn-small" onClick={() => setRenaming(null)}>Cancel</button>
              </div>
            ) : (
              <h1 className="page-title">
                {session.title}{' '}
                <button className="btn btn-quiet btn-small" onClick={() => setRenaming(session.title)}>Rename</button>
              </h1>
            )}
          </div>
          <Link className="btn btn-secondary" href={`/instructor/${id}/grades`}>Grades</Link>
        </header>

        {error && (
          <p className="error" role="alert">
            {error}{' '}
            {clash && <Link href={`/instructor/runs/${clash}`}>Go to that class</Link>}
          </p>
        )}

        <section className="card-compact start-bar">
          {sections.length === 0 ? (
            <p className="notice">
              You haven’t added any sections yet. <Link href="/instructor/settings">Add your sections first</Link>.
            </p>
          ) : liveRun ? (
            <div className="row spread row-wrap">
              <p><span className="chip chip-live">Live</span> <strong>{liveRun.section_name}</strong> is running this {isQuiz ? 'quiz' : 'session'} now.</p>
              <Link className="btn btn-small" href={`/instructor/runs/${liveRun.id}`}>Control panel</Link>
            </div>
          ) : (
            <div className="row row-wrap">
              <strong>Teach this {isQuiz ? 'quiz' : 'session'}:</strong>
              <select className="select grow" style={{ maxWidth: 380 }} aria-label="Section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); window.localStorage.setItem('pc_section', e.target.value) }}>
                <option value="">Choose a section…</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <button className="btn btn-small" disabled={busy || questions.length === 0} onClick={startClass}>
                {busy ? 'Starting…' : 'Start class'}
              </button>
              {questions.length === 0 && <span className="muted small">Add some questions first.</span>}
            </div>
          )}
        </section>

        <div>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={activeTab === 'questions'} className={`tab ${activeTab === 'questions' ? 'tab-active' : ''}`} onClick={() => setTab('questions')}>
              Questions ({questions.length})
            </button>
            <button role="tab" aria-selected={activeTab === 'text'} className={`tab ${activeTab === 'text' ? 'tab-active' : ''}`} onClick={() => { setFocusId(null); setTab('text') }}>
              Edit as text
            </button>
          </div>
        </div>

        {activeTab === 'text' ? (
          <QuestionTextEditor sessionId={id} settings={settings} onChanged={load} focusId={focusId} />
        ) : (
          <div className="grid-2">
            <section className="stack">
              {isQuiz && <p className="notice">In a quiz, students see every question at once and share one timer. It starts at the total of each question’s time limit, and you can change it when you start.</p>}
              {questions.length === 0 ? (
                <p className="muted">No questions yet. Add one here, or paste a whole list on the “Edit as text” tab.</p>
              ) : (
                <ol className="qlist">
                  {questions.map((q, i) =>
                    editingId === q.id ? (
                      <li key={q.id} style={{ padding: '16px 0' }}>
                        <QuestionForm
                          settings={settings}
                          initial={q}
                          submitLabel="Save changes"
                          onCancel={() => setEditingId(null)}
                          onSubmit={async (body) => {
                            await api(`/instructor/questions/${q.id}`, { method: 'PUT', body })
                            setEditingId(null)
                            await load()
                          }}
                        />
                      </li>
                    ) : (
                      <li key={q.id} className="qrow">
                        <div className="qrow-head">
                          <span className="qrow-num">Q{i + 1}</span>
                          <p className="qrow-prompt">{promptSummary(examplePrompt(q, scenarios))}{q.image ? ' [picture]' : ''}</p>
                        </div>
                        <p className="muted small qrow-meta">
                          {q.scenario_id && <><span className="chip chip-pending">{scenarios.find((s) => s.id === q.scenario_id)?.title}</span>{' '}</>}
                          {KIND_LABELS[q.kind]}. {pointsLabel(q)}. {timerLabel(q, settings)}.
                          {q.answer_count > 0 && <> {q.answer_count} {q.answer_count === 1 ? 'answer' : 'answers'} so far.</>}
                        </p>
                        <p className="key-line qrow-meta small">
                          {q.correct ? <>Answer: <strong>{formatKey(q, q.correct)}</strong></> : <span className="muted">No right answer</span>}
                          {q.defs.length > 0 && <span className="muted"> Random numbers for each student.</span>}
                        </p>
                        {q.explanation && <p className="muted small qrow-meta">Explanation: {q.explanation}</p>}
                        <div className="row row-wrap qrow-actions">
                          {needsText(q) ? (
                            <button className="btn btn-secondary btn-small" onClick={() => { setFocusId(q.id); setTab('text') }}>Edit as text</button>
                          ) : (
                            <button className="btn btn-secondary btn-small" onClick={() => setEditingId(q.id)}>Edit</button>
                          )}
                          <button className="btn btn-quiet btn-small btn-danger-text" onClick={() => removeQuestion(q)}>Delete</button>
                        </div>
                      </li>
                    )
                  )}
                </ol>
              )}
              <div>
                <button className="btn btn-quiet btn-danger-text btn-small" onClick={deleteSession}>Delete this session</button>
              </div>
            </section>

            <aside className="sticky-col stack-lg">
              <div className="card-flat stack">
                <strong>Accounting problems</strong>
                <p className="muted small">Journal entries, adjusting entries, T-accounts, and financial statements, with their own numbers for every student.</p>
                <button className="btn btn-secondary btn-small" onClick={() => { setFocusId(null); setTab('text') }}>Add an accounting problem</button>
              </div>
              <QuestionForm
                settings={settings}
                onSubmit={async (body) => {
                  await api(`/instructor/sessions/${id}/questions`, { method: 'POST', body })
                  await load()
                }}
              />
            </aside>
          </div>
        )}

        {runs.length > 0 && (
          <details className="help">
            <summary>Past and current classes ({runs.length})</summary>
            <div className="stack" style={{ marginTop: 12 }}>
            <ul className="session-list">
              {runs.map((r) => (
                <li key={r.id} className="session-item">
                  <div className="grow">
                    <span className="session-name">{r.section_name}</span>{' '}
                    <span className={`chip ${r.status === 'live' ? 'chip-live' : 'chip-ended'}`}>{r.status === 'live' ? 'Live' : 'Ended'}</span>
                    <div className="muted small">{dateLabel(r.started_at)}. {r.attendance} checked in</div>
                  </div>
                  <div className="row row-wrap">
                    <Link className="btn btn-secondary btn-small" href={`/instructor/runs/${r.id}`}>{r.status === 'live' ? 'Control panel' : 'View'}</Link>
                    <button className="btn btn-quiet btn-small btn-danger-text" onClick={() => removeRun(r)} disabled={r.status === 'live'}>Delete</button>
                  </div>
                </li>
              ))}
            </ul>
            </div>
          </details>
        )}
      </main>
    </>
  )
}
