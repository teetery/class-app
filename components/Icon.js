// A Font Awesome icon (see lib/icons.js). Decorative unless it's given a label.
import { ICONS } from '@/lib/icons'

export default function Icon({ name, label, className = '' }) {
  const icon = ICONS[name]
  if (!icon) return null
  const [w, h, d] = icon
  return (
    <svg
      className={`icon ${className}`.trim()}
      viewBox={`0 0 ${w} ${h}`}
      fill="currentColor"
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <path d={d} />
    </svg>
  )
}
