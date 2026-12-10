'use client'

import { useState } from 'react'
import { api } from '@/lib/api'
import { parseNumeric } from '@/lib/format'

const EMPTY_CHOICES = ['', '', '', '']

export default function AddQuestionForm({ sessionId, onAdded }) {
  const [kind, setKind] = useState('mc')
  const [prompt, setPrompt] = useState('')
  const [choices, setChoices] = useState(EMPTY_CHOICES)
  const [correctIndex, setCorrectIndex] = useState(null)
  const [numValue, setNumValue] = useState('')
  const [numTol, setNumTol] = useState('')
  const [accepted, setAccepted] = useState('')
  const [points, setPoints] = useState('1')
  const [participationOnly, setParticipationOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function reset() {
    setPrompt('')
    setChoices(EMPTY_CHOICES)
    setCorrectIndex(null)
    setNumValue('')
    setNumTol('')
    setAccepted('')
  }

  async function save(openNow) {
    setError('')
    const text = prompt.trim()
    if (!text) return setError('Write the question first.')

    const pts = Number(points)
    if (!Number.isFinite(pts) || pts < 0) return setError('Points must be zero or more.')
    const graded = !participationOnly

    let choicesArr = null
    let key = null

    if (kind === 'mc') {
      const kept = choices.map((c, i) => ({ c: c.trim(), i })).filter((x) => x.c)
      if (kept.length < 2) return setError('Add at least two answer choices.')
      choicesArr = kept.map((x) => x.c)
      if (graded) {
        const idx = kept.findIndex((x) => x.i === correctIndex)
        if (idx < 0) return setError('Mark which choice is correct.')
        key = { index: idx }
      }
    } else if (kind === 'numeric') {
      if (graded) {
        const v = parseNumeric(numValue)
        if (v === null) return setError('Enter the correct number.')
        const tol = numTol.trim() === '' ? 0 : parseNumeric(numTol)
        if (tol === null || tol < 0) return setError('Tolerance must be zero or a positive number.')
        key = { value: v, tolerance: tol }
      }
    } else {
      if (graded) {
        const list = accepted
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
        if (list.length === 0) return setError('Enter at least one accepted answer.')
        key = { accepted: list }
      }
    }

    setBusy(true)
    try {
      await api(`/instructor/sessions/${sessionId}/questions`, {
        method: 'POST',
        body: {
          kind,
          prompt: text,
          choices: choicesArr,
          correct: key,
          points: pts,
          graded,
          open: openNow,
        },
      })
      reset()
      onAdded()
    } catch (err) {
      setError(err.message || 'Could not save the question.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault()
        save(false)
      }}
    >
      <h2 className="card-title">Add a question</h2>

      <div className="field">
        <label htmlFor="kind">Answer type</label>
        <select id="kind" className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="mc">Multiple choice</option>
          <option value="numeric">Number</option>
          <option value="text">Short text</option>
        </select>
      </div>

      <div className="field">
        <label htmlFor="prompt">Question</label>
        <textarea
          id="prompt"
          className="textarea"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </div>

      {kind === 'mc' && (
        <fieldset className="field fieldset">
          <legend>Answer choices{!participationOnly && ' (select the correct one)'}</legend>
          {choices.map((c, i) => (
            <div className="row choice-edit" key={i}>
              {!participationOnly && (
                <input
                  type="radio"
                  name="correct"
                  aria-label={`Choice ${i + 1} is correct`}
                  checked={correctIndex === i}
                  onChange={() => setCorrectIndex(i)}
                />
              )}
              <input
                className="input grow"
                aria-label={`Choice ${i + 1}`}
                value={c}
                onChange={(e) => setChoices((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
              />
            </div>
          ))}
          {choices.length < 8 && (
            <button
              type="button"
              className="btn btn-quiet btn-small"
              onClick={() => setChoices((prev) => [...prev, ''])}
            >
              Add another choice
            </button>
          )}
        </fieldset>
      )}

      {kind === 'numeric' && !participationOnly && (
        <div className="row row-wrap">
          <div className="field grow">
            <label htmlFor="numValue">Correct answer</label>
            <input
              id="numValue"
              className="input"
              inputMode="decimal"
              value={numValue}
              onChange={(e) => setNumValue(e.target.value)}
            />
          </div>
          <div className="field grow">
            <label htmlFor="numTol">Accept within (±)</label>
            <input
              id="numTol"
              className="input"
              inputMode="decimal"
              placeholder="0"
              value={numTol}
              onChange={(e) => setNumTol(e.target.value)}
            />
          </div>
        </div>
      )}

      {kind === 'text' && !participationOnly && (
        <div className="field">
          <label htmlFor="accepted">Accepted answers, one per line</label>
          <textarea
            id="accepted"
            className="textarea"
            rows={3}
            value={accepted}
            onChange={(e) => setAccepted(e.target.value)}
          />
          <p className="hint">Capitalization and extra spaces are ignored.</p>
        </div>
      )}

      <div className="row row-wrap">
        <div className="field">
          <label htmlFor="points">Points</label>
          <input
            id="points"
            className="input input-short"
            inputMode="decimal"
            value={points}
            onChange={(e) => setPoints(e.target.value)}
          />
        </div>
        <label className="check align-end">
          <input
            type="checkbox"
            checked={participationOnly}
            onChange={(e) => setParticipationOnly(e.target.checked)}
          />
          <span>No right answer. Full points for answering.</span>
        </label>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="row row-wrap">
        <button className="btn" disabled={busy}>Add question</button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => save(true)}
        >
          Add and open for answers
        </button>
      </div>
    </form>
  )
}
