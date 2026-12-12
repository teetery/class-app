// Gets answers to the server even when the phone's connection is bad.
//
// An answer goes into the queue and is sent right away. If the connection fails, it stays
// in the queue (and in the phone's own storage, so even closing the page doesn't lose it)
// and is retried, quickly at first and then every few seconds, and again the instant the
// phone is back online. Anything the server refuses outright (the question closed, say) is
// reported and dropped, since retrying can't change that.
//
// Safe by design:
//   * one request at a time, so answers can't arrive out of order
//   * each answer carries a revision number, so even if an old request does arrive late the
//     server keeps the newer answer
//   * changing an answer while an older one is waiting replaces it: only the latest is sent
//
// Plain logic with everything injected (the network call, the clock, the timers, the
// storage), so it can be tested without a phone or a browser.

const DEFAULT_BACKOFF = [1000, 2000, 4000, 8000, 10000]

export function createAnswerQueue({
  key,
  send,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  random = Math.random,
  storage = null,
  onSaved = () => {},
  backoff = DEFAULT_BACKOFF,
  maxAgeMs = 6 * 3600_000,
}) {
  const pending = new Map() // question id -> { answer, confidence, locked, rev, queuedAt }
  const status = {} // question id -> { state: 'sending' | 'waiting' | 'saved' | 'rejected', ... }
  const listeners = new Set()
  let sending = false
  let failures = 0
  let timer = null
  let lastRev = 0
  let stopped = false // start()/stop() pause and resume it as the page mounts and unmounts

  const build = () => ({ byQuestion: { ...status }, pending: pending.size, sending, trouble: failures > 0 })
  let snapshot = build()

  function emit() {
    snapshot = build()
    for (const l of listeners) l()
  }

  function persist() {
    if (!storage) return
    try {
      if (pending.size === 0) storage.remove(key)
      else storage.set(key, JSON.stringify({ lastRev, entries: [...pending] }))
    } catch {
      /* private browsing or a full disk: the queue still works while the page stays open */
    }
  }

  // Strictly increasing, and close to the server's clock so two devices agree about "newer".
  const nextRev = () => (lastRev = Math.max(now(), lastRev + 1))

  function schedule() {
    if (timer || stopped) return
    const base = backoff[Math.min(failures - 1, backoff.length - 1)]
    timer = setTimer(() => {
      timer = null
      pump()
    }, Math.round(base * (0.75 + random() * 0.5)))
  }

  async function pump() {
    if (stopped || sending || pending.size === 0) return
    if (timer) {
      clearTimer(timer)
      timer = null
    }
    sending = true
    const batch = [...pending]
    for (const [qid] of batch) status[qid] = { state: 'sending' }
    emit()

    let res
    try {
      res = await send(
        Object.fromEntries(batch.map(([q, e]) => [q, e.answer])),
        Object.fromEntries(batch.map(([q, e]) => [q, e.rev])),
        Object.fromEntries(batch.filter(([, e]) => e.confidence).map(([q, e]) => [q, e.confidence])),
        Object.fromEntries(batch.filter(([, e]) => typeof e.locked === 'boolean').map(([q, e]) => [q, e.locked]))
      )
    } catch (err) {
      sending = false
      if (stopped) return // the page went away; start() will pick the answers up again
      const message = err?.message || 'No connection.'
      let sendNext = false
      if (err?.status === 401) {
        // Signed out: keep everything. After signing back in, the stored answers are sent.
        for (const [qid] of batch) status[qid] = { state: 'waiting', error: 'Please sign in again.' }
      } else if (err?.retryable === false) {
        // The server said no to the whole request (the class ended, say). Retrying can't help.
        for (const [qid, e] of batch) {
          if (pending.get(qid)?.rev === e.rev) {
            pending.delete(qid)
            status[qid] = { state: 'rejected', error: message }
          }
        }
        sendNext = true // anything newer that was queued meanwhile can still go
      } else {
        failures++
        for (const [qid] of batch) if (pending.has(qid)) status[qid] = { state: 'waiting', error: message }
        schedule()
      }
      persist()
      emit()
      // After a connection failure the retry timer does the resending, on its back-off schedule.
      if (sendNext) pump()
      return
    }

    sending = false
    failures = 0
    let savedAny = false
    for (const [qid, e] of batch) {
      const stillLatest = pending.get(qid)?.rev === e.rev
      const ok = res?.results?.[qid]
      if (!stillLatest) continue // changed again while this was in flight: the newer one goes next
      pending.delete(qid)
      if (ok) {
        status[qid] = { state: 'saved', savedAt: ok.submitted_at, stale: Boolean(ok.stale), confidence: ok.confidence ?? null, locked: Boolean(ok.locked) }
        savedAny = true
      } else {
        status[qid] = { state: 'rejected', error: res?.errors?.[qid] || 'This answer could not be saved.' }
      }
    }
    persist()
    emit()
    if (savedAny) onSaved()
    pump()
  }

  return {
    /**
     * answers: { questionId: answer }. Replaces any older unsent answer to the same question.
     * confidences (optional): { questionId: 'got' | 'lost' }, how sure the student says they are of that answer.
     * It travels with the answer, so a feeling is never attached to a different answer than the one it was about.
     */
    submit(answers, confidences = {}, locks = {}) {
      for (const [qid, answer] of Object.entries(answers)) {
        pending.set(qid, { answer, confidence: confidences[qid] || null, locked: typeof locks[qid] === 'boolean' ? locks[qid] : undefined, rev: nextRev(), queuedAt: now() })
        status[qid] = { state: 'sending' }
      }
      if (timer) {
        clearTimer(timer) // the student just tapped: try now rather than waiting out a back-off
        timer = null
      }
      persist()
      emit()
      pump()
    },

    /** The phone came back online, or the student tapped "Try again now". */
    retryNow() {
      if (pending.size === 0 || sending) return
      if (timer) {
        clearTimer(timer)
        timer = null
      }
      pump()
    },

    /** Forget a report about an answer (once the student has seen it). */
    dismiss(qid) {
      if (pending.has(qid)) return
      delete status[qid]
      emit()
    },

    /** Pick up answers left unsent when the page was closed or reloaded. */
    restore() {
      if (!storage) return
      try {
        const raw = storage.get(key)
        if (!raw) return
        const data = JSON.parse(raw)
        lastRev = Math.max(lastRev, Number(data.lastRev) || 0)
        for (const [qid, e] of data.entries || []) {
          if (e && e.answer && now() - e.queuedAt < maxAgeMs && !pending.has(qid)) {
            pending.set(qid, e)
            status[qid] = { state: 'waiting', error: 'Not sent before you left this page.' }
          }
        }
      } catch {
        storage.remove(key)
      }
      if (pending.size) {
        emit()
        pump()
      }
    },

    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    getSnapshot: () => snapshot,

    /** The page is showing: pick up anything left unsent and carry on. Safe to call again after stop(). */
    start() {
      stopped = false
      this.restore()
      this.retryNow()
    },

    /** The page went away: stop timers. Nothing is lost; unsent answers stay queued and stored. */
    stop() {
      stopped = true
      if (timer) clearTimer(timer)
      timer = null
    },

    destroy() {
      this.stop()
    },
  }
}
