'use client'

import Countdown from '@/components/Countdown'
import { answeredLine, focusOf, nextStep, projectorShows } from '@/lib/classFlow'

// The one place to look during class: what's happening now, what the projector is showing, and a single
// big button for the next thing to do. (The list of every question is still below for jumping around.)
export default function NowCard({ run, questions, summary, clock, onStep, onExtend, onShowCode, onEnd }) {
  const step = nextStep(run, questions)
  const open = questions.filter((q) => q.status === 'open')
  const current = open[open.length - 1] || focusOf(run, questions)
  const index = current ? questions.indexOf(current) : -1
  const denominator = summary.attendance > 0 ? summary.attendance : summary.enrolled
  const denomLabel = summary.attendance > 0 ? 'checked in' : 'in this section'
  const screen = projectorShows(run, questions)

  let kicker
  let title
  if (!current) {
    kicker = 'Ready'
    title = questions.length === 0 ? 'This session has no questions yet.' : 'Nothing asked yet.'
  } else {
    kicker = `Question ${index + 1} of ${questions.length} · ${current.status === 'open' ? 'open' : 'closed'}`
    title = current.prompt
  }
  if (step?.kind === 'end') title = 'That was the last question.'

  let onScreen
  if (screen === 'attendance') onScreen = 'the check-in code'
  else if (screen === 'question' && current) {
    onScreen = `question ${index + 1}${current.status === 'open' ? ', with answers counted but not shown' : current.reveal ? ', with the answer shown' : current.show_results || current.reveal ? ', with the results chart' : ', with the results hidden'}`
  } else onScreen = 'a waiting screen'

  const answered = current ? summary.counts[current.id] || 0 : 0

  return (
    <section className="now-card" aria-label="Now">
      <div className="now-main">
        <div className="now-state">
          <p className="now-kicker">{kicker}</p>
          <p className="now-title">{title}</p>
          {current && (
            <div className="now-meta">
              {current.status === 'open' && current.closes_at != null && (
                <Countdown closesAt={current.closes_at} clock={clock} startedAt={current.opened_at ? Date.parse(current.opened_at) : undefined} size="small" />
              )}
              <span className="progress-count-line">{answeredLine(answered, denominator, denomLabel)}</span>
            </div>
          )}
        </div>
        {step && (
          <div className="now-actions">
            <button className="btn btn-big" onClick={() => (step.kind === 'end' ? onEnd() : onStep(step))}>{step.label}</button>
            {current?.status === 'open' && current.closes_at != null && (
              <button className="btn btn-secondary" onClick={() => onExtend(current.id)}>Add 30 seconds</button>
            )}
          </div>
        )}
      </div>
      <p className="now-projector">
        On the projector: {onScreen}.{' '}
        {run.attendance_open && screen !== 'attendance' && (
          <button type="button" className="link-button" onClick={onShowCode}>Show the check-in code</button>
        )}
      </p>
      {step && step.kind !== 'end' && (
        <p className="now-hint">
          Shortcut: press <kbd className="kbd">Space</kbd> on this page or the projector window to “{step.label.toLowerCase()}”.
        </p>
      )}
    </section>
  )
}
