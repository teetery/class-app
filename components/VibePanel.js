'use client'

import Icon from '@/components/Icon'
import { MOODS, moodOf } from '@/lib/vibe'

// How the class said things are going, for the instructor: the spread of moods, then each student with their note,
// the ones who may need a word first.
export default function VibePanel({ vibes, attendance }) {
  if (!vibes || vibes.total === 0) return null
  const max = Math.max(1, ...Object.values(vibes.counts))
  const worried = (vibes.counts.not_great || 0) + (vibes.counts.bad || 0)
  return (
    <details className="wall vibe-panel" open={worried > 0}>
      <summary>
        <Icon name="face-smile" /> Vibe check
        <span className="wall-count" title="Not great or bad">{worried > 0 ? worried : ''}</span>
        <span className="muted small vibe-total">{vibes.total}{attendance ? `/${attendance}` : ''}</span>
      </summary>
      <div className="stack">
        <div className="vibe-bars">
          {MOODS.map((m) => (
            <div key={m.id} className="vibe-bar-row">
              <span className="vibe-emoji" role="img" aria-label={m.label}>{m.emoji}</span>
              <span className="tally-bar" aria-hidden="true"><span className="tally-fill" style={{ width: `${(vibes.counts[m.id] / max) * 100}%` }} /></span>
              <strong className="mono">{vibes.counts[m.id]}</strong>
            </div>
          ))}
        </div>
        <ul className="vibe-people">
          {vibes.people.map((p, i) => (
            <li key={i} className={p.mood === 'bad' || p.mood === 'not_great' ? 'vibe-concern' : ''}>
              <span className="vibe-emoji" role="img" aria-label={moodOf(p.mood)?.label}>{moodOf(p.mood)?.emoji}</span>
              <span>
                <strong>{p.name}</strong>
                {p.note && <span className="vibe-note"> {p.note}</span>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  )
}
