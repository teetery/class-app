// Run with:  node tests/queue.test.mjs
// Tests the answer queue (retries when the connection drops) with a pretend network and a pretend clock.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-queue-'))
fs.mkdirSync(path.join(work, 'lib'), { recursive: true })
fs.copyFileSync(path.join(root, 'lib/answerQueue.js'), path.join(work, 'lib/answerQueue.js'))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')
const { createAnswerQueue } = await import(pathToFileURL(path.join(work, 'lib/answerQueue.js')).href)

// ---------------------------------------------------------------------------
// A pretend phone: a network that fails when told to, a clock, timers, and storage.
// ---------------------------------------------------------------------------
const ok = (answers) => ({
  results: Object.fromEntries(Object.keys(answers).map((q) => [q, { submitted_at: '2026-12-11T10:00:00Z', score: 2 }])),
  errors: {},
})
const noConnection = () => Promise.reject(Object.assign(new Error('No connection.'), { status: 0, retryable: true }))
const serverBusy = () => Promise.reject(Object.assign(new Error('The server is busy.'), { status: 503, retryable: true }))
const refused = (msg = 'This class has ended.') => () => Promise.reject(Object.assign(new Error(msg), { status: 409, retryable: false }))
const signedOut = () => Promise.reject(Object.assign(new Error('Please sign in.'), { status: 401, retryable: false }))

function phone({ storage = new Map(), clockStart = 1_000_000, ...opts } = {}) {
  const sent = [] // every request that went out
  const script = [] // what each next request should do (default: succeed)
  const timers = []
  let clock = clockStart
  let nextId = 1
  const saved = []
  const q = createAnswerQueue({
    key: 'k',
    now: () => clock,
    random: () => 0.5, // no jitter, so back-off delays are exact
    setTimer: (fn, ms) => {
      const t = { id: nextId++, fn, ms }
      timers.push(t)
      return t.id
    },
    clearTimer: (id) => {
      const i = timers.findIndex((t) => t.id === id)
      if (i >= 0) timers.splice(i, 1)
    },
    storage: { get: (k) => storage.get(k) ?? null, set: (k, v) => storage.set(k, v), remove: (k) => storage.delete(k) },
    send: (answers, revs, confidences) => {
      sent.push({ answers, revs, confidences })
      return Promise.resolve((script.shift() ?? ok)(answers, revs))
    },
    onSaved: () => saved.push(clock),
    ...opts,
  })
  const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
  }
  return {
    q, sent, script, timers, storage, saved,
    settle,
    state: (qid) => q.getSnapshot().byQuestion[qid],
    snap: () => q.getSnapshot(),
    tick: (ms) => (clock += ms),
    // run the next timer, as if its delay had passed; returns how long it was waiting
    async fire() {
      const t = timers.shift()
      assert.ok(t, 'a retry was scheduled')
      t.fn()
      await settle()
      return t.ms
    },
  }
}

let n = 0
const t = async (name, fn) => {
  await fn()
  n++
  console.log('  ok  ', name)
}

console.log('Sending answers')

await t('an answer is sent at once, reported saved, and nothing is left in storage', async () => {
  const p = phone()
  p.q.submit({ q1: { index: 2 } })
  assert.equal(p.state('q1').state, 'sending')
  await p.settle()
  assert.deepEqual(p.sent.map((s) => Object.keys(s.answers)), [['q1']])
  assert.equal(p.state('q1').state, 'saved')
  assert.equal(p.state('q1').savedAt, '2026-12-11T10:00:00Z')
  assert.equal(p.snap().pending, 0)
  assert.equal(p.storage.has('k'), false)
  assert.equal(p.saved.length, 1, 'the page is told to refresh')
})

await t('a whole quiz goes out in one request', async () => {
  const p = phone()
  p.q.submit({ q1: { index: 0 }, q2: { value: 5 }, q3: { text: 'x' } })
  await p.settle()
  assert.equal(p.sent.length, 1)
  assert.deepEqual(Object.keys(p.sent[0].answers).sort(), ['q1', 'q2', 'q3'])
  assert.ok(['q1', 'q2', 'q3'].every((q) => p.state(q).state === 'saved'))
})

