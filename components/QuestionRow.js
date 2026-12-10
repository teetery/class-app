'use client'

import { useState } from 'react'
import { api } from '@/lib/api'
import { KIND_LABELS, formatKey } from '@/lib/format'

const STATUS_LABEL = { draft: 'Draft', open: 'Open', closed: 'Closed' }

export default function QuestionRow({ q, index, correct, count, onChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(fn) {
    setError('')
    setBusy(true)
    try {
      await fn()
      await onChange()
    } catch (err) {
      setError(err.message || 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const setStatus = (status) =>
    run(() => api(`/instructor/questions/${q.id}`, { method: 'PATCH', body: { status } }))

  const toggleReveal = () =>
    run(() => api(`/instructor/questions/${q.id}`, { method: 'PATCH', body: { reveal: !q.reveal } }))

  const remove = () => {
    const msg =
      count > 0
        ? `Delete this question and its ${count} answers? This can’t be undone.`
        : 'Delete this question?'
    if (!window.confirm(msg)) return
    run(() => api(`/instructor/questions/${q.id}`, { method: 'DELETE' }))
  }

  return (
    <li className={`qrow qrow-${q.status}`}>
      <div className="qrow-head">
        <span className="qrow-num">Q{index + 1}</span>
        <p className="qrow-prompt">{q.prompt}</p>
        <span className={`chip chip-${q.status}`}>{STATUS_LABEL[q.status]}</span>
      </div>

      <p className="muted small qrow-meta">
        {KIND_LABELS[q.kind]}, {q.points} {Number(q.points) === 1 ? 'point' : 'points'}
        {q.graded ? (
          correct ? <>. Answer: <strong>{formatKey(q, correct)}</strong></> : null
        ) : (
          '. Participation only'
        )}
        {q.status !== 'draft' && <>. {count} answered</>}
        {q.reveal && q.status === 'closed' && '. Answer shown to students'}
      </p>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="row row-wrap qrow-actions">
        {q.status === 'draft' && (
          <button className="btn btn-small" disabled={busy} onClick={() => setStatus('open')}>
            Open for answers
          </button>
        )}
        {q.status === 'open' && (
          <button className="btn btn-small" disabled={busy} onClick={() => setStatus('closed')}>
            Close question
          </button>
        )}
        {q.status === 'closed' && (
          <>
            {q.graded && (
              <button className="btn btn-small" disabled={busy} onClick={toggleReveal}>
                {q.reveal ? 'Hide answer' : 'Show answer to students'}
              </button>
            )}
            <button className="btn btn-secondary btn-small" disabled={busy} onClick={() => setStatus('open')}>
              Reopen
            </button>
          </>
        )}
        <button className="btn btn-quiet btn-small btn-danger-text" disabled={busy} onClick={remove}>
          Delete
        </button>
      </div>
    </li>
  )
}
