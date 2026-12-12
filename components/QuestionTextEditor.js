'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '@/lib/api'
import SimPreview from '@/components/SimPreview'
import { parseQuestionText } from '@/lib/questionText'
import CopyButton from '@/components/CopyButton'
import StemTools from '@/components/StemTools'
import { TABLE_SKELETON, insertIntoQuestion } from '@/lib/promptBlocks'
import { QUESTION_TEMPLATE } from '@/lib/courseText'
import { TEMPLATES } from '@/lib/simTemplates'

const EXAMPLE = `1. Which account is debited when wages are accrued?
A. Cash
B. Wages Expense *
C. Wages Payable
points: 1 + 2
time: 90

2. How much wage expense should be accrued?
answer: 12,500 ± 1

3. Name the account for amounts customers owe us.
answer: Accounts Receivable | A/R

4. How confident are you?
A. Very
B. Not yet`

function Preview({ result, empty }) {
  if (result.errors.length) {
    return (
      <div className="problems" role="alert">
        <strong>{result.errors.length === 1 ? '1 problem' : `${result.errors.length} problems`} to fix:</strong>
        {result.errors.slice(0, 8).map((e, i) => (
          <span key={i}>Line {e.line}: {e.message}</span>
        ))}
        {result.errors.length > 8 && <span>…and {result.errors.length - 8} more.</span>}
      </div>
    )
  }
  if (result.questions.length === 0) return <p className="muted">{empty}</p>
  const n = result.questions.length
  const polls = result.questions.filter((q) => !q.correct).length
  return (
    <p className="preview-ok" role="status">
      {n} {n === 1 ? 'question' : 'questions'} found{polls ? `, ${polls} with no right answer` : ''}.
    </p>
  )
}

