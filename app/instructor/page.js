'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import CourseText from '@/components/CourseText'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'
import { dateLabel } from '@/lib/format'
import { useProfile } from '@/lib/useProfile'

const MODES = [
  { id: 'live', name: 'Live questions', blurb: 'Ask one question at a time and watch answers come in.' },
  { id: 'quiz', name: 'Quiz', blurb: 'Show every question at once, with one timer for the whole thing.' },
]

export default function InstructorHome() {
  const router = useRouter()
  const { profile, loading } = useProfile()
  const [sessions, setSessions] = useState(null)
  const [title, setTitle] = useState('')
  const [mode, setMode] = useState('live')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sections, setSections] = useState(null)
  const [sectionId, setSectionId] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [starting, setStarting] = useState(null)
  const [clash, setClash] = useState(null)
  const [groups, setGroups] = useState([])
  const [expanded, setExpanded] = useState({}) // every group starts collapsed
  const [editing, setEditing] = useState(null) // the group being edited, or 'new'
  const [courseText, setCourseText] = useState(null) // { group } to import/export a group, {} to import a new course
  const [newGroup, setNewGroup] = useState('')
  const [groupFor, setGroupFor] = useState('') // where a new session goes
  const [groupSection, setGroupSection] = useState({}) // the section chosen in a group that is taught to several

  const isInstructor = profile?.role === 'instructor'

  const load = useCallback(async () => {
    try {
      const [a, g] = await Promise.all([api('/instructor/sessions'), api('/instructor/groups')])
      setSessions(a.sessions)
      setGroups(g.groups)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    if (!isInstructor) return
    load()
    api('/sections')
      .then(({ sections: list }) => {
        setSections(list)
        // the section you taught last time, or the only one there is
        const saved = window.localStorage.getItem('pc_section')
        setSectionId(list.some((x) => x.id === saved) ? saved : list.length === 1 ? list[0].id : '')
      })
      .catch(() => setSections([]))
  }, [isInstructor, load])

  // The section a session is taught to: its group's (the only one, or the one chosen for the group), else the general choice.
  function sectionOf(session) {
    const g = groups.find((x) => x.id === session.group_id)
    if (g && g.section_ids.length === 1) return g.section_ids[0]
    if (g && g.section_ids.length > 1) return groupSection[g.id] || window.localStorage.getItem(`pc_section_${g.id}`) || ''
    return sectionId
  }

  async function startClass(session) {
    setError('')
    setClash(null)
    const chosen = sectionOf(session)
    if (!chosen) return setError('Choose which section you’re teaching first.')
    setStarting(session.id)
    try {
      window.localStorage.setItem('pc_section', chosen)
      const { run } = await api(`/instructor/sessions/${session.id}/runs`, { method: 'POST', body: { section_id: chosen } })
      router.push(`/instructor/runs/${run.id}`)
    } catch (err) {
      setError(err.message)
      if (err.details?.run_id) setClash(err.details.run_id)
      setStarting(null)
    }
  }

  async function saveGroup(g, patch) {
    setError('')
    try {
      if (g === 'new') await api('/instructor/groups', { method: 'POST', body: patch })
      else await api(`/instructor/groups/${g.id}`, { method: 'PATCH', body: patch })
      setEditing(null)
      setNewGroup('')
      await load()
    } catch (err) {
      setError(err.message)
    }
  }
  async function removeGroup(g) {
    if (!window.confirm(`Delete the group “${g.name}”? Its sessions are kept and move to Ungrouped.`)) return
    await api(`/instructor/groups/${g.id}`, { method: 'DELETE' })
    await load()
  }
  // Wipe test data, or remove a session altogether. Each says exactly what would be lost first.
  async function clearSession(s) {
    const lost = `${s.runs.length} ${s.runs.length === 1 ? 'class' : 'classes'}, ${s.response_count} ${s.response_count === 1 ? 'answer' : 'answers'}, and ${s.checkin_count} ${s.checkin_count === 1 ? 'check-in' : 'check-ins'}`
    const live = s.runs.some((r) => r.status === 'live') ? '\n\nA class is running right now. It will be ended and removed.' : ''
    if (!window.confirm(`Clear everything students did in “${s.title}”?\n\nThis removes ${lost}. The questions stay. This can’t be undone.${live}`)) return
    setError('')
    try {
      await api(`/instructor/sessions/${s.id}/clear`, { method: 'POST' })
      await load()
    } catch (err) {
      setError(err.message)
    }
  }
  async function removeSession(s) {
    const lost = s.runs.length ? ` It also removes ${s.runs.length} ${s.runs.length === 1 ? 'class' : 'classes'} and ${s.response_count} ${s.response_count === 1 ? 'answer' : 'answers'}.` : ''
    const live = s.runs.some((r) => r.status === 'live') ? '\n\nA class is running right now. It will be ended and removed.' : ''
    if (!window.confirm(`Delete “${s.title}” and its ${s.question_count} ${s.question_count === 1 ? 'question' : 'questions'}?${lost} This can’t be undone.${live}`)) return
    setError('')
    try {
      await api(`/instructor/sessions/${s.id}?force=1`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError(err.message)
    }
  }
  async function moveSession(session, groupId) {
    setError('')
    try {
      await api(`/instructor/sessions/${session.id}`, { method: 'PATCH', body: { group_id: groupId || null } })
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  async function create(e) {
    e.preventDefault()
    setError('')
    if (!title.trim()) return setError('Give the session a name.')
    setBusy(true)
    try {
      const { session } = await api('/instructor/sessions', { method: 'POST', body: { title, mode } })
      if (groupFor) await api(`/instructor/sessions/${session.id}`, { method: 'PATCH', body: { group_id: groupFor } })
      router.push(`/instructor/${session.id}`)
    } catch (err) {
      setError(err.message)
      setBusy(false)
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

  if (!isInstructor) {
    return (
      <>
        <TopBar profile={profile} />
        <main className="wrap wrap-narrow">
          <div className="card stack">
            <h1 className="card-title">Instructors only</h1>
            <p className="muted">Your account is a student account.</p>
            <Link className="btn" href="/class">Go to your class</Link>
          </div>
        </main>
      </>
    )
  }

  const liveClasses = (sessions || []).flatMap((x) => x.runs.filter((r) => r.status === 'live').map((r) => ({ ...r, title: x.title })))

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap stack-lg">
        {liveClasses.length > 0 && (
          <section className="live-banner" aria-label="Classes running now">
            {liveClasses.map((r) => (
              <div key={r.id} className="live-banner-row">
                <span>
                  <span className="chip chip-live">Live now</span>{' '}
                  <strong>{r.title}</strong> <span className="muted">· {r.section_name}</span>
                </span>
                <span className="row row-wrap">
                  <Link className="btn" href={`/instructor/runs/${r.id}`}>Control panel</Link>
                  <a className="btn btn-secondary" href={`/present/${r.id}`} target="_blank" rel="noopener noreferrer">Projector view</a>
                </span>
              </div>
            ))}
          </section>
        )}

        <section className="stack">
          <div className="row spread row-wrap">
            <h1 className="section-title">Your sessions</h1>
            <span className="row row-wrap">
              <button type="button" className="btn btn-small" aria-expanded={showNew || sessions?.length === 0} onClick={() => setShowNew((v) => !v)}>+ New session</button>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setEditing(editing === 'new' ? null : 'new')}>
                <Icon name="folder" /> New group
              </button>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setCourseText({})}>
                <Icon name="download" /> Import a course
              </button>
              <Link className="btn btn-secondary btn-small" href="/instructor/settings">Defaults and sections</Link>
            </span>
          </div>

          {editing === 'new' && (
            <GroupEditor sections={sections || []} initial={{ name: newGroup, section_ids: [] }} onSave={(patch) => saveGroup('new', patch)} onCancel={() => setEditing(null)} />
          )}

          {(showNew || sessions?.length === 0) && (
            <form className="card stack" onSubmit={create}>
              <h2 className="card-title">New session</h2>
              <div className="field">
                <label htmlFor="title">Name</label>
                <input id="title" className="input" placeholder="Week 5: Accruals" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              {groups.length > 0 && (
                <div className="field">
                  <label htmlFor="grp">Group</label>
                  <select id="grp" className="select" value={groupFor} onChange={(e) => setGroupFor(e.target.value)}>
                    <option value="">Ungrouped</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <fieldset className="fieldset">
                <legend>Type</legend>
                <div className="mode-picker">
                  {MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={mode === m.id}
                      className={`mode-option ${mode === m.id ? 'mode-selected' : ''}`}
                      onClick={() => setMode(m.id)}
                    >
                      <strong>{m.name}</strong>
                      <span>{m.blurb}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
              <div>
                <button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create session'}</button>
              </div>
            </form>
          )}

          {error && (
            <p className="error" role="alert">
              {error} {clash && <Link href={`/instructor/runs/${clash}`}>Go to that class</Link>}
            </p>
          )}

          {sessions !== null && sessions.some((x) => !x.group_id) && (
            <div className="teaching-bar">
              {sections && sections.length > 0 ? (
                <label className="row row-wrap" style={{ gap: 10 }}>
                  <strong>Teaching:</strong>
                  <select className="select" style={{ maxWidth: 360 }} aria-label="Section you are teaching" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                    <option value="">Choose a section…</option>
                    {sections.map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </select>
                </label>
              ) : sections ? (
                <p className="notice">Add your sections first, then you can start classes from here. <Link href="/instructor/settings">Add sections</Link></p>
              ) : null}
            </div>
          )}

          {sessions === null ? (
            <p className="muted">Loading…</p>
          ) : sessions.length === 0 && groups.length === 0 ? (
            <p className="muted">No sessions yet. Name your first one above.</p>
          ) : (
            <div className="groups">
              {groups.map((g) => (
                <GroupBlock key={g.id} group={g} sections={sections || []} open={Boolean(expanded[g.id])} onToggle={() => setExpanded((e) => ({ ...e, [g.id]: !e[g.id] }))} sessions={sessions.filter((x) => x.group_id === g.id)} editing={editing === g.id} onEdit={() => setEditing(editing === g.id ? null : g.id)} onSave={(patch) => saveGroup(g, patch)} onDelete={() => removeGroup(g)} onText={() => setCourseText({ group: g })} groupSection={groupSection[g.id] || (typeof window !== 'undefined' ? window.localStorage.getItem(`pc_section_${g.id}`) : '') || ''} onGroupSection={(v) => { setGroupSection((m) => ({ ...m, [g.id]: v })); window.localStorage.setItem(`pc_section_${g.id}`, v) }} row={(s) => <SessionRow key={s.id} s={s} groups={groups} starting={starting} onStart={() => startClass(s)} onMove={(id) => moveSession(s, id)} onClear={() => clearSession(s)} onDelete={() => removeSession(s)} />} />
              ))}
              {(groups.length === 0 || sessions.some((x) => !x.group_id)) && (
                <GroupBlock group={{ id: 'none', name: groups.length ? 'Ungrouped' : 'Your sessions', section_ids: [] }} plain={groups.length === 0} sections={[]} open={groups.length === 0 || Boolean(expanded.none)} onToggle={() => setExpanded((e) => ({ ...e, none: !e.none }))} sessions={sessions.filter((x) => !x.group_id)} row={(s) => <SessionRow key={s.id} s={s} groups={groups} starting={starting} onStart={() => startClass(s)} onMove={(id) => moveSession(s, id)} onClear={() => clearSession(s)} onDelete={() => removeSession(s)} />} />
              )}
            </div>
          )}
        </section>
      </main>
      {courseText && <CourseText group={courseText.group || null} onClose={() => setCourseText(null)} onDone={load} />}
    </>
  )
}

// ---------------------------------------------------------------------------

function SessionRow({ s, groups, starting, onStart, onMove, onClear, onDelete }) {
  const live = s.runs.find((r) => r.status === 'live')
  return (
    <li className="session-item">
      <div className="grow stack" style={{ gap: 6 }}>
        <span className="row row-wrap" style={{ gap: 8 }}>
          <Link href={`/instructor/${s.id}`} className="session-name">{s.title}</Link>
          {s.mode === 'quiz' && <span className="chip chip-quiz">Quiz</span>}
          {live && <span className="chip chip-live">Live: {live.section_name}</span>}
        </span>
        <span className="muted small">
          {s.question_count} {s.question_count === 1 ? 'question' : 'questions'}
          {s.runs.length > 0 && <>. Run for {[...new Set(s.runs.map((r) => r.section_name))].join(', ')}</>}
          {' '}({dateLabel(s.created_at)})
        </span>
      </div>
      <div className="row row-wrap">
        {live ? (
          <Link className="btn btn-small" href={`/instructor/runs/${live.id}`}>Control panel</Link>
        ) : (
          <button className="btn btn-small" disabled={starting === s.id || s.question_count === 0} title={s.question_count === 0 ? 'Add questions first' : undefined} onClick={onStart}>
            {starting === s.id ? 'Starting…' : 'Start class'}
          </button>
        )}
        <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}`}>Edit</Link>
        <Link className="btn btn-secondary btn-small" href={`/instructor/${s.id}/grades`}>Grades</Link>
        <button type="button" className="btn btn-quiet btn-small" disabled={s.runs.length === 0} title={s.runs.length === 0 ? 'Nothing to clear: no class has been run yet' : 'Remove every answer, check-in and vibe from this session. Keeps the questions.'} onClick={onClear}>
          <Icon name="eraser" /> Clear responses
        </button>
        <button type="button" className="btn btn-quiet btn-small btn-danger-text" title="Delete this session, its questions, and everything students did in it" onClick={onDelete}>
          <Icon name="trash" /> Delete
        </button>
        {groups.length > 0 && (
          <select className="select select-small" aria-label={`Move “${s.title}” to a group`} value={s.group_id || ''} onChange={(e) => onMove(e.target.value)}>
            <option value="">Ungrouped</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        )}
      </div>
    </li>
  )
}

// One group, as an accordion: closed until opened. Its header shows the sections it is taught to.
function GroupBlock({ group, sections, sessions, open, plain = false, onToggle, editing = false, onEdit, onSave, onDelete, onText, groupSection, onGroupSection, row }) {
  const names = group.section_ids.map((id) => sections.find((x) => x.id === id)?.name).filter(Boolean)
  const live = sessions.some((x) => x.runs.some((r) => r.status === 'live'))
  if (plain) return <ul className="session-list">{sessions.map(row)}</ul>
  return (
    <section className={`group ${open ? 'is-open' : ''}`}>
      <div className="group-head">
        <button type="button" className="group-toggle" aria-expanded={open} aria-controls={`group-${group.id}`} onClick={onToggle}>
          <Icon name="chevron-right" />
          <Icon name={open ? 'folder-open' : 'folder'} />
          <strong className="group-name">{group.name}</strong>
          <span className="muted small">{sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}</span>
          {live && <span className="chip chip-live">Live</span>}
        </button>
        {names.length > 0 && <span className="group-sections">{names.map((n) => <span key={n} className="chip">{n}</span>)}</span>}
        {onText && (
          <button type="button" className="btn btn-quiet btn-small" title="Copy every session and question as text, or paste changes back" onClick={onText}>
            <Icon name="file-export" /> Import / export
          </button>
        )}
        {onEdit && (
          <button type="button" className="btn btn-quiet btn-small btn-icon" aria-label={`Edit group ${group.name}`} title="Rename, set sections, or delete" onClick={onEdit}>
            <Icon name="pen" />
          </button>
        )}
      </div>
      {editing && <GroupEditor sections={sections} initial={group} onSave={onSave} onCancel={onEdit} onDelete={onDelete} />}
      <div id={`group-${group.id}`} hidden={!open} className="group-body">
        {group.section_ids.length > 1 && (
          <label className="row row-wrap group-teaching">
            <strong>Teaching:</strong>
            <select className="select select-small" aria-label={`Section you are teaching in ${group.name}`} value={groupSection} onChange={(e) => onGroupSection(e.target.value)}>
              <option value="">Choose a section…</option>
              {group.section_ids.map((id) => (
                <option key={id} value={id}>{sections.find((x) => x.id === id)?.name}</option>
              ))}
            </select>
          </label>
        )}
        {sessions.length === 0 ? <p className="muted small group-empty">No sessions here yet. Move one in with its menu.</p> : <ul className="session-list">{sessions.map(row)}</ul>}
      </div>
    </section>
  )
}

function GroupEditor({ sections, initial, onSave, onCancel, onDelete }) {
  const [name, setName] = useState(initial.name)
  const [ids, setIds] = useState(initial.section_ids)
  return (
    <form className="card stack group-editor" onSubmit={(e) => { e.preventDefault(); onSave({ name, section_ids: ids }) }}>
      <div className="field">
        <label>Group name</label>
        <input className="input" placeholder="Managerial Accounting" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <fieldset className="fieldset">
        <legend>Taught to</legend>
        {sections.length === 0 ? <p className="muted small">Add sections in “Defaults and sections” first.</p> : sections.map((x) => (
          <label key={x.id} className="check">
            <input type="checkbox" checked={ids.includes(x.id)} onChange={(e) => setIds(e.target.checked ? [...ids, x.id] : ids.filter((i) => i !== x.id))} />
            <span>{x.name}</span>
          </label>
        ))}
      </fieldset>
      <div className="row row-wrap">
        <button className="btn btn-small">Save group</button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onCancel}>Cancel</button>
        {onDelete && <button type="button" className="btn btn-quiet btn-small btn-danger-text" onClick={onDelete}><Icon name="trash" /> Delete group</button>}
      </div>
    </form>
  )
}
