'use client'

import { useEffect, useState } from 'react'
import CopyButton from '@/components/CopyButton'
import Icon from '@/components/Icon'
import Modal from '@/components/Modal'
import { api } from '@/lib/api'
import { COURSE_TEMPLATE } from '@/lib/courseText'

// A group (or a whole new course) as one block of text. Copy it into an AI assistant, change it, paste it back; or paste a
// brand-new course in. Nothing changes until you've seen a preview of exactly what will happen.
export default function CourseText({ group = null, onClose, onDone }) {
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(!group)
  const [removeMissing, setRemoveMissing] = useState(false)
  const [plan, setPlan] = useState(null) // the preview of this exact text
  const [done, setDone] = useState(null)
  const [errors, setErrors] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!group) return
    api(`/instructor/groups/${group.id}/text`)
      .then((d) => {
        setText(d.text)
        setLoaded(true)
      })
      .catch((e) => setError(e.message))
  }, [group])

  const body = () => ({ text, group_id: group?.id || null, remove_missing: removeMissing })
  async function go(action) {
    setBusy(true)
    setError('')
    setErrors([])
    try {
      const r = await api(`/instructor/course-text/${action}`, { method: 'POST', body: body() })
      if (action === 'preview') setPlan(r)
      else {
        setDone(r)
        setPlan(null)
        onDone?.()
      }
    } catch (e) {
      setPlan(null)
      setError(e.message)
      setErrors(e.details || [])
    }
    setBusy(false)
  }
  const changed = (v) => {
    setText(v)
    setPlan(null) // the preview was of different text
  }

  return (
    <Modal title={group ? `Import / export: ${group.name}` : 'Import a whole course'} onClose={onClose} wide>
      {done ? (
        <div className="stack">
          <p className="status-good" role="status"><Icon name="check" /> Done.</p>
          <Summary r={done} />
          <div><button type="button" className="btn" onClick={onClose}>Close</button></div>
        </div>
      ) : (
        <div className="stack">
          <p className="muted">
            {group
              ? 'This is every session and question in the group. Copy it into an AI assistant (or edit it here), then paste the result back and check the preview. Keep the id: lines so edits update the same sessions and questions.'
              : 'Paste a whole course here: the group, its sections, and every session with its questions. Start from the template if you like, and have an AI assistant fill it in.'}
          </p>
          <div className="row row-wrap">
            {group && <CopyButton text={() => text} label="Copy this text" />}
            <CopyButton text={COURSE_TEMPLATE} label="Copy the template" />
            {!group && text.trim() === '' && (
              <button type="button" className="btn btn-secondary btn-small" onClick={() => changed(COURSE_TEMPLATE)}>
                <Icon name="paper-plane" /> Start from the template
              </button>
            )}
          </div>
          <details className="template-peek">
            <summary>What the template looks like</summary>
            <pre className="mono template-pre">{COURSE_TEMPLATE}</pre>
          </details>
          <textarea
            className="textarea course-text"
            aria-label="Course text"
            spellCheck={false}
            rows={16}
            placeholder={group ? '' : 'GROUP: Managerial Accounting\nSECTIONS: ACCT 0301 Section 1\n\n=== SESSION: Week 1 ===\nmode: live\n\n1. Your first question?\nA. Yes *\nB. No'}
            value={loaded ? text : 'Loading…'}
            disabled={!loaded}
            onChange={(e) => changed(e.target.value)}
          />
          {group && (
            <label className="check">
              <input type="checkbox" checked={removeMissing} onChange={(e) => { setRemoveMissing(e.target.checked); setPlan(null) }} />
              <span>Also remove sessions in this group that aren’t in the text. (Sessions you’ve already run are always kept.)</span>
            </label>
          )}
          {error && (
            <div className="error" role="alert">
              <p>{error}</p>
              {errors.length > 0 && (
                <ul className="course-errors">
                  {errors.slice(0, 12).map((e, i) => (
                    <li key={i}><strong>Line {e.line}:</strong> {e.message}</li>
                  ))}
                  {errors.length > 12 && <li>…and {errors.length - 12} more.</li>}
                </ul>
              )}
            </div>
          )}
          {plan && (
            <div className="notice stack" role="status">
              <strong>If you apply this:</strong>
              <Summary r={plan} />
            </div>
          )}
          <div className="row row-wrap">
            <button type="button" className="btn btn-secondary" disabled={busy || !text.trim()} onClick={() => go('preview')}>
              <Icon name="eye" /> Preview the changes
            </button>
            <button type="button" className="btn" disabled={busy || !plan} title={plan ? undefined : 'Preview first, so you can see what will change'} onClick={() => go('apply')}>
              <Icon name="check" /> {group ? 'Apply changes' : 'Create the course'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}

function Summary({ r }) {
  return (
    <ul className="course-summary">
      {r.group && <li>{r.group.created ? 'New group' : 'Group'}: <strong>{r.group.name}</strong></li>}
      {r.sections_created?.length > 0 && <li>New sections: {r.sections_created.join(', ')}</li>}
      {r.sessions.map((s) => (
        <li key={s.id || s.title}>
          <strong>{s.action === 'created' ? 'New session' : 'Session'}:</strong> {s.title}
          <span className="muted small"> ({s.action === 'created' ? `${s.created} questions` : `${s.updated} updated${s.created ? `, ${s.created} new` : ''}${s.deleted ? `, ${s.deleted} removed` : ''}`})</span>
        </li>
      ))}
      {r.removed?.length > 0 && <li>Removed: {r.removed.join(', ')}</li>}
      {r.kept?.length > 0 && <li className="muted">Left alone (not in the text): {r.kept.join(', ')}</li>}
    </ul>
  )
}
