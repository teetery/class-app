'use client'

import { useCallback, useEffect, useState } from 'react'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'

const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')

// Pair class sections with Canvas sections, bring rosters over, and send attendance and participation to Canvas.
export default function CanvasSettings({ initial = null }) {
  const [data, setData] = useState(initial)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      setData(await api('/instructor/canvas'))
    } catch (e) {
      setError(e.message)
    }
  }, [])
  useEffect(() => {
    if (!initial) load()
  }, [initial, load])

  const c = data?.connection
  return (
    <section className="card stack canvas">
      <h2 className="card-title"><Icon name="graduation-cap" /> Canvas</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {!data ? (
        <p className="muted">Checking the connection…</p>
      ) : !c.configured ? (
        <div className="notice stack">
          <p>
            <strong>Canvas isn’t connected.</strong>{' '}
            {c.problem === 'bad-url' ? 'CANVAS_BASE_URL should be an https address like https://canvas.pitt.edu.' : 'Add two settings to the app’s environment, then restart it:'}
          </p>
          <ul className="canvas-env">
            <li><code>CANVAS_BASE_URL</code>: the address you open Canvas at, like <code>https://canvas.pitt.edu</code></li>
            <li><code>CANVAS_API_TOKEN</code>: in Canvas, Account, Settings, <em>New Access Token</em></li>
          </ul>
        </div>
      ) : c.error ? (
        <p className="error" role="alert">Connected to {c.host}, but: {c.error}</p>
      ) : (
        <p className="status-good" role="status"><Icon name="check" /> Connected to {c.host} as {c.user}.</p>
      )}
      {c?.configured && !c.error && (
        <div className="stack">
          {data.sections.length === 0 && <p className="muted">Add a section below first.</p>}
          {data.sections.map((s) => (
            <SectionCanvas key={s.id} section={s} onChange={load} />
          ))}
        </div>
      )}
    </section>
  )
}

function SectionCanvas({ section, onChange }) {
  const info = section.canvas
  const [open, setOpen] = useState(false)
  return (
    <details className="canvas-section" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <strong>{section.name}</strong>
        {info ? (
          <span className="chip canvas-chip">{info.course.name} · {info.section.name}</span>
        ) : (
          <span className="muted small">Not paired</span>
        )}
      </summary>
      {open && (info ? <Paired section={section} onChange={onChange} /> : <Pair section={section} onChange={onChange} />)}
    </details>
  )
}

