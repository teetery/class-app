'use client'

import { useEffect, useRef } from 'react'

/**
 * Keeps a page fresh. Runs `load` right away, again each time the server says
 * something changed (Server-Sent Events), and on a slow timer as a safety net.
 *
 *   useLive(load, { sessionId })
 *
 * jitterMs spreads reloads over a short random window. Student phones use it
 * so 300 devices don't all ask the server in the same instant when a
 * question opens.
 */
export function useLive(load, { sessionId, enabled = true, pollMs = 20000, jitterMs = 0 } = {}) {
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    if (!enabled || !sessionId) return undefined

    let cancelled = false
    let debounce = null
    let firstHello = true

    const run = () => {
      if (cancelled) return
      Promise.resolve(loadRef.current()).catch((e) => console.error(e))
    }
    const runSoon = () => {
      clearTimeout(debounce)
      debounce = setTimeout(run, 350 + Math.random() * jitterMs)
    }

    run()
    const interval = setInterval(run, pollMs)

    const es = new EventSource(`/api/events?session=${encodeURIComponent(sessionId)}`)
    es.addEventListener('state', runSoon)
    es.addEventListener('activity', runSoon)
    // "hello" arrives on every (re)connection: catch up on anything missed while offline.
    es.addEventListener('hello', () => {
      if (firstHello) firstHello = false
      else run()
    })

    // A phone waking up or a tab coming back refreshes immediately.
    const onVisible = () => {
      if (document.visibilityState === 'visible') run()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      clearInterval(interval)
      clearTimeout(debounce)
      document.removeEventListener('visibilitychange', onVisible)
      es.close()
    }
  }, [sessionId, enabled, pollMs, jitterMs])
}
