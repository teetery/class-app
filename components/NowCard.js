'use client'

import Countdown from '@/components/Countdown'
import Icon from '@/components/Icon'
import ResultsChart from '@/components/ResultsChart'
import SimKey from '@/components/sim/SimKey'
import { focusOf, nextStep, projectorShows } from '@/lib/classFlow'
import { KIND_LABELS, formatKey, isSim } from '@/lib/format'
import { kindIcon } from '@/lib/kindIcons'

const STEP_ICON = { ask: 'play', close: 'stop', answer: 'circle-check', end: 'xmark' }

// The instructor's action window: the question now in play, the results coming in live, the highlighted answer once
// it has been shown, and one big button for the next step. The list of every question is below it for jumping around.
export default function NowCard({ run, questions, summary, clock, stage, onStep, onExtend, onAskAgain, onToggleProjector, onShowCode, onEnd, onHideResponse }) {
  const step = nextStep(run, questions)
  const open = questions.filter((q) => q.status === 'open')
  const current = open[open.length - 1] || focusOf(run, questions)
  const index = current ? questions.indexOf(current) : -1
  const denominator = summary.attendance > 0 ? summary.attendance : summary.enrolled
  const answered = current ? summary.counts[current.id] || 0 : 0
  const focus = stage?.focus && current && stage.focus.id === current.id ? stage.focus : null
  const screen = projectorShows(run, questions)
  const isOpen = current?.status === 'open'

  let title = current ? current.prompt : questions.length === 0 ? 'No questions in this session yet.' : 'Ready when you are.'
  if (step?.kind === 'end') title = 'That was the last question.'

  return (
    <section className="now-card" aria-label="Now">
      <header className="now-head">
        <span className="now-num">
          {current ? `Q${index + 1}` : <Icon name="play" />}
          {current && <small>/{questions.length}</small>}
        </span>
        {current && <Icon name={kindIcon(current)} label={KIND_LABELS[current.kind]} />}
        {current && <span className={`chip chip-${current.status}`}>{isOpen ? 'Open' : 'Closed'}</span>}
        {isOpen && current.closes_at != null && (
          <Countdown closesAt={current.closes_at} clock={clock} startedAt={current.opened_at ? Date.parse(current.opened_at) : undefined} size="small" />
        )}
        {current && (
          <span className="now-count" title={denominator ? `${answered} answered of ${denominator}` : `${answered} answered`}>
            <Icon name="users" /> {denominator >= answered && denominator > 0 ? `${answered}/${denominator}` : answered}
          </span>
        )}
      </header>

      <p className="now-title">{title}</p>

      {focus && (
        <div className="now-body">
          <ResultsChart q={current} results={focus.results} keyData={focus.key} onHide={onHideResponse} />
          {focus.key && isSim(current) && <SimKey q={{ ...current, sim: focus.sim }} answerKey={focus.key} />}
          {focus.key && !isSim(current) && (
            <p className="answer-line">
              <Icon name="circle-check" label="Answer" /> <strong>{formatKey(current, focus.key)}</strong>
            </p>
          )}
          {focus.explanation && (
            <p className="review-explain">
              <Icon name="lightbulb" label="Why" /> {focus.explanation}
            </p>
          )}
        </div>
      )}

      <div className="now-actions">
        {step && (
          <button className={`btn btn-big ${step.kind === 'end' ? 'btn-danger' : ''}`} onClick={() => (step.kind === 'end' ? onEnd() : onStep(step))}>
            <Icon name={STEP_ICON[step.kind]} />
            {step.label}
          </button>
        )}
        {isOpen && current.closes_at != null && (
          <button className="btn btn-secondary" title="Add 30 seconds" aria-label="Add 30 seconds" onClick={() => onExtend(current.id)}>
            <Icon name="clock" />+30
          </button>
        )}
        {current && current.status === 'closed' && (
          <button className="btn btn-secondary btn-icon" title="Ask again" aria-label="Ask again" onClick={() => onAskAgain(current.id)}>
            <Icon name="arrow-rotate-left" />
          </button>
        )}
        {current && current.status !== 'pending' && (
          <button className="btn btn-secondary btn-icon" aria-pressed={Boolean(current.show_results)} title="Show this chart on the projector" aria-label="Show this chart on the projector" onClick={() => onToggleProjector(current)}>
            <Icon name="chart-column" />
          </button>
        )}
        {run.attendance_open && screen !== 'attendance' && (
          <button className="btn btn-secondary btn-icon" title="Show the check-in code" aria-label="Show the check-in code" onClick={onShowCode}>
            <Icon name="qrcode" />
          </button>
        )}
        {step && step.kind !== 'end' && (
          <span className="now-hint" title="Press Space to do this">
            <kbd className="kbd">Space</kbd>
          </span>
        )}
      </div>
    </section>
  )
}
