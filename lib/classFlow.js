// What an instructor does, over and over, during a live class: ask a question, close it, show the
// results, show the answer, move on. This works out which of those is next, so the control panel can
// offer one big button for it (and the projector can answer to one key) instead of five small ones
// per question. Plain logic with no screens in it, so it can be tested on its own.

const hasKey = (q) => (q.has_key !== undefined ? !!q.has_key : !!q.correct)

/** The question the projector is showing, or would show: the one the instructor pinned, else the latest closed one. */
export function focusOf(run, questions) {
  if (!run || run.mode === 'quiz') return null
  const pinned = questions.find((q) => q.id === run.focus_question_id && q.status !== 'pending')
  if (pinned) return pinned
  const open = [...questions].reverse().find((q) => q.status === 'open')
  if (open) return open
  const closed = questions.filter((q) => q.status === 'closed')
  return closed.sort((a, b) => String(b.closed_at || '').localeCompare(String(a.closed_at || '')))[0] || null
}

/** What the big screen shows right now: 'attendance', 'question', or 'waiting'. */
export function projectorShows(run, questions) {
  if (!run) return 'waiting'
  if (run.attendance_open && run.show_attendance) return 'attendance'
  return focusOf(run, questions) ? 'question' : run.attendance_open ? 'attendance' : 'waiting'
}

/**
 * The next sensible step in a live class, or null when there isn't one (a quiz, or a class that
 * has ended). kind is one of: ask, close, answer, end. (The results chart is never a step: the instructor sees
 * it live; putting it on a projector is its own switch.)
 */
export function nextStep(run, questions) {
  if (!run || run.status !== 'live' || run.mode === 'quiz') return null
  const total = questions.length

  const open = questions.filter((q) => q.status === 'open')
  if (open.length) {
    const q = open[open.length - 1]
    return { kind: 'close', label: 'Close', qid: q.id, qids: open.map((x) => x.id), index: questions.indexOf(q), total }
  }

  const focus = focusOf(run, questions)
  if (focus && focus.status === 'closed') {
    const i = questions.indexOf(focus)
    // The instructor watches the results come in on their own screen, so there is no step for them: showing the
    // chart on a projector is a separate switch. What is left to show is the answer (and its explanation).
    if (hasKey(focus) && !focus.reveal) return { kind: 'answer', label: 'Show answer', qid: focus.id, index: i, total }
  }

  const next = questions.find((q) => q.status === 'pending')
  if (next) {
    const i = questions.indexOf(next)
    return { kind: 'ask', label: `Ask Q${i + 1}`, qid: next.id, index: i, total }
  }
  return { kind: 'end', label: 'End class', index: total - 1, total }
}

/** The request that carries out a step; ending a class is never done from here (it asks first). */
export function stepRequest(step, runId) {
  const base = `/instructor/runs/${runId}`
  switch (step?.kind) {
    case 'ask':
      return { method: 'POST', path: `${base}/open`, body: { question_ids: [step.qid] } }
    case 'close':
      return { method: 'POST', path: `${base}/close`, body: { question_ids: step.qids } }
    case 'results':
      return { method: 'PATCH', path: `${base}/questions/${step.qid}`, body: { show_results: true } }
    case 'answer':
      return { method: 'PATCH', path: `${base}/questions/${step.qid}`, body: { reveal: true } }
    default:
      return null
  }
}

/** "6 answered · 4 checked in", never "6 / 4" (more can answer than checked in; the count of students isn't a ceiling). */
export function answeredLine(answered, total, label) {
  if (!total) return `${answered} answered`
  if (answered > total) return `${answered} answered · ${total} ${label}`
  return `${answered} of ${total} ${label} ${total === 1 ? 'has' : 'have'} answered`
}