console.log('Saying how sure you are')

await t('"Got it" or "I\'m lost" is sent with the answer, and saved with it', async () => {
  const p = phone()
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.deepEqual(p.sent[0].confidences, {}, 'a plain answer carries no feeling')
  p.q.submit({ q1: { index: 1 } }, { q1: 'got' }) // the same answer again, now with how sure they are
  await p.settle()
  assert.deepEqual(p.sent[1].confidences, { q1: 'got' })
  assert.ok(p.sent[1].revs.q1 > p.sent[0].revs.q1, 'as a newer version of the same answer')
  assert.equal(p.state('q1').state, 'saved')
})

await t('a feeling that could not be sent is kept with its answer and sent when the connection returns', async () => {
  const storage = new Map()
  const first = phone({ storage })
  first.script.push(noConnection)
  first.q.submit({ q1: { index: 0 }, q2: { index: 1 } }, { q1: 'lost' })
  await first.settle()
  first.q.destroy()
  const second = phone({ storage, clockStart: 1_005_000 })
  second.q.restore()
  await second.settle()
  assert.deepEqual(second.sent[0].confidences, { q1: 'lost' }, 'q2 had no feeling, q1 did')
})

console.log('When the connection drops')

await t('a failed send is held, reported as not saved, and retried with growing pauses until it works', async () => {
  const p = phone()
  p.script.push(noConnection, serverBusy, noConnection, noConnection, noConnection, noConnection)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.equal(p.state('q1').state, 'waiting')
  assert.equal(p.state('q1').error, 'No connection.')
  assert.equal(p.snap().pending, 1)
  assert.equal(p.snap().trouble, true)
  assert.ok(p.storage.has('k'), 'kept on the phone')

  const waits = []
  for (let i = 0; i < 5; i++) waits.push(await p.fire())
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 10000], 'back-off, then a steady 10 seconds')
  assert.equal(p.state('q1').error, 'No connection.')

  // the connection comes back
  assert.equal(await p.fire(), 10000)
  assert.equal(p.state('q1').state, 'saved')
  assert.equal(p.snap().trouble, false)
  assert.equal(p.snap().pending, 0)
  assert.equal(p.storage.has('k'), false, 'storage cleared once it is saved')
  assert.equal(p.sent.length, 7)
  assert.equal(p.timers.length, 0, 'no more retries scheduled')
})

await t('"Try again now" and coming back online do not wait out the pause', async () => {
  const p = phone()
  p.script.push(noConnection)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.equal(p.timers.length, 1)
  p.q.retryNow()
  await p.settle()
  assert.equal(p.state('q1').state, 'saved')
  assert.equal(p.timers.length, 0, 'the waiting retry was cancelled')
  p.q.retryNow() // nothing left to send
  await p.settle()
  assert.equal(p.sent.length, 2)
})

await t('tapping Submit again during a pause sends right away', async () => {
  const p = phone()
  p.script.push(noConnection)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  p.q.submit({ q1: { index: 2 } })
  await p.settle()
  assert.equal(p.state('q1').state, 'saved')
  assert.deepEqual(p.sent[1].answers.q1, { index: 2 })
})

await t('answers changed while a request is already out are replaced: only the latest is ever sent', async () => {
  const p = phone()
  let release
  p.script.push(() => new Promise((r) => (release = () => r(ok({ q1: 1 })))))
  p.q.submit({ q1: { index: 0 } }) // goes out and hangs
  await p.settle()
  p.q.submit({ q1: { index: 1 } }) // waits its turn...
  p.q.submit({ q1: { index: 2 } }) // ...and is replaced before it was ever sent
  release()
  await p.settle()
  assert.deepEqual(p.sent.map((s) => s.answers.q1), [{ index: 0 }, { index: 2 }], 'the in-between answer was never sent')
  assert.ok(p.sent[1].revs.q1 > p.sent[0].revs.q1, 'and the later one is the newer revision')
  assert.equal(p.state('q1').state, 'saved')
})

console.log('When requests overlap or arrive late')

