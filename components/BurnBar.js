// Where I am compared with the class, as a picture and nothing else: a bar from "just getting going" to "on fire", a
// faint dot for each classmate, and my own bright dot. There are no numbers and no names; the dots are anonymous.
// keep the dots inside the bar, even for the very first and very last place
const inside = (x) => 3 + Math.min(1, Math.max(0, x)) * 94

export default function BurnBar({ rank }) {
  if (!rank || !Array.isArray(rank.spread) || typeof rank.me !== 'number') return null
  return (
    <div className="burn" role="img" aria-label="Where you are compared with the rest of the class. Only you can see this.">
      <span className="burn-end" aria-hidden="true">🌱</span>
      <div className="burn-track">
        {rank.spread.map((x, i) => (
          <span key={i} className="burn-dot" style={{ left: `${inside(x)}%` }} />
        ))}
        <span className="burn-me" style={{ left: `${inside(rank.me)}%` }}>
          <span className="burn-you">You</span>
        </span>
      </div>
      <span className="burn-end" aria-hidden="true">🔥</span>
    </div>
  )
}
