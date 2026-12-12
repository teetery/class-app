'use client'

import Icon from '@/components/Icon'
import StemTools from '@/components/StemTools'
import { TABLE_SKELETON } from '@/lib/promptBlocks'
import { useState } from 'react'
import { parseNumeric } from '@/lib/format'

const num = (n) => String(Number(n))

// One form for adding a question and for editing one.
export default function QuestionForm({ settings, initial, onSubmit, onCancel, submitLabel = 'Add question' }) {
  const editing = Boolean(initial)
  const key = initial?.correct

  const [kind, setKind] = useState(initial?.kind ?? 'mc')
  const [prompt, setPrompt] = useState(initial?.prompt ?? '')
  const [imageId, setImageId] = useState(initial?.image ?? null)
  const [choices, setChoices] = useState(initial?.choices ? [...initial.choices] : ['', '', '', ''])
  const [correctIndex, setCorrectIndex] = useState(initial?.kind === 'mc' && key ? key.index : null)
  const [numValue, setNumValue] = useState(initial?.kind === 'numeric' && key ? num(key.value) : '')
  const [numTol, setNumTol] = useState(initial?.kind === 'numeric' && key && key.tolerance ? num(key.tolerance) : '')
  const [accepted, setAccepted] = useState(initial?.kind === 'text' && key ? key.accepted.join('\n') : '')
  const [noAnswer, setNoAnswer] = useState(editing ? !key : false)
  const [pp, setPp] = useState(num(initial?.points_participation ?? settings.default_points_participation))
  const [pc, setPc] = useState(num(initial?.points_correct ?? settings.default_points_correct))
  const [timerMode, setTimerMode] = useState(
    initial?.timer_seconds == null ? 'default' : initial.timer_seconds === 0 ? 'none' : 'custom'
  )
  const [timerSecs, setTimerSecs] = useState(initial?.timer_seconds ? String(initial.timer_seconds) : '')
  const [explanation, setExplanation] = useState(initial?.explanation ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const defaultTimerLabel = settings.default_timer_seconds ? `${settings.default_timer_seconds} seconds` : 'no timer'

  function reset() {
    setPrompt('')
    setChoices(['', '', '', ''])
    setCorrectIndex(null)
    setNumValue('')
    setNumTol('')
    setAccepted('')
    setNoAnswer(false)
    setTimerMode('default')
    setTimerSecs('')
    setExplanation('')
    setPp(num(settings.default_points_participation))
    setPc(num(settings.default_points_correct))
  }

  async function submit(e) {
    e.preventDefault()
    setError('')
    const text = prompt.trim()
    if (!text) return setError('Write the question first.')

    const pointsP = parseNumeric(pp)
    const pointsC = noAnswer ? 0 : parseNumeric(pc)
    if (pointsP === null || pointsP < 0 || pointsC === null || pointsC < 0) return setError('Points must be zero or more.')

    let sendChoices
    let correct = null
    if (kind === 'mc') {
      const kept = choices.map((c, i) => ({ c: c.trim(), i })).filter((x) => x.c)
      if (kept.length < 2) return setError('Add at least two answer choices.')
      sendChoices = kept.map((x) => x.c)
      if (!noAnswer) {
        const idx = kept.findIndex((x) => x.i === correctIndex)
        if (idx < 0) return setError('Mark which choice is correct, or tick “No right answer”.')
        correct = { index: idx }
      }
    } else if (kind === 'numeric' && !noAnswer) {
      const v = parseNumeric(numValue)
      if (v === null) return setError('Enter the correct number, or tick “No right answer”.')
      const tol = numTol.trim() === '' ? 0 : parseNumeric(numTol)
      if (tol === null || tol < 0) return setError('The tolerance must be zero or a positive number.')
      correct = { value: v, tolerance: tol }
    } else if (kind === 'text' && !noAnswer) {
      const list = accepted.split('\n').map((s) => s.trim()).filter(Boolean)
      if (list.length === 0) return setError('Enter at least one accepted answer, or tick “No right answer”.')
      correct = { accepted: list }
    }

    let timer = null
    if (timerMode === 'none') timer = 0
    else if (timerMode === 'custom') {
      timer = Number(timerSecs)
      if (!Number.isInteger(timer) || timer < 5 || timer > 3600) return setError('The time limit must be between 5 and 3600 seconds.')
    }

    setBusy(true)
    try {
      await onSubmit({
        kind,
        prompt: text,
        choices: sendChoices,
        correct,
        points_participation: pointsP,
        points_correct: pointsC,
        timer_seconds: timer,
        explanation: explanation.trim(),
        image_id: imageId,
      })
      if (!editing) reset()
    } catch (err) {
      setError(err.message || 'Could not save the question.')
    }
    setBusy(false)
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <h2 className="card-title">{editing ? 'Edit question' : 'Add a question'}</h2>

      {editing && initial.answer_count > 0 && (
        <p className="warning">
          {initial.answer_count} {initial.answer_count === 1 ? 'student has' : 'students have'} answered this. Changing the answer or points
          re-scores them. You can reword choices, but not add or remove them.
        </p>
      )}

      <div className="field">
        <label htmlFor="kind">Answer type</label>
        <select id="kind" className="select" value={kind} disabled={editing && initial.answer_count > 0} onChange={(e) => setKind(e.target.value)}>
          <option value="mc">Multiple choice</option>
          <option value="numeric">Number</option>
          <option value="text">Short text</option>
        </select>
      </div>

      <div className="field">
        <label htmlFor="prompt">Question</label>
        <textarea id="prompt" className="textarea" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <div className="stem-bar">
          <StemTools
            hasImage={Boolean(imageId)}
            onTable={() => setPrompt((p) => (p.trim() ? p.replace(/\s+$/, '') + '\n' : '') + TABLE_SKELETON.join('\n'))}
            onImage={setImageId}
          />
        </div>
        {imageId && (
          <figure className="q-figure q-figure-edit">
            <img src={`/api/images/${imageId}`} alt="The picture shown with this question" />
            <button type="button" className="btn btn-quiet btn-small btn-danger-text" onClick={() => setImageId(null)}>
              <Icon name="trash" /> Remove picture
            </button>
          </figure>
        )}
      </div>

      {kind === 'mc' && (
        <fieldset className="fieldset">
          <legend>Answer choices{!noAnswer && ' (select the correct one)'}</legend>
          {choices.map((c, i) => (
            <div className="row choice-edit" key={i}>
              {!noAnswer && (
                <input type="radio" name="correct" aria-label={`Choice ${i + 1} is correct`} checked={correctIndex === i} onChange={() => setCorrectIndex(i)} />
              )}
              <input
                className="input grow"
                aria-label={`Choice ${i + 1}`}
                value={c}
                onChange={(e) => setChoices((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
              />
            </div>
          ))}
          {choices.length < 8 && !(editing && initial.answer_count > 0) && (
            <div>
              <button type="button" className="btn btn-quiet btn-small" onClick={() => setChoices((p) => [...p, ''])}>
                Add another choice
              </button>
            </div>
          )}
        </fieldset>
      )}

      {kind === 'numeric' && !noAnswer && (
        <div className="row row-wrap">
          <div className="field grow">
            <label htmlFor="numValue">Correct answer</label>
            <input id="numValue" className="input" inputMode="decimal" value={numValue} onChange={(e) => setNumValue(e.target.value)} />
          </div>
          <div className="field grow">
            <label htmlFor="numTol">Accept within (±)</label>
            <input id="numTol" className="input" inputMode="decimal" placeholder="0" value={numTol} onChange={(e) => setNumTol(e.target.value)} />
          </div>
        </div>
      )}

      {kind === 'text' && !noAnswer && (
        <div className="field">
          <label htmlFor="accepted">Accepted answers, one per line</label>
          <textarea id="accepted" className="textarea" rows={3} value={accepted} onChange={(e) => setAccepted(e.target.value)} />
          <p className="hint">Capitalization and extra spaces are ignored.</p>
        </div>
      )}

      <label className="check">
        <input type="checkbox" checked={noAnswer} onChange={(e) => setNoAnswer(e.target.checked)} />
        <span>No right answer (a poll or open response)</span>
      </label>

      <div className="row row-wrap">
        <div className="field">
          <label htmlFor="pp">Points for answering</label>
          <input id="pp" className="input input-short" inputMode="decimal" value={pp} onChange={(e) => setPp(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pc">Points for a correct answer</label>
          <input id="pc" className="input input-short" inputMode="decimal" disabled={noAnswer} value={noAnswer ? '0' : pc} onChange={(e) => setPc(e.target.value)} />
        </div>
      </div>
      <p className="hint">
        Any answer earns the first number. Only a correct answer also earns the second. A question worth 1 + 1 gives an incorrect student 1 of 2.
      </p>

      <div className="field">
        <label htmlFor="explanation">Explanation (optional)</label>
        <textarea id="explanation" className="textarea" rows={2} maxLength={1000} placeholder="Why is that the answer? Students see this after you show the answer." value={explanation} onChange={(e) => setExplanation(e.target.value)} />
      </div>

      <div className="field">
        <label htmlFor="timer">Time limit</label>
        <div className="row row-wrap">
          <select id="timer" className="select grow" value={timerMode} onChange={(e) => setTimerMode(e.target.value)}>
            <option value="default">Default ({defaultTimerLabel})</option>
            <option value="custom">Set seconds…</option>
            <option value="none">No timer</option>
          </select>
          {timerMode === 'custom' && (
            <input className="input input-short" inputMode="numeric" aria-label="Seconds" placeholder="seconds" value={timerSecs} onChange={(e) => setTimerSecs(e.target.value)} />
          )}
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="row row-wrap">
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
        {onCancel && (
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        )}
      </div>
    </form>
  )
}

