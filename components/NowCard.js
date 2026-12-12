'use client'

import Countdown from '@/components/Countdown'
import Icon from '@/components/Icon'
import Prompt from '@/components/Prompt'
import ResultsChart from '@/components/ResultsChart'
import SimKey from '@/components/sim/SimKey'
import { focusOf, nextStep, projectorShows } from '@/lib/classFlow'
import { KIND_LABELS, formatKey, isSim, keyIncludes } from '@/lib/format'
import { kindIcon } from '@/lib/kindIcons'

const STEP_ICON = { ask: 'play', close: 'stop', answer: 'circle-check', end: 'xmark' }
const LETTERS = 'ABCDEFGH'

// The solution, for the instructor's eyes: the choices with the right ones picked out, or the answer in words. It's quiet
// until the answer has been shown to students, and then it lights up.
function Solution({ q, focus, shown }) {
  const live = isSim(q) ? focus?.key : q.correct
  if (!live) return null
  return (
    <div className={`solution ${shown ? 'is-shown' : ''}`}>
      <p className="solution-head">
        <Icon name={shown ? 'eye' : 'eye-slash'} />
        {shown ? 'Solution (students can see it)' : 'Solution (students can’t see it yet)'}
      </p>
      {q.kind === 'mc' && Array.isArray(q.choices) ? (
        <ol className="solution-choices">
          {q.choices.map((c, i) => (
            <li key={i} className={keyIncludes(q.correct, i) ? 'is-right' : ''}>
              <span className="solution-letter">{keyIncludes(q.correct, i) ? <Icon name="check" label="Correct" /> : LETTERS[i]}</span>
              <span>{c}</span>
            </li>
          ))}
        </ol>
      ) : isSim(q) ? (
        <SimKey q={{ ...q, sim: focus?.sim }} answerKey={focus.key} />
      ) : (
        <p className="answer-line">
          <Icon name="circle-check" label="Answer" /> <strong>{formatKey(q, q.correct)}</strong>
        </p>
      )}
    </div>
  )
}

// The instructor's action window. On the left two-thirds, the question and its solution (and the explanation); on the right
// third, the responses coming in as bars. One big button does the next step.
export default function NowCard({ run, questions, summary, clock, stage, onStep, onExtend, onAskAgain, onToggleProjector, onShowCode, onEnd, onHideResponse }) {
  const step = nextStep(run, questions)
  const open = questions.filter((q) => q.status === 'open')
  const current = open[open.length - 1] || focusOf(run, questions)
  const index = current ? questions.indexOf(current) : -1
  const focus = stage?.focus && current && stage.focus.id === current.id ? stage.focus : null
  const shown = Boolean(focus?.revealed)
  const screen = projectorShows(run, questions)
  const isOpen = current?.status === 'open'

  let title = current ? current.prompt : questions.length === 0 ? 'No questions in this session yet.' : 'Ready when you are.'
  if (step?.kind === 'end') title = 'That was the last question.'

  return (
    <section className="now-card" aria-label="Now">
      <div className="now-split">
        <div className="now-left">
          <header className="now-head">
            <span className="now-num">
              {current ? `Q${index + 1}` : <Icon name="play" />}
              {current && <small>/{questions.length}</small>}
            </span>
            {current && <Icon name={kindIcon(current)} label={KIND_LABELS[current.kind]} />}
            {current && <span className={`chip chip-${current.status}`}>{isOpen ? 'Open' : 'Closed'}</span>}
            {isOpen && current.closes_at != null && (
              <Countdown key={current.opened_at} closesAt={current.closes_at} clock={clock} startedAt={current.opened_at ? Date.parse(current.opened_at) : undefined} size="small" />
            )}
          </header>

          <Prompt text={title} image={current?.image} className="now-title" />

          {current && <Solution q={current} focus={focus} shown={shown} />}
          {focus?.explanation && (
            <p className="review-explain">
              <Icon name="lightbulb" label="Why" /> {focus.explanation}
            </p>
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
        </div>

        <aside className="now-right" aria-label="Responses">
          {focus ? (
            <ResultsChart q={current} results={focus.results} keyData={shown ? focus.key : null} onHide={onHideResponse} columns />
          ) : (
            <p className="muted now-empty">Responses will appear here.</p>
          )}
        </aside>
      </div>
    </section>
  )
}