// Every question in the session as one block of text you can edit, plus a box
// to paste a new list and have the questions created for you.
export default function QuestionTextEditor({ sessionId, settings, onChanged, focusId }) {
  const editorRef = useRef(null)
  const pasteRef = useRef(null)
  const [stemTip, setStemTip] = useState('')
  const [saved, setSaved] = useState(null)
  const [text, setText] = useState('')
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [serverError, setServerError] = useState(null)

  const defaults = useMemo(
    () => ({ participation: settings.default_points_participation, correct: settings.default_points_correct }),
    [settings]
  )

  const reload = useCallback(async () => {
    const d = await api(`/instructor/sessions/${sessionId}/questions-text`)
    setSaved(d.text)
    setText(d.text)
  }, [sessionId])

  useEffect(() => {
    reload().catch((e) => setServerError({ message: e.message }))
  }, [reload])

  // "Edit" on a question jumps straight to its block of text.
  useEffect(() => {
    if (!focusId || saved === null || !editorRef.current) return
    const lines = saved.split('\n')
    const at = lines.findIndex((l) => l.trim() === `id: ${focusId}`)
    if (at < 0) return
    let first = at
    while (first > 0 && lines[first - 1].trim() !== '') first--
    let last = at
    while (last < lines.length - 1 && lines[last + 1].trim() !== '') last++
    const start = lines.slice(0, first).join('\n').length + (first > 0 ? 1 : 0)
    const end = lines.slice(0, last + 1).join('\n').length
    const ta = editorRef.current
    ta.focus()
    ta.setSelectionRange(start, end)
    ta.scrollTop = Math.max(0, (first - 2) * 24)
  }, [focusId, saved])

  const editParsed = useMemo(() => parseQuestionText(text, defaults), [text, defaults])
  const pasteParsed = useMemo(() => parseQuestionText(paste, defaults), [paste, defaults])
  const dirty = saved !== null && text !== saved
  // a brand-new session has nothing to edit yet: it opens on the box for writing or pasting questions
  const hasQuestions = (saved ?? "").trim() !== ""

  async function save() {
    setServerError(null)
    setMessage('')
    setBusy('save')
    try {
      const r = await api(`/instructor/sessions/${sessionId}/questions-text`, { method: 'PUT', body: { text } })
      await reload()
      setMessage(`Saved. ${r.created} added, ${r.updated} updated, ${r.deleted} removed.`)
      onChanged()
    } catch (e) {
      setServerError(e)
    }
    setBusy('')
  }

  async function importPasted() {
    setServerError(null)
    setMessage('')
    setBusy('import')
    try {
      const r = await api(`/instructor/sessions/${sessionId}/import`, { method: 'POST', body: { text: paste } })
      setPaste('')
      await reload()
      setMessage(`Added ${r.created} ${r.created === 1 ? 'question' : 'questions'} to the end of the session.`)
      onChanged()
    } catch (e) {
      setServerError(e)
    }
    setBusy('')
  }

  if (saved === null && !serverError) return <p className="muted">Loading…</p>

  return (
    <div className="stack-lg">
      {hasQuestions && (
      <section className="stack">
        <div>
          <h2 className="section-title">All questions, as text</h2>
          <p className="muted">
            Edit anything here, then save. Lines like <span className="mono">id: k7f3m2qa</span> keep each block attached to its question, so
            you can reorder, reword, or delete blocks. Leave the id out to add a new question.
          </p>
        </div>
        <div className="template-chips">
          <CopyButton text={QUESTION_TEMPLATE} label="Copy the template (every question type)" />
          <span className="muted small">Insert an accounting problem:</span>
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              className="btn btn-secondary btn-small"
              title={t.blurb}
              onClick={() => {
                setText((cur) => (cur.trim() ? cur.replace(/\s+$/, '') + '\n\n' : '') + t.text)
                setTimeout(() => {
                  const ta = editorRef.current
                  if (ta) ta.scrollTop = ta.scrollHeight
                }, 0)
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
        <StemBar boxRef={editorRef} value={text} setValue={setText} tip={stemTip} setTip={setStemTip} />
        <textarea
          ref={editorRef}
          className="textarea editor"
          aria-label="All questions as text"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Preview result={editParsed} empty="No questions yet. Paste some below, or type them here." />
        {editParsed.errors.length === 0 && <SimPreview parsed={editParsed} settings={settings} />}
        <div className="row row-wrap">
          <button className="btn" disabled={!dirty || editParsed.errors.length > 0 || busy === 'save'} onClick={save}>
            {busy === 'save' ? 'Saving…' : 'Save changes'}
          </button>
          <button className="btn btn-secondary" disabled={!dirty || busy === 'save'} onClick={() => setText(saved)}>
            Undo edits
          </button>
          {dirty && <span className="muted">Unsaved changes</span>}
        </div>
      </section>
      )}

      <section className="stack">
        <div>
          <h2 className="section-title">{hasQuestions ? 'Paste a list of questions' : 'Write or paste your questions'}</h2>
          <p className="muted">
            {hasQuestions
              ? 'Copy questions from a document and paste them here. They’re added to the end of this session.'
              : 'Type them, or copy them from a document. Start each one with a number and mark the right choice with *. The grey example shows the format.'}
          </p>
        </div>
        {!hasQuestions && (
          <div className="template-chips">
            <CopyButton text={QUESTION_TEMPLATE} label="Copy the template (every question type)" />
          <span className="muted small">Insert an accounting problem:</span>
            {TEMPLATES.map((t) => (
              <button key={t.id} type="button" className="btn btn-secondary btn-small" title={t.blurb} onClick={() => setPaste((cur) => (cur.trim() ? cur.replace(/\s+$/, '') + '\n\n' : '') + t.text)}>
                {t.name}
              </button>
            ))}
          </div>
        )}
        <StemBar boxRef={pasteRef} value={paste} setValue={setPaste} tip={stemTip} setTip={setStemTip} />
        <textarea
          ref={pasteRef}
          className="textarea editor"
          style={{ minHeight: hasQuestions ? 180 : 280 }}
          aria-label="Questions to import"
          spellCheck={false}
          placeholder={EXAMPLE}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
        />
        {paste.trim() && <Preview result={pasteParsed} empty="" />}
        {paste.trim() && pasteParsed.errors.length === 0 && <SimPreview parsed={pasteParsed} settings={settings} />}
        <div>
          <button className="btn" disabled={!paste.trim() || pasteParsed.errors.length > 0 || pasteParsed.questions.length === 0 || busy === 'import'} onClick={importPasted}>
            {busy === 'import'
              ? 'Adding…'
              : pasteParsed.questions.length > 0
                ? `Add ${pasteParsed.questions.length} ${pasteParsed.questions.length === 1 ? 'question' : 'questions'}`
                : 'Add questions'}
          </button>
        </div>
      </section>

      {message && <p className="saved-note" role="status">{message}</p>}
      {serverError && (
        <div className="problems" role="alert">
          <strong>{serverError.message}</strong>
          {Array.isArray(serverError.details) && serverError.details.slice(0, 8).map((d, i) => <span key={i}>Line {d.line}: {d.message}</span>)}
        </div>
      )}

      <details className="help">
        <summary>How to write questions</summary>
        <div className="stack" style={{ marginTop: 12 }}>
          <p>
            Start each question with a number. Mark the correct choice with <strong>*</strong>. For a number or short-text answer, add an{' '}
            <span className="mono">answer:</span> line. A question with no marked choice and no answer line has no right answer, so it earns only
            participation points.
          </p>
          <pre>{EXAMPLE}</pre>
          <ul className="stack" style={{ gap: 6 }}>
            <li><span className="mono">answer: 12,500 ± 1</span>: a number, with how far off still counts as correct (the tolerance is optional)</li>
            <li><span className="mono">answer: Accounts Receivable | A/R</span>: short text; separate accepted answers with |</li>
            <li><span className="mono">points: 1 + 2</span>: 1 for answering, 2 more for a correct answer. A single number is the points for a correct answer</li>
            <li><span className="mono">explain: The wages are owed but unpaid, so it is a liability.</span>: a note students see after you show the answer</li>
            <li><span className="mono">time: 90</span>: seconds (also 1:30 or 2m). <span className="mono">time: none</span> for no limit</li>
            <li><span className="mono">type: text</span>: force a short-text answer when the answer looks like a number, such as a year</li>
          </ul>
          <h3 className="sim-subhead">Accounting problems and random numbers</h3>
          <ul className="stack" style={{ gap: 6 }}>
            <li><span className="mono">let rate = random 150..250 step 10</span>: every student gets their own value, the same one every time. Also <span className="mono">pick 3, 4, 5</span> or a formula such as <span className="mono">let pay = rate * days</span></li>
            <li>Use <span className="mono">{'{rate}'}</span> in the question text to show the number, and <span className="mono">answer: rate * days</span> (a formula) to grade a number question</li>
            <li><span className="mono">type: journal</span>, then <span className="mono">entry: Dec 31</span> and lines like <span className="mono">Dr Wages Expense | rate * days</span> and <span className="mono">Cr Wages Payable | rate * days</span>. Several <span className="mono">entry:</span> blocks make a set of adjusting entries. Alternative accounts: <span className="mono">Wages Payable / Salaries Payable</span></li>
            <li><span className="mono">type: taccount</span>, then <span className="mono">account: Cash | begin Dr cash</span> for each T-account and the entries to post. <span className="mono">ask: balance</span> shows the postings and asks only for ending balances</li>
            <li><span className="mono">type: statement</span>, then <span className="mono">row: &gt; Service revenue | rev</span> (a given amount) or <span className="mono">row: Net income | ? rev - wages | double</span> (a blank for students to fill in). <span className="mono">?~</span> accepts either sign. <span className="mono">columns: Debit, Credit</span> for two columns. <span className="mono">&gt;</span> indents, and <span className="mono">single</span>/<span className="mono">double</span> draw the total rules</li>
            <li><span className="mono">Scenario: Hartwell Consulting</span> starts a story with its own <span className="mono">let</span> lines that the questions below it share, so a multi-step problem stays consistent. End it with <span className="mono">Scenario: none</span></li>
            <li><span className="mono">tolerance: 1</span> accepts amounts within a dollar. Without it, amounts must match to the cent</li>
          </ul>
          <p className="muted small">
            Partial credit: each line of an entry, each posting and balance in a T-account, and each blank cell is worth the same. A wrong line that replaces a missing one costs
            nothing extra, but adding lines the answer doesn’t need does.
          </p>
          <p className="muted small">
            Points and time are optional; without them a question uses your defaults ({settings.default_points_participation} + {settings.default_points_correct}{' '}
            points, {settings.default_timer_seconds ? `${settings.default_timer_seconds} seconds` : 'no timer'}).
          </p>
        </div>
      </details>
    </div>
  )
}

// "Add table" and "Add image" for whichever text box this sits above: they go into the question the cursor is in.
function StemBar({ boxRef, value, setValue, tip, setTip }) {
  const put = (lines) => {
    const ta = boxRef.current
    const r = insertIntoQuestion(value, ta ? ta.selectionStart : value.length, lines)
    if (!r) return setTip('Click inside a question first (anywhere in it), then add the table or picture.')
    setTip('')
    setValue(r.text)
    setTimeout(() => {
      ta?.focus()
      ta?.setSelectionRange(r.cursor, r.cursor)
    }, 0)
  }
  return (
    <div className="stem-bar">
      <StemTools onTable={() => put(TABLE_SKELETON)} onImage={(id) => put([`image: ${id}`])} />
      {tip && <span className="muted small" role="status">{tip}</span>}
    </div>
  )
}
