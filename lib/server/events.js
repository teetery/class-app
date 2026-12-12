// Pushes "something changed" nudges to open pages (Server-Sent Events).
// A nudge carries no data: the page simply re-fetches what it needs through
// the normal, permission-checked API. That keeps this file free of any rules
// about who may see what.
//
// Channels are plain strings such as "run:abc123" (everything inside one class)
// and "section:xyz" (a class starting or ending for a section's students).
//
// Works because the app runs as a single Node process. Running several
// copies of the app would need a shared channel (Redis, Postgres NOTIFY).

const registry = (globalThis.__classEvents ??= { clients: new Map(), timers: new Map() })

export const CHANNEL_PATTERN = /^(run|section):[A-Za-z0-9_-]{1,64}$/

export function subscribe(channels, isInstructor, send) {
  const client = { isInstructor, send }
  for (const ch of channels) {
    let set = registry.clients.get(ch)
    if (!set) registry.clients.set(ch, (set = new Set()))
    set.add(client)
  }
  return () => {
    for (const ch of channels) {
      const set = registry.clients.get(ch)
      if (!set) continue
      set.delete(client)
      if (set.size === 0) registry.clients.delete(ch)
    }
  }
}

function emit(channel, kind) {
  const set = registry.clients.get(channel)
  if (!set) return
  for (const c of set) {
    // "state" (questions opening, attendance switching) goes to everyone.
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

// An emoji reaction is the one thing that travels with data (just the emoji, nothing about who sent it). They arrive in
// bursts, so they are gathered for a moment and sent together.
const reactionQueues = (globalThis.__classReactions ??= new Map())
export function publishReaction(channel, emoji) {
  let q = reactionQueues.get(channel)
  if (!q) {
    q = { emojis: [], timer: null }
    reactionQueues.set(channel, q)
  }
  if (q.emojis.length < 40) q.emojis.push(emoji)
  if (q.timer) return
  q.timer = setTimeout(() => {
    reactionQueues.delete(channel)
    const set = registry.clients.get(channel)
    if (!set) return
    const data = JSON.stringify(q.emojis)
    for (const c of set) {
      try {
        c.send('reaction', data)
      } catch {
        /* a dead connection cleans itself up */
      }
    }
  }, 350)
  q.timer.unref?.()
}

export function publish(channel, kind) {
  if (kind === 'state') {
    emit(channel, 'state')
    return
  }
  // Answers can arrive hundreds per second; tell instructors at most ~3 times a second.
  if (registry.timers.has(channel)) return
  const timer = setTimeout(() => {
    registry.timers.delete(channel)
    emit(channel, 'activity')
  }, 300)
  timer.unref?.()
  registry.timers.set(channel, timer)
}

export function connectionCount() {
  const seen = new Set()
  for (const set of registry.clients.values()) for (const c of set) seen.add(c)
  return seen.size
}