await t('only one request is out at a time, so answers cannot arrive out of order', async () => {
  const p = phone()
  let finish
  p.script.push(() => new Promise((r) => (finish = () => r(ok({ q1: 1 })))))
  p.q.submit({ q1: { index: 0 } })
  await p.settle()
  assert.equal(p.sent.length, 1)
  p.q.submit({ q1: { index: 1 } }) // changed her mind while the first is still crawling
  await p.settle()
  assert.equal(p.sent.length, 1, 'the second waits for the first')
  assert.equal(p.snap().pending, 1)

  finish()
  await p.settle()
  assert.equal(p.sent.length, 2, 'then the newer answer goes')
  assert.deepEqual(p.sent[1].answers.q1, { index: 1 })
  assert.ok(p.sent[1].revs.q1 > p.sent[0].revs.q1)
  assert.equal(p.state('q1').state, 'saved')
  assert.equal(p.snap().pending, 0)
})

await t('the older request finishing does NOT mark the newer answer as saved', async () => {
  const p = phone()
  let finish
  p.script.push(() => new Promise((r) => (finish = () => r(ok({ q1: 1 })))))
  p.q.submit({ q1: { index: 0 } })
  await p.settle()
  p.q.submit({ q1: { index: 1 } })
  finish()
  // between the first finishing and the second finishing, the newer answer is still unsaved
  await Promise.resolve()
  assert.notEqual(p.state('q1')?.state, 'saved')
})

await t('revision numbers keep increasing even if the clock does not move (or goes backwards)', async () => {
  const p = phone()
  p.script.push(noConnection, noConnection, noConnection)
  const revs = []
  for (const i of [0, 1, 2]) {
    p.q.submit({ q1: { index: i } })
    await p.settle()
    revs.push(p.sent.at(-1).revs.q1)
    p.tick(-5) // a clock that steps backwards
  }
  assert.ok(revs[0] < revs[1] && revs[1] < revs[2], revs.join(' < '))
})

console.log('When the server says no')

await t('an answer the server refuses is reported and dropped, never retried', async () => {
  const p = phone()
  p.script.push(() => ({ results: {}, errors: { q1: 'Time’s up: this question is closed.' } }))
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.deepEqual(p.state('q1'), { state: 'rejected', error: 'Time’s up: this question is closed.' })
  assert.equal(p.snap().pending, 0)
  assert.equal(p.timers.length, 0)
  assert.equal(p.sent.length, 1)
  assert.equal(p.storage.has('k'), false)
})

await t('in a quiz, one refused answer does not stop the others being saved', async () => {
  const p = phone()
  p.script.push(() => ({ results: { q1: { submitted_at: 'T' }, q3: { submitted_at: 'T' } }, errors: { q2: 'Enter a number.' } }))
  p.q.submit({ q1: { index: 1 }, q2: { value: NaN }, q3: { text: 'x' } })
  await p.settle()
  assert.deepEqual([p.state('q1').state, p.state('q2').state, p.state('q3').state], ['saved', 'rejected', 'saved'])
  assert.equal(p.state('q2').error, 'Enter a number.')
})

await t('a refusal of the whole request (the class ended) is final too', async () => {
  const p = phone()
  p.script.push(refused())
  p.q.submit({ q1: { index: 1 }, q2: { index: 0 } })
  await p.settle()
  assert.equal(p.state('q1').state, 'rejected')
  assert.equal(p.state('q2').error, 'This class has ended.')
  assert.equal(p.snap().pending, 0)
  assert.equal(p.timers.length, 0)
})

await t('a signed-out phone keeps its answers for after sign-in instead of throwing them away', async () => {
  const p = phone()
  p.script.push(signedOut)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.equal(p.state('q1').state, 'waiting')
  assert.equal(p.state('q1').error, 'Please sign in again.')
  assert.equal(p.snap().pending, 1)
  assert.equal(p.timers.length, 0, 'no pointless retry loop')
  assert.ok(p.storage.has('k'))
})

await t('a stale result (a newer answer was already saved) still counts as settled', async () => {
  const p = phone()
  p.script.push(() => ({ results: { q1: { submitted_at: 'T', stale: true } }, errors: {} }))
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.deepEqual(p.state('q1'), { state: 'saved', savedAt: 'T', stale: true, confidence: null, locked: false })
  assert.equal(p.snap().pending, 0)
})

