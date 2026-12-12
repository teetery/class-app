// A short burst of confetti, in CSS only (nothing to download, and it is switched off for anyone who prefers less motion).
// The pieces are laid out the same way every time.
const COLORS = ['#3d5afe', '#8b4dff', '#ff4f8b', '#ffab1a', '#17c999', '#d4ff2a']

export default function Confetti() {
  return (
    <span className="confetti" aria-hidden="true">
      {Array.from({ length: 22 }, (_, i) => (
        <i key={i} style={{ '--x': (i * 37) % 100, '--k': COLORS[i % COLORS.length], '--d': `${(i % 7) * 0.05}s`, '--dx': `${((i * 53) % 90) - 45}px` }} />
      ))}
    </span>
  )
}
