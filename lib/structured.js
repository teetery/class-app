// Matching and sorting questions.
//
//   match: each item is paired with one option (an option may be used more than once, so this also covers
//          "sort these accounts into Asset / Liability / Equity"). Stored: choices = the options, spec.items = the items,
//          correct.map[i] = the right option for item i.
//   sort:  put the items in order. Stored: choices = the items IN THE CORRECT ORDER, correct.order = [0, 1, 2, ...].
//
// Because the authored order gives the game away (a sort's choices ARE the answer, and a match's options usually follow
// its items), a student is never sent it. Each student gets the items shuffled, the same way every time, and answers with
// the original numbers, so nothing about the answer is guessable from the order they see.

export const STRUCTURED_KINDS = ['match', 'sort']
export const isStructured = (q) => STRUCTURED_KINDS.includes(q?.kind)

function seedOf(text) {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}

// A repeatable shuffle of 0..n-1 for this seed (Fisher-Yates over a small seeded generator).
export function shuffled(n, seed) {
  let a = seedOf(seed) || 1
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const out = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

const texts = (list) => (Array.isArray(list) ? list.map((text, i) => ({ i, text })) : [])

/** The items and options as the instructor wrote them (never sent to students). */
export function authoredView(q) {
  const choices = Array.isArray(q.choices) ? q.choices : []
  if (q.kind === 'match') return { items: texts(q.spec?.items), options: texts(choices) }
  if (q.kind === 'sort') return { items: texts(choices), options: [] }
  return {}
}

/**
 * What one student is shown: items and options in an order of their own. Items carry their original number (i) so the
 * answer can be sent without revealing anything. A sort never starts already in order.
 */
export function studentView(q, studentId) {
  const a = authoredView(q)
  const seed = `${studentId}|${q.id}`
  if (q.kind === 'match') {
    return { items: a.items, options: shuffled(a.options.length, seed).map((i) => a.options[i]) }
  }
  if (q.kind === 'sort') {
    const n = a.items.length
    let order = shuffled(n, seed)
    if (n > 1 && order.every((v, i) => v === i)) order = [...order.slice(1), order[0]] // never hand over the answer
    return { items: order.map((i) => a.items[i]), options: [] }
  }
  return {}
}

/** How much of an answer is right, from 0 to 1 (each item, or each position, counts the same). */
export function structuredCredit(kind, key, answer) {
  if (kind === 'match') {
    const want = key?.map || []
    const got = Array.isArray(answer?.map) ? answer.map : []
    return want.length ? want.filter((o, i) => got[i] === o).length / want.length : 0
  }
  const n = key?.order?.length || 0
  const got = Array.isArray(answer?.order) ? answer.order : []
  return n ? key.order.filter((v, p) => got[p] === v).length / n : 0
}

/** Check and tidy what a student sent. Throws a message a student can act on. */
export function cleanStructuredAnswer(q, raw) {
  const a = authoredView(q)
  if (q.kind === 'match') {
    const map = Array.isArray(raw?.map) ? raw.map : []
    if (map.length !== a.items.length) throw new Error('Match every item.')
    const clean = map.map((o) => (o === null || o === undefined || o === '' ? null : o))
    if (clean.some((o) => o !== null && !(Number.isInteger(o) && o >= 0 && o < a.options.length))) throw new Error('Pick one of the options for each item.')
    if (clean.every((o) => o === null)) throw new Error('Match at least one item.')
    return { map: clean }
  }
  const n = a.items.length
  const order = Array.isArray(raw?.order) ? raw.order : []
  if (order.length !== n || new Set(order).size !== n || order.some((v) => !Number.isInteger(v) || v < 0 || v >= n)) {
    throw new Error('Put every item in order.')
  }
  return { order }
}

/** The key with its words filled in, for showing once the answer has been revealed. */
export function describeKey(q) {
  const a = authoredView(q)
  if (q.kind === 'match') {
    const map = q.correct?.map || []
    return { map, pairs: a.items.map((it, i) => ({ item: it.text, option: a.options[map[i]]?.text ?? '' })) }
  }
  return { order: q.correct?.order || a.items.map((_, i) => i), texts: a.items.map((x) => x.text) }
}

/** For the results chart: how many got each item (or each place) right. */
export function partsOf(q, answers) {
  const a = authoredView(q)
  if (q.kind === 'match') {
    const want = q.correct?.map || []
    return a.items.map((it, i) => ({ label: it.text, right: answers.filter((x) => x?.map?.[i] === want[i]).length }))
  }
  return a.items.map((it, p) => ({ label: `${p + 1}. ${it.text}`, right: answers.filter((x) => x?.order?.[p] === p).length }))
}
