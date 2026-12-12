'use client'

import Confetti from '@/components/Confetti'
import Prompt from '@/components/Prompt'
import { promptBlocks } from '@/lib/promptBlocks'
import SimKey from '@/components/sim/SimKey'
import SimReview from '@/components/sim/SimReview'
import { formatAnswer, formatKey, formatNumber, isSim } from '@/lib/format'

// One question as a student reviews it afterwards: their answer, the right answer once it has been
// shown, and their points. Used in class (earlier questions) and on the "My record" page.
export default function ReviewItem({ q, response, correct, review, explanation, fresh = false, latest = false }) {
  const revealed = correct !== undefined && correct !== null
  const graded = q.points_correct > 0
  // Showing a score before the answer is revealed would give the answer away.
  const showScore = response && (revealed || !graded)
  const credit = response?.credit
  // a table in the question needs the whole width, with the answers underneath it (not squeezed into columns beside it)
  const hasTable = promptBlocks(q.prompt).some((b) => b.type === 'table')

  let verdict = null
  if (!response) verdict = { text: 'No answer', tone: 'none' }
  else if (revealed && graded) {
    if (response.is_correct) verdict = { text: 'Correct', tone: 'good' }
    // some of it was right (parts of an accounting problem, some of the ticked boxes, some of the matches): say so
    else if (typeof credit === 'number' && credit > 0 && credit < 1 - 1e-9) verdict = { text: `Partial credit (${Math.round(credit * 100)}%)`, tone: 'partial' }
    else verdict = { text: 'Not correct', tone: 'bad' }
  } else if (!graded) verdict = { text: 'Participation', tone: 'neutral' }

  return (
    <li className={`review-item ${hasTable ? 'has-table' : ''} ${fresh ? 'is-fresh' : ''} ${latest ? 'is-latest' : ''}`}>
      {latest && <span className="chip chip-new">Just shown</span>}
      <Prompt text={q.prompt} image={q.image} className="review-prompt" />
      {isSim(q) ? (
        <div style={{ gridColumn: '1 / -1' }}>
          {revealed && response ? (
            <SimReview q={q} answer={response.answer} answerKey={correct} review={review} />
          ) : revealed ? (
            <div className="stack">
              <p className="muted">You didn’t answer this one. The correct answer:</p>
              <SimKey q={q} answerKey={correct} />
            </div>
          ) : null}
        </div>
      ) : (
        <dl className="review-facts">
          <div>
            <dt>Your answer</dt>
            <dd>{response ? formatAnswer(q, response.answer) : 'None'}</dd>
          </div>
          {revealed && (
            <div>
              <dt>Correct answer</dt>
              <dd>{formatKey(q, correct)}</dd>
            </div>
          )}
        </dl>
      )}
      {showScore && (
        <p className="review-points"><span className="muted">Points</span> <strong>{formatNumber(response.score)} of {formatNumber(q.points)}</strong></p>
      )}
      {fresh && verdict?.tone === 'good' && <Confetti />}
      {verdict && <span className={`verdict verdict-${verdict.tone}`}>{verdict.text}</span>}
      {revealed && explanation && (
        <p className="review-explain">
          <strong>Why: </strong>
          {explanation}
        </p>
      )}
      {response && !showScore && <p className="muted small" style={{ gridColumn: '1 / -1' }}>Answer saved. Your score appears when your instructor shows the answer.</p>}
    </li>
  )
}
