'use client'

import { timeLabel } from '@/lib/format'

// What happened to a student's answer, in words: saving, saved, held until the connection is back,
// or refused (usually because time ran out).
export default function SaveStatus({ status, quiz, onRetry }) {
  if (!status) return null

  if (status.state === 'sending') {
    return <p className="muted" role="status">Saving…</p>
  }
  if (status.state === 'waiting') {
    return (
      <div className="save-warning" role="alert">
        <p>
          <strong>Not saved yet.</strong> {status.error} Your answer is held on this phone and we’ll keep trying. Keep this page open.
        </p>
        <button type="button" className="btn btn-small" onClick={onRetry}>Try again now</button>
      </div>
    )
  }
  if (status.state === 'rejected') {
    return <p className="error" role="alert">Your answer wasn’t saved. {status.error}</p>
  }
  if (status.state === 'saved') {
    return (
      <p className="saved-note" role="status">
        Saved{status.savedAt ? ` at ${timeLabel(status.savedAt)}` : ''}.{quiz ? '' : ' You can change it until time runs out.'}
      </p>
    )
  }
  return null
}