await t('a report can be dismissed once read, but a waiting answer cannot', async () => {
  const p = phone()
  p.script.push(() => ({ results: {}, errors: { q1: 'closed' } }), noConnection)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  p.q.dismiss('q1')
  assert.equal(p.state('q1'), undefined)
  p.q.submit({ q2: { index: 1 } })
  await p.settle()
  p.q.dismiss('q2')
  assert.equal(p.state('q2').state, 'waiting', 'still waiting, still shown')
})

console.log('When the page is closed or reloaded')

await t('unsent answers survive a reload and are sent when the page comes back', async () => {
  const storage = new Map()
  const first = phone({ storage })
  first.script.push(noConnection)
  first.q.submit({ q1: { index: 2 }, q2: { value: 12500 } })
  await first.settle()
  first.q.destroy() // the page is gone
  assert.ok(storage.has('k'))

  const second = phone({ storage, clockStart: 1_005_000 })
  assert.equal(second.sent.length, 0)
  second.q.restore()
  assert.equal(second.state('q1').state, 'sending', 'it is trying again straight away')
  await second.settle()
  assert.deepEqual(second.sent[0].answers, { q1: { index: 2 }, q2: { value: 12500 } })
  assert.ok(['q1', 'q2'].every((q) => second.state(q).state === 'saved'))
  assert.equal(storage.has('k'), false)
  // revisions carry on from where they left off, so a restored answer can't look older than one made before the reload
  assert.ok(second.sent[0].revs.q1 >= first.sent[0].revs.q1)
})

await t('very old unsent answers are dropped, and damaged storage is ignored', async () => {
  const storage = new Map()
  const old = phone({ storage })
  old.script.push(noConnection)
  old.q.submit({ q1: { index: 2 } })
  await old.settle()
  const later = phone({ storage, clockStart: 1_000_000 + 7 * 3600_000 })
  later.q.restore()
  await later.settle()
  assert.equal(later.sent.length, 0, 'older than six hours: not sent')

  const bad = new Map([['k', '{not json']])
  const p = phone({ storage: bad })
  p.q.restore()
  await p.settle()
  assert.equal(p.sent.length, 0)
  assert.equal(bad.has('k'), false, 'the damaged entry was cleared')
})

await t('a destroyed queue stops retrying', async () => {
  const p = phone()
  p.script.push(noConnection)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  p.q.destroy()
  assert.equal(p.timers.length, 0)
  p.q.retryNow()
  await p.settle()
  assert.equal(p.sent.length, 1)
})

await t('mounting, unmounting and mounting again (as React does in development) leaves the queue working', async () => {
  const p = phone()
  p.script.push(noConnection)
  const seen = []
  const stopListening = p.q.subscribe(() => seen.push(p.snap().pending))
  p.q.start() // the page appears
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.equal(p.state('q1').state, 'waiting')
  p.q.stop() // React tears the page down...
  assert.equal(p.timers.length, 0, 'no stray retry timer while the page is gone')
  p.q.start() // ...and puts it back
  await p.settle()
  assert.equal(p.state('q1').state, 'saved', 'the answer was sent after the page came back')
  assert.ok(seen.length >= 3, 'and the page was still being told about changes')
  p.q.submit({ q2: { index: 0 } })
  await p.settle()
  assert.equal(p.state('q2').state, 'saved', 'it keeps working')
  stopListening()
})

await t('the page is told about every change, and can stop listening', async () => {
  const p = phone()
  let calls = 0
  const stop = p.q.subscribe(() => calls++)
  p.q.submit({ q1: { index: 1 } })
  await p.settle()
  assert.ok(calls >= 2, 'at least "sending" and "saved"')
  const before = p.snap()
  assert.equal(p.snap(), before, 'the snapshot is stable between changes')
  stop()
  const seen = calls
  p.q.submit({ q1: { index: 2 } })
  await p.settle()
  assert.equal(calls, seen)
})

console.log(`\nAll ${n} connection tests passed`)
fs.rmSync(work, { recursive: true, force: true })
