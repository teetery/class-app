'use client'

import Icon from '@/components/Icon'

// "Got it!" or "I'm lost": how sure a student is of the answer they just gave. Tap the same one again to take it back.
export default function Confidence({ value, onPick, disabled = false }) {
  return (
    <div className="confidence" role="group" aria-label="How sure are you?">
      <button type="button" className={`btn btn-secondary confidence-got ${value === 'got' ? 'is-picked' : ''}`} aria-pressed={value === 'got'} disabled={disabled} onClick={() => onPick(value === 'got' ? null : 'got')}>
        <Icon name="thumbs-up" />
        Got it!
      </button>
      <button type="button" className={`btn btn-secondary confidence-lost ${value === 'lost' ? 'is-picked' : ''}`} aria-pressed={value === 'lost'} disabled={disabled} onClick={() => onPick(value === 'lost' ? null : 'lost')}>
        <Icon name="circle-question" />
        I’m lost
      </button>
    </div>
  )
}
