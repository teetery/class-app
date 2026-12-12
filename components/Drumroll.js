// What the class sees between "time's up" and "here's the answer".
export const DRUMROLL = [
  'Drumroll please…',
  'Checking the ledgers…',
  'Balancing the books…',
  'Moment of truth…',
  'Hold your breath…',
  'Crunching the numbers…',
  'Let’s see how you did…',
  'The suspense is real…',
  'Tallying it all up…',
  'And the answer is…',
]

// The same question always gets the same line (so it doesn't change every time the page refreshes).
export function drumrollFor(id) {
  let h = 0
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return DRUMROLL[h % DRUMROLL.length]
}

export default function Drumroll({ questionId }) {
  return (
    <div className="drumroll" role="status">
      <span className="drumroll-icon" aria-hidden="true">🥁</span>
      <p className="drumroll-text">{drumrollFor(questionId)}</p>
    </div>
  )
}
