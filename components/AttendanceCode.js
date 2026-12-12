'use client'

import { useEffect, useState } from 'react'
import { api } from '@/lib/api'

// The check-in code as the projector is showing it, with a thin bar for the time until the next one. The projector makes the
// new codes; this only reads them, unless the code has gone stale (no projector is open), in which case it makes them, so the
// code on this screen is always one students can use.
export default function AttendanceCode({ runId, clock, rotateSeconds = 20 }) {
  const [info, setInfo] = useState(null)
  const [now, setNow] = useState(() => clock.now())

  useEffect(() => {
    let stopped = false
    const look = async () => {
      try {
        let d = await api(`/instructor/runs/${runId}/attendance-code`)
        const age = d.rotated_at ? clock.now() - d.rotated_at : Infinity
        if (!d.code || age > rotateSeconds * 1000 + 3000) d = await api(`/instructor/runs/${runId}/attendance-code`, { method: 'POST' })
        if (!stopped) setInfo(d)
      } catch {
        /* the class ended, or the connection dropped: try again shortly */
      }
    }
    look()
    const poll = setInterval(look, 2000)
    const tick = setInterval(() => setNow(clock.now()), 500)
    return () => {
      stopped = true
      clearInterval(poll)
      clearInterval(tick)
    }
  }, [runId, rotateSeconds, clock])

  if (!info?.code) return null
  const left = Math.min(1, Math.max(0, 1 - (now - info.rotated_at) / (rotateSeconds * 1000)))
  return (
    <span className="att-code" aria-label={`Check-in code ${info.code}`}>
      <strong className="att-code-digits mono">{`${info.code.slice(0, 3)} ${info.code.slice(3)}`}</strong>
      <span className="att-code-timer" aria-hidden="true">
        <span style={{ width: `${left * 100}%` }} />
      </span>
    </span>
  )
}
