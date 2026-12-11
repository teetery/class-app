'use client'

import { formatClock, useTick } from '@/lib/useCountdown'

/**
 * A big, bold countdown with a draining bar. `closesAt` is a server timestamp
 * (ms) or null for "no time limit".
 */
export default function Countdown({ closesAt, clock, startedAt, size = 'normal' }) {
  useTick(closesAt != null)
  if (closesAt == null) return null

  const left = closesAt - clock.now()
  const total = Math.max(closesAt - (startedAt ?? closesAt - 60000), left, 1)
  const pct = Math.max(0, Math.min(100, (left / total) * 100))
  const urgent = left <= 10_000

  return (
    <div className={`countdown countdown-${size} ${urgent ? 'countdown-urgent' : ''}`} role="timer">
      <div className="countdown-row">
        <span className="countdown-label">{left <= 0 ? 'Time’s up' : 'Time left'}</span>
        <span className="countdown-time">{formatClock(left)}</span>
      </div>
      <div className="countdown-bar" aria-hidden="true">
        <div className="countdown-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
