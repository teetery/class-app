// The vibe check students answer right after they check in: "How are things going so far?"
// Five moods, best to worst. score is for averaging (5 = amazing, 1 = bad).
export const MOODS = [
  { id: 'amazing', emoji: '😀', label: 'Amazing', score: 5 },
  { id: 'good', emoji: '🙂', label: 'Good', score: 4 },
  { id: 'ok', emoji: '😐', label: 'Ok', score: 3 },
  { id: 'not_great', emoji: '🙁', label: 'Not great', score: 2 },
  { id: 'bad', emoji: '😞', label: 'Bad', score: 1 },
]

export const isMood = (id) => MOODS.some((m) => m.id === id)
export const moodOf = (id) => MOODS.find((m) => m.id === id) || null
export const VIBE_NOTE_MAX = 500
