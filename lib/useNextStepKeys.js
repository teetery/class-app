'use client'

import { useEffect, useRef } from 'react'
import { api } from '@/lib/api'
import { stepRequest } from '@/lib/classFlow'

/**
 * Like advancing slides: Space, the right arrow, Page Down or Enter does the next step of the class
 * (close the question, show the results, show the answer, ask the next one). F toggles full screen.
 * It stays out of the way while someone is typing, or has a button or link focused.
 */
export function useNextStepKeys({ enabled, step, runId, onDone, onFullscreen }) {
  const latest = useRef({})
  latest.current = { step, runId, onDone, onFullscreen }
  const busy = useRef(false)

  useEffect(() => {
    if (!enabled) return undefined
    const onKey = async (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      const tag = e.target?.tagName
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(tag || '') || e.target?.isContentEditable) return
      if (e.key === 'f' || e.key === 'F') {
        if (latest.current.onFullscreen) {
          e.preventDefault()
          latest.current.onFullscreen()
        }
        return
      }
      if (![' ', 'ArrowRight', 'PageDown', 'Enter'].includes(e.key)) return
      const req = stepRequest(latest.current.step, latest.current.runId)
      if (!req || busy.current) return
      e.preventDefault()
      busy.current = true
      try {
        await api(req.path, { method: req.method, body: req.body })
      } catch (err) {
        console.error(err)
      }
      busy.current = false
      latest.current.onDone?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
