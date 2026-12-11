// One icon per kind of question, so lists can say "what sort of question" without words.
export function kindIcon(q) {
  if (!q) return 'circle-question'
  switch (q.kind) {
    case 'mc':
      return q.multi ? 'square-check' : 'circle-dot'
    case 'numeric':
      return 'hashtag'
    case 'text':
      return q.has_key || q.correct ? 'font' : 'comment-dots'
    case 'journal':
    case 'taccount':
    case 'statement':
      return 'calculator'
    case 'match':
      return 'link'
    case 'sort':
      return 'arrows-up-down'
    default:
      return 'circle-question'
  }
}
