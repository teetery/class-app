'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '@/lib/api'
import { createAnswerQueue } from '@/lib/answerQueue'

const EMPTY = { byQuestion: {}, pending: 0, sending: false, trouble: false }

/** Whether the phone thinks it has a connection (it can be wrong, which is why requests are also retried). */
export function useOnline() {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    setOnline(navigator.onLine)
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/**
 * The answer queue for one class on one phone, tied to the page. Unsent answers are kept in the
 * phone's storage, per person (a shared computer never sends one student's answer as another's).
 */
export function useAnswerQueue(runId, userId, clock, onSaved) {
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  const queue = useMemo(() => {
    if (typeof window === 'undefined' || !userId) return null
    return createAnswerQueue({
      key: `pc_pending:${runId}:${userId}`,
      send: (answers, revs, confidences, locks) => api(`/runs/${runId}/answers`, { method: 'POST', body: { answers, revs, confidences, locks }, timeoutMs: 12000 }),
      now: () => clock.now(),
      onSaved: () => onSavedRef.current?.(),
      storage: {
        get: (k) => window.localStorage.getItem(k),
        set: (k, v) => window.localStorage.setItem(k, v),
        remove: (k) => window.localStorage.removeItem(k),
      },
    })
  }, [runId, userId, clock])

  useEffect(() => {
    if (!queue) return undefined
    queue.start() // (React may mount, unmount and mount again in development, so this must be repeatable)
    const retry = () => queue.retryNow()
    const onVisible = () => document.visibilityState === 'visible' && queue.retryNow()
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', onVisible)
      queue.stop()
    }
  }, [queue])

  const snapshot = useSyncExternalStore(
    queue ? queue.subscribe : () => () => {},
    queue ? queue.getSnapshot : () => EMPTY,
    () => EMPTY
  )

  return {
    ready: Boolean(queue),
    snapshot,
    submit: (answers, confidences, locks) => queue?.submit(answers, confidences, locks),
    retryNow: () => queue?.retryNow(),
    dismiss: (qid) => queue?.dismiss(qid),
  }
}
