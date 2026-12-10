// Pushes "something changed" nudges to open pages (Server-Sent Events).
// A nudge carries no data: the page simply re-fetches what it needs through
// the normal, permission-checked API. That keeps this file free of any rules
// about who may see what.
//
// Works because the app runs as a single Node process. Running several
// copies of the app would need a shared channel (Redis, Postgres NOTIFY).

const registry = (globalThis.__classEvents ??= { clients: new Map(), timers: new Map() })

export function subscribe(sessionId, isInstructor, send) {
  let set = registry.clients.get(sessionId)
  if (!set) {
    set = new Set()
    registry.clients.set(sessionId, set)
  }
  const client = { isInstructor, send }
  set.add(client)
  return () => {
    set.delete(client)
    if (set.size === 0) registry.clients.delete(sessionId)
  }
}

function emit(sessionId, kind) {
  const set = registry.clients.get(sessionId)
  if (!set) return
  for (const c of set) {
    // "state" (questions, attendance switch) goes to everyone.
    // "activity" (answers and check-ins arriving) only matters to instructors.
    if (kind === 'state' || c.isInstructor) {
      try {
        c.send(kind)
      } catch {
        /* a dead connection cleans itself up */
      }
    }
  }
}

export function publish(sessionId, kind) {
  if (kind === 'state') {
    emit(sessionId, 'state')
    return
  }
  // Answers can arrive hundreds per second; tell instructors at most ~3 times a second.
  if (registry.timers.has(sessionId)) return
  const timer = setTimeout(() => {
    registry.timers.delete(sessionId)
    emit(sessionId, 'activity')
  }, 300)
  timer.unref?.()
  registry.timers.set(sessionId, timer)
}

export function connectionCount() {
  let n = 0
  for (const set of registry.clients.values()) n += set.size
  return n
}