function Pair({ section, onChange }) {
  const [courses, setCourses] = useState(null)
  const [course, setCourse] = useState('')
  const [secs, setSecs] = useState([])
  const [sec, setSec] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api('/instructor/canvas/courses').then((d) => setCourses(d.courses)).catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    setSecs([])
    setSec('')
    if (course) api(`/instructor/canvas/courses/${course}/sections`).then((d) => setSecs(d.sections)).catch((e) => setError(e.message))
  }, [course])
  async function pair() {
    setBusy(true)
    setError('')
    try {
      await api(`/instructor/sections/${section.id}/canvas`, { method: 'PUT', body: { course_id: course, section_id: sec } })
      await onChange()
    } catch (e) {
      setError(e.message)
    }
    setBusy(false)
  }
  return (
    <div className="stack canvas-body">
      <p className="muted">Choose the Canvas course and section this class section matches. Courses in a current or future term are listed.</p>
      <div className="row row-wrap">
        <label className="field">
          <span>Canvas course</span>
          <select className="select" value={course} onChange={(e) => setCourse(e.target.value)} disabled={!courses}>
            <option value="">{courses ? 'Choose a course…' : 'Loading…'}</option>
            {(courses || []).map((x) => (
              <option key={x.id} value={x.id}>{x.name}{x.term ? ` (${x.term.name})` : ''}{x.published ? '' : ' · not published yet'}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Canvas section</span>
          <select className="select" value={sec} onChange={(e) => setSec(e.target.value)} disabled={!course}>
            <option value="">{course ? 'Choose a section…' : 'Pick a course first'}</option>
            {secs.map((x) => (
              <option key={x.id} value={x.id}>{x.name}{x.students != null ? ` (${x.students})` : ''}</option>
            ))}
          </select>
        </label>
        <button type="button" className="btn align-end" disabled={!course || !sec || busy} onClick={pair}>
          <Icon name="link" /> Pair
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <Students section={section} onChange={onChange} />
    </div>
  )
}

function Paired({ section, onChange }) {
  const info = section.canvas
  const [assignments, setAssignments] = useState(null)
  const [form, setForm] = useState({
    attendance_id: info.attendance.id || '',
    attendance_points: String(info.attendance.per_class),
    participation_id: info.participation.id || '',
    scale: info.participation.scale == null ? '' : String(info.participation.scale),
    auto_sync: info.auto_sync,
  })
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [report, setReport] = useState(null)

  useEffect(() => {
    api(`/instructor/canvas/courses/${info.course.id}/assignments`).then((d) => setAssignments(d.assignments)).catch((e) => setError(e.message))
  }, [info.course.id])

  const act = async (what, fn) => {
    setBusy(what)
    setError('')
    setMsg('')
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    }
    setBusy('')
  }
  const nameOf = (id, fallback) => (assignments || []).find((a) => a.id === id)?.name || fallback

  const save = () =>
    act('save', async () => {
      await api(`/instructor/sections/${section.id}/canvas`, {
        method: 'PATCH',
        body: {
          attendance_id: form.attendance_id || null,
          attendance_name: nameOf(form.attendance_id, 'Attendance'),
          attendance_points: Number(form.attendance_points),
          participation_id: form.participation_id || null,
          participation_name: nameOf(form.participation_id, 'Participation'),
          participation_scale: form.scale === '' ? null : Number(form.scale),
          auto_sync: form.auto_sync,
        },
      })
      setMsg('Saved.')
      await onChange()
    })
  const roster = (dry) =>
    act(dry ? 'rosterPreview' : 'roster', async () => {
      const r = await api(`/instructor/sections/${section.id}/canvas/roster`, { method: 'POST', body: { dry_run: dry } })
      setReport({ kind: 'roster', ...r })
      if (!dry) await onChange()
    })
  const sync = (dry) =>
    act(dry ? 'syncPreview' : 'sync', async () => {
      const r = await api(`/instructor/sections/${section.id}/canvas/sync`, { method: 'POST', body: { dry_run: dry } })
      setReport({ kind: 'sync', ...r })
      if (!dry) await onChange()
    })
  const unpair = () => {
    if (!window.confirm('Unpair this section from Canvas? Nothing in Canvas or here is deleted; scores just stop being sent.')) return
    act('unpair', async () => {
      await api(`/instructor/sections/${section.id}/canvas`, { method: 'DELETE' })
      await onChange()
    })
  }
  const last = info.last_sync
  return (
    <div className="stack canvas-body">
      <div className="row row-wrap between">
        <p className="muted">
          Paired with <strong>{info.course.name}</strong>, section <strong>{info.section.name}</strong>.{' '}
          {info.linked} of {info.students} students are linked to Canvas.
        </p>
        <button type="button" className="btn btn-quiet btn-small btn-danger-text" disabled={Boolean(busy)} onClick={unpair}>
          <Icon name="xmark" /> Unpair
        </button>
      </div>

      <div className="canvas-step stack">
        <h3 className="canvas-h">1. Students</h3>
        <p className="muted small">Bring over the Canvas section’s students, with their emails, so they don’t have to sign up or choose a section. Anyone already here is just linked. No one is ever removed.</p>
        <div className="row row-wrap">
          <button type="button" className="btn btn-secondary btn-small" disabled={Boolean(busy)} onClick={() => roster(true)}>
            <Icon name="eye" /> {busy === 'rosterPreview' ? 'Checking…' : 'Preview'}
          </button>
          <button type="button" className="btn btn-small" disabled={Boolean(busy)} onClick={() => roster(false)}>
            <Icon name="download" /> {busy === 'roster' ? 'Importing…' : 'Import the roster'}
          </button>
        </div>
      </div>

      <div className="canvas-step stack">
        <h3 className="canvas-h">2. Scores</h3>
        <div className="row row-wrap">
          <AssignmentSelect assignments={assignments} label="Attendance assignment" value={form.attendance_id} set={(v) => setForm({ ...form, attendance_id: v })} fallback="Attendance" />
          <label className="field">
            <span>Points per class</span>
            <input className="input input-short" inputMode="decimal" value={form.attendance_points} onChange={(e) => setForm({ ...form, attendance_points: e.target.value })} />
          </label>
        </div>
        <div className="row row-wrap">
          <AssignmentSelect assignments={assignments} label="Participation assignment" value={form.participation_id} set={(v) => setForm({ ...form, participation_id: v })} fallback="Participation" />
          <label className="field">
            <span>Out of (blank = raw points)</span>
            <input className="input input-short" inputMode="decimal" placeholder="raw" value={form.scale} onChange={(e) => setForm({ ...form, scale: e.target.value })} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={form.auto_sync} onChange={(e) => setForm({ ...form, auto_sync: e.target.checked })} />
          <span>Send scores automatically when a class ends</span>
        </label>
        <p className="muted small">
          Attendance: the points possible grow by the points per class each class you take attendance, and each student’s score is the classes they attended times that. Participation: the points possible and each student’s points come from answers you’ve shown. If an assignment doesn’t exist in the course, it’s created.
        </p>
        <div className="row row-wrap">
          <button type="button" className="btn btn-small" disabled={Boolean(busy)} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn btn-secondary btn-small" disabled={Boolean(busy)} onClick={() => sync(true)}>
            <Icon name="eye" /> {busy === 'syncPreview' ? 'Checking…' : 'Preview what would be sent'}
          </button>
          <button type="button" className="btn btn-small" disabled={Boolean(busy)} onClick={() => sync(false)}>
            <Icon name="paper-plane" /> {busy === 'sync' ? 'Sending…' : 'Send scores now'}
          </button>
        </div>
      </div>

      {msg && <p className="status-good" role="status"><Icon name="check" /> {msg}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {report && <Report r={report} />}
      {!report && last && (
        <p className={last.ok ? 'muted small' : 'error'} role="status">
          {last.ok ? `Last sent ${when(last.at)} (${last.trigger}).` : `The last attempt (${when(last.at)}) failed: ${last.error}`}
        </p>
      )}
      <Students section={section} onChange={onChange} />
    </div>
  )
}

function Report({ r }) {
  if (r.kind === 'roster') {
    return (
      <div className="notice stack" role="status">
        <strong>{r.dry_run ? 'If you import now:' : 'Imported.'}</strong>
        <ul className="canvas-report">
          <li>{r.in_canvas} students in the Canvas section</li>
          <li>{r.added} new {r.added === 1 ? 'account' : 'accounts'} {r.dry_run ? 'would be ' : ''}made, {r.already_here} already here {r.dry_run ? 'would be ' : ''}linked</li>
          {r.guessed_email > 0 && <li>{r.guessed_email} email {r.guessed_email === 1 ? 'was' : 'were'} worked out from the Canvas username (check them in the list below)</li>}
          {r.skipped.length > 0 && <li>Skipped, no usable email: {r.skipped.map((x) => x.name).join(', ')}. Add them by hand below.</li>}
          {r.not_in_canvas > 0 && <li>{r.not_in_canvas} linked {r.not_in_canvas === 1 ? 'student isn’t' : 'students aren’t'} in the Canvas section any more (left as they are)</li>}
        </ul>
      </div>
    )
  }
  const line = (x, label) =>
    x && (x.skipped ? <li>{label}: {x.skipped}</li> : <li>{label}: <strong>{x.assignment}</strong>{x.created ? ' (will be created)' : ''}, out of {x.points_possible}{x.classes ? ` after ${x.classes} ${x.classes === 1 ? 'class' : 'classes'}` : ''}, {x.students} students</li>)
  return (
    <div className={`notice stack ${r.ok ? '' : 'notice-bad'}`} role="status">
      <strong>{r.dry_run ? 'If you send now:' : r.ok ? 'Sent to Canvas.' : 'Not sent.'}</strong>
      <ul className="canvas-report">
        {line(r.attendance, 'Attendance')}
        {line(r.participation, 'Participation')}
        {r.notes.map((n) => <li key={n} className="muted">{n}</li>)}
      </ul>
    </div>
  )
}

function Students({ section, onChange }) {
  const [list, setList] = useState(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => api(`/instructor/sections/${section.id}/students`).then((d) => setList(d.students)).catch((e) => setError(e.message)), [section.id])
  useEffect(() => {
    load()
  }, [load, section.canvas?.linked])
  async function add(e) {
    e.preventDefault()
    setError('')
    try {
      await api(`/instructor/sections/${section.id}/students`, { method: 'POST', body: { email, name } })
      setEmail('')
      setName('')
      await load()
      onChange()
    } catch (err) {
      setError(err.message)
    }
  }
  async function remove(s) {
    if (!window.confirm(`Take ${s.name || s.email} out of this section? Their answers and scores are kept.`)) return
    await api(`/instructor/sections/${section.id}/students/${s.id}`, { method: 'DELETE' })
    await load()
    onChange()
  }
  return (
    <details className="canvas-students">
      <summary><Icon name="users" /> Students in this section ({list ? list.length : '…'})</summary>
      <form className="row row-wrap" onSubmit={add}>
        <label className="field">
          <span>Add a student by hand</span>
          <input className="input" type="email" placeholder="username@pitt.edu" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Name (optional)</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn btn-small align-end">Add</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {list && list.length > 0 && (
        <ul className="canvas-roster">
          {list.map((s) => (
            <li key={s.id}>
              <span><strong>{s.name || '(no name yet)'}</strong> <span className="muted small">{s.email}</span></span>
              <span className="muted small">{s.canvas ? 'in Canvas' : 'added by hand'}{s.signed_in ? '' : ' · hasn’t signed in'}</span>
              <button type="button" className="btn btn-quiet btn-small btn-icon" aria-label={`Remove ${s.name || s.email}`} onClick={() => remove(s)}>
                <Icon name="trash" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}

function AssignmentSelect({ assignments, value, set, label, fallback }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select className="select" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Find or create “{fallback}” automatically</option>
        {(assignments || []).map((a) => (
          <option key={a.id} value={a.id}>{a.name} ({a.points} pts)</option>
        ))}
      </select>
    </label>
  )
}
