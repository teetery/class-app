import { clock } from './clock.js'

// Simple in-memory counters. This is fine because the app runs as one process.
// Counters reset if the app restarts, which is acceptable for these limits.
const buckets = (globalThis.__classRateLimits ??= new Map())

/** Returns true if the action is allowed, false if the limit is used up. */
export function hit(key, limit, windowMs) {
  const t = clock.now()
  const b = buckets.get(key)
  if (!b || t - b.start >= windowMs) {
    buckets.set(key, { start: t, n: 1, windowMs })
    if (buckets.size > 20000) sweep(t)
    return true
  }
  if (b.n >= limit) return false
  b.n += 1
  return true
}

function sweep(t) {
  for (const [k, b] of buckets) {
    if (t - b.start >= b.windowMs) buckets.delete(k)
  }
}

export function resetRateLimits() {
  buckets.clear()
}
