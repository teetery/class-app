'use client'

import { useState } from 'react'
import Icon from '@/components/Icon'

const MAX = 280

// What students see: ask anonymously, upvote the questions you share. Nobody is told who asked.
export function StudentWall({ posts, onPost, onVote, onWithdraw }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function send(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await onPost(text)
      setText('')
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  return (
    <details className="wall">
      <summary>
        <Icon name="comments" /> Ask the class <span className="wall-count">{posts.length > 0 ? posts.length : ''}</span>
      </summary>
      <div className="stack">
        <form className="wall-form" onSubmit={send}>
          <input
            className="input"
            aria-label="Your question (anonymous)"
            placeholder="Ask anything, anonymously"
            maxLength={MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn btn-icon" aria-label="Send" disabled={!text.trim() || busy}>
            <Icon name="paper-plane" />
          </button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <ul className="wall-list">
          {posts.map((p) => (
            <li key={p.id} className={`wall-post ${p.answered ? 'wall-answered' : ''}`}>
              <button type="button" className={`vote ${p.voted ? 'voted' : ''}`} aria-pressed={p.voted} aria-label={`Upvote (${p.votes})`} onClick={() => onVote(p.id)}>
                <Icon name="arrow-up" />
                <strong>{p.votes}</strong>
              </button>
              <span className="wall-text">
                {p.pinned && <Icon name="thumbtack" label="Pinned" />} {p.text}
                {p.answered && <span className="chip chip-live"><Icon name="check" /> Answered</span>}
              </span>
              {p.mine && (
                <button type="button" className="btn btn-quiet btn-small btn-icon" aria-label="Take down my question" onClick={() => onWithdraw(p.id)}>
                  <Icon name="trash" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {posts.length === 0 && <p className="muted small">No questions yet.</p>}
      </div>
    </details>
  )
}

// What the instructor sees: the same list, with a tick, a pin, and a hide on each.
export function InstructorWall({ posts, onModerate }) {
  if (!posts) return null
  const shown = posts.filter((p) => !p.hidden)
  const waiting = shown.filter((p) => !p.answered).length
  return (
    <details className="wall" open={waiting > 0}>
      <summary>
        <Icon name="comments" /> Questions from students <span className="wall-count">{waiting > 0 ? waiting : ''}</span>
      </summary>
      {posts.length === 0 ? (
        <p className="muted small">Nothing yet.</p>
      ) : (
        <ul className="wall-list">
          {posts.map((p) => (
            <li key={p.id} className={`wall-post ${p.answered ? 'wall-answered' : ''} ${p.hidden ? 'wall-hidden' : ''}`}>
              <span className="vote" aria-label={`${p.votes} upvotes`}>
                <Icon name="arrow-up" />
                <strong>{p.votes}</strong>
              </span>
              <span className="wall-text">{p.text}</span>
              <span className="wall-tools">
                <button type="button" className={`btn btn-quiet btn-small btn-icon ${p.answered ? 'is-on' : ''}`} aria-pressed={p.answered} aria-label="Answered" title="Answered" onClick={() => onModerate(p.id, { answered: !p.answered })}>
                  <Icon name="check" />
                </button>
                <button type="button" className={`btn btn-quiet btn-small btn-icon ${p.pinned ? 'is-on' : ''}`} aria-pressed={p.pinned} aria-label="Pin to the top" title="Pin" onClick={() => onModerate(p.id, { pinned: !p.pinned })}>
                  <Icon name="thumbtack" />
                </button>
                <button type="button" className="btn btn-quiet btn-small btn-icon" aria-label={p.hidden ? 'Show' : 'Hide'} title={p.hidden ? 'Show' : 'Hide'} onClick={() => onModerate(p.id, { hidden: !p.hidden })}>
                  <Icon name={p.hidden ? 'eye' : 'eye-slash'} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}
