// How a student's identity and grades are stored: sealed (encrypted) in one column per record, with only
// harmless bookkeeping (ids, timestamps, a revision number) left readable so the database can still be
// searched and joined. Every read of a user or a response goes through here.

import { KeyError, cipher, responseAad, userAad } from './cipher.js'

/** What is stored in users.email and login_codes.email: a fingerprint, never the address itself. */
export const emailKey = (email) => cipher().blindIndex(email)

/** Columns for a new user row. */
export function sealUser(id, { email, full_name = null }) {
  return { email: emailKey(email), sealed: cipher().seal({ email, full_name }, userAad(id)) }
}

/** A users row with the real email and name filled back in. */
export function openUser(row) {
  if (!row) return row
  if (!row.sealed) throw new KeyError(`User ${row.id} is not encrypted. Restart the app so its database can be upgraded.`)
  const { email, full_name } = cipher().unseal(row.sealed, userAad(row.id))
  const { sealed, ...rest } = row
  return { ...rest, email, full_name }
}

/** The sealed text for a response: the answer (as the JSON string it always was) and how it was marked. */
export function sealResponse(runId, questionId, studentId, { answer, is_correct, credit, score, confidence, locked }) {
  return cipher().seal({ answer, is_correct: is_correct ?? null, credit: credit ?? null, score: score ?? 0, confidence: confidence ?? null, locked: Boolean(locked) }, responseAad(runId, questionId, studentId))
}

/** A responses row with its answer and marks filled back in (same shape the rest of the app always saw). */
export function openResponse(row) {
  if (!row) return row
  if (!row.sealed) throw new KeyError(`A saved answer is not encrypted. Restart the app so its database can be upgraded.`)
  const data = cipher().unseal(row.sealed, responseAad(row.run_id, row.question_id, row.student_id))
  const { sealed, ...rest } = row
  return { ...rest, answer: data.answer, is_correct: data.is_correct, credit: data.credit, score: data.score, confidence: data.confidence ?? null, locked: Boolean(data.locked) }
}
