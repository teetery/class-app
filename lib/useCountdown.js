'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

/**
 * Phones' clocks are often a few seconds off, so every countdown is measured
 * against the SERVER's clock. Call sync(serverNowMs) each time the server
 * sends its time; remaining(closesAt) then gives milliseconds left.
 */
export function useServerClock() {
  const offset = useRef(0)
  return useMemo(
    () => ({
      sync: (serverNow) => {
        if (typeof serverNow === 'number') offset.current = serverNow - Date.now()
      },
      now: () => Date.now() + offset.current,
    }),
    []
  )
}

/** Re-renders about 4 times a second while a deadline is in the future. */
export function useTick(active) {
  const [, setT] = useState(0)
  useEffect(() => {
    if (!active) return undefined
    const id = setInterval(() => setT((n) => n + 1), 250)
    return () => clearInterval(id)
  }, [active])
}

export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
