// Run with:  node tests/classFlow.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-flow-'))
fs.mkdirSync(path.join(work, 'lib'), { recursive: true })
fs.copyFileSync(path.join(root, 'lib/classFlow.js'), path.join(work, 'lib/classFlow.js'))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')
const { nextStep, stepRequest, focusOf, projectorShows, answeredLine } = await import(pathToFileURL(path.join(work, 'lib/classFlow.js')).href)

const q = (id, o = {}) => ({ id, status: 'pending', show_results: false, reveal: false, has_key: true, ...o })
const run = (o = {}) => ({ id: 'r', status: 'live', mode: 'live', focus_question_id: null, attendance_open: false, show_attendance: false, ...o })

let n = 0
const t = (name, fn) => (fn(), n++, console.log('  ok  ', name))
const kind = (r, qs) => nextStep(r, qs)?.kind

console.log('The next step of a live class')

t('nothing asked yet: ask the first question', () => {
  const s = nextStep(run(), [q('a'), q('b')])
  assert.deepEqual([s.kind, s.label, s.qid], ['ask', 'Ask Q1', 'a'])
})

t('a question is open: close it', () => {
  const s = nextStep(run({ focus_question_id: 'a' }), [q('a', { status: 'open' }), q('b')])
  assert.deepEqual([s.kind, s.label, s.qids], ['close', 'Close', ['a']])
})

t('closed: show the answer (the results were already on the instructor\'s screen)', () => {
  assert.equal(kind(run({ focus_question_id: 'a' }), [q('a', { status: 'closed' }), q('b')]), 'answer')
})

t('showing the results chart on a projector is not a step of its own: the answer still comes next', () => {
  assert.equal(kind(run({ focus_question_id: 'a' }), [q('a', { status: 'closed', show_results: true }), q('b')]), 'answer')
})

t('answer shown: on to the next question', () => {
  const s = nextStep(run({ focus_question_id: 'a' }), [q('a', { status: 'closed', show_results: true, reveal: true }), q('b'), q('c')])
  assert.deepEqual([s.kind, s.label], ['ask', 'Ask Q2'])
})

t('showing the answer counts as having shown the results (the chart appears with it)', () => {
  assert.equal(kind(run({ focus_question_id: 'a' }), [q('a', { status: 'closed', reveal: true }), q('b')]), 'ask')
})

t('a poll has no answer to show: straight on to the next question', () => {
  const poll = (o) => q('p', { has_key: false, status: 'closed', ...o })
  assert.equal(kind(run({ focus_question_id: 'p' }), [poll(), q('b')]), 'ask')
  assert.equal(kind(run({ focus_question_id: 'p' }), [poll({ show_results: true }), q('b')]), 'ask')
})

t('after the last question, the only thing left is to end the class', () => {
  const s = nextStep(run({ focus_question_id: 'b' }), [q('a', { status: 'closed', reveal: true }), q('b', { status: 'closed', show_results: true, reveal: true })])
  assert.equal(s.kind, 'end')
  assert.equal(stepRequest(s, 'r'), null, 'ending a class is never done by a shortcut')
})

t('it always asks the first question not yet asked, even if the instructor skipped around', () => {
  const qs = [q('a', { status: 'closed', reveal: true }), q('b'), q('c', { status: 'closed', reveal: true }), q('d')]
  assert.equal(nextStep(run({ focus_question_id: 'c' }), qs).qid, 'b')
})

t('"Ask again" on an old question puts it in focus, and the sequence carries on from there', () => {
  const qs = [q('a', { status: 'closed', reveal: true }), q('b', { status: 'closed', reveal: true }), q('c')]
  assert.equal(nextStep(run({ focus_question_id: 'a' }), [{ ...qs[0], reveal: false }, qs[1], qs[2]]).kind, 'answer')
  assert.equal(nextStep(run({ focus_question_id: 'a' }), [{ ...qs[0], status: 'open' }, qs[1], qs[2]]).kind, 'close')
})

t('two questions open at once: close both', () => {
  const s = nextStep(run(), [q('a', { status: 'open' }), q('b', { status: 'open' })])
  assert.deepEqual(s.qids, ['a', 'b'])
})

t('with nothing pinned, the latest closed question is the one in focus', () => {
  const qs = [q('a', { status: 'closed', closed_at: '2026-12-11T10:00:00Z', reveal: true }), q('b', { status: 'closed', closed_at: '2026-12-11T10:05:00Z' })]
  assert.equal(focusOf(run(), qs).id, 'b')
  assert.equal(kind(run(), qs), 'answer')
})

t('there is no next step for a quiz or a class that has ended', () => {
  assert.equal(nextStep(run({ mode: 'quiz' }), [q('a')]), null)
  assert.equal(nextStep(run({ status: 'ended' }), [q('a')]), null)
  assert.equal(nextStep(null, []), null)
})

console.log('Carrying a step out')

t('each step becomes the right request', () => {
  const qs = [q('a'), q('b', { status: 'open' })]
  assert.deepEqual(stepRequest({ kind: 'ask', qid: 'a' }, 'R'), { method: 'POST', path: '/instructor/runs/R/open', body: { question_ids: ['a'] } })
  assert.deepEqual(stepRequest({ kind: 'close', qids: ['a', 'b'] }, 'R'), { method: 'POST', path: '/instructor/runs/R/close', body: { question_ids: ['a', 'b'] } })
  assert.deepEqual(stepRequest({ kind: 'results', qid: 'a' }, 'R'), { method: 'PATCH', path: '/instructor/runs/R/questions/a', body: { show_results: true } })
  assert.deepEqual(stepRequest({ kind: 'answer', qid: 'a' }, 'R'), { method: 'PATCH', path: '/instructor/runs/R/questions/a', body: { reveal: true } })
  assert.equal(stepRequest(null, 'R'), null)
  assert.ok(qs)
})

console.log('What the big screen shows')

t('the check-in code, a question, or a waiting screen, whichever the instructor chose last', () => {
  const asked = [q('a', { status: 'open' })]
  assert.equal(projectorShows(run({ attendance_open: true, show_attendance: true }), []), 'attendance')
  assert.equal(projectorShows(run({ attendance_open: true, show_attendance: true }), asked), 'attendance', 'the instructor just showed the code')
  assert.equal(projectorShows(run({ attendance_open: true, show_attendance: false, focus_question_id: 'a' }), asked), 'question', 'a question was asked after: it wins, while attendance stays open')
  assert.equal(projectorShows(run({ attendance_open: true, show_attendance: false }), []), 'attendance', 'nothing else to show')
  assert.equal(projectorShows(run(), []), 'waiting')
  assert.equal(projectorShows(run({ focus_question_id: 'a' }), asked), 'question')
})

console.log('Counting answers')

t('never "6 / 4": more can answer than checked in', () => {
  assert.equal(answeredLine(3, 24, 'checked in'), '3 of 24 checked in have answered')
  assert.equal(answeredLine(6, 4, 'checked in'), '6 answered · 4 checked in')
  assert.equal(answeredLine(6, 0, 'checked in'), '6 answered')
  assert.equal(answeredLine(0, 1, 'checked in'), '0 of 1 checked in has answered')
  assert.equal(answeredLine(0, 24, 'in this section'), '0 of 24 in this section have answered')
})

console.log(`\nAll ${n} class-flow tests passed`)
fs.rmSync(work, { recursive: true, force: true })
