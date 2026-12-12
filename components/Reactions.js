'use client'

import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { api } from '@/lib/api'

export const REACTION_EMOJI = ['🤯', '🤔', '👍', '🔥', '👏', '😵‍💫'] // mind blown, thinking, thumbs up, fire, clapping, spiral eyes

// Emoji that float up from the bottom of the screen. Call burst(['❤️', ...]) to launch some.
export const ReactionLayer = forwardRef(function ReactionLayer(_props, ref) {
  const [items, setItems] = useState([])
  const counter = useRef(0)
  useImperativeHandle(ref, () => ({
    burst(emojis) {
      const made = (emojis || []).slice(0, 25).map((emoji) => {
        counter.current += 1
        return { id: counter.current, emoji, x: 6 + Math.random() * 88, dx: Math.round((Math.random() - 0.5) * 80), delay: Math.random() * 0.35, size: 1.8 + Math.random() * 1.2 }
      })
      setItems((cur) => [...cur, ...made].slice(-80))
      setTimeout(() => setItems((cur) => cur.filter((i) => !made.includes(i))), 6500)
    },
  }))
  return (
    <div className="reaction-layer" aria-hidden="true">
      {items.map((i) => (
        <span key={i.id} className="reaction" style={{ left: `${i.x}%`, '--dx': `${i.dx}px`, animationDelay: `${i.delay}s`, fontSize: `${i.size}rem` }}>
          <span className="reaction-sway" style={{ animationDelay: `${i.delay}s`, '--sway': `${18 + (i.id % 5) * 7}px`, animationDuration: `${2.6 + (i.id % 4) * 0.4}s` }}>{i.emoji}</span>
        </span>
      ))}
    </div>
  )
})

// The row of reaction buttons on a student's waiting screen.
export function ReactionBar({ runId, send = (emoji) => api(`/runs/${runId}/react`, { method: 'POST', body: { emoji } }) }) {
  return (
    <div className="reaction-bar" role="group" aria-label="Send a reaction">
      {REACTION_EMOJI.map((e) => (
        <button key={e} type="button" className="reaction-btn" aria-label={`React ${e}`} onClick={() => send(e).catch(() => {})}>
          {e}
        </button>
      ))}
    </div>
  )
}
