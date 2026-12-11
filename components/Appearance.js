'use client'

import { useState } from 'react'
import { api } from '@/lib/api'
import { ACCENTS, THEMES } from '@/lib/prefs'
import { savePrefs } from '@/lib/theme'

// Light / dark and the accent color. Changes apply immediately and are saved.
export default function Appearance({ profile, onChange }) {
  const [error, setError] = useState('')

  async function choose(patch) {
    setError('')
    const next = { theme: profile.theme, accent: profile.accent, ...patch }
    savePrefs(next)
    onChange({ ...profile, ...next })
    try {
      await api('/me', { method: 'PATCH', body: patch })
    } catch (e) {
      setError('Saved on this device, but not to your account: ' + e.message)
    }
  }

  return (
    <div className="stack">
      <fieldset className="fieldset">
        <legend>Light or dark</legend>
        <div className="option-row">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={profile.theme === t.id}
              className={`option ${profile.theme === t.id ? 'option-selected' : ''}`}
              onClick={() => choose({ theme: t.id })}
            >
              {t.name}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Accent color</legend>
        <div className="swatches">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={profile.accent === a.id}
              className={`swatch ${profile.accent === a.id ? 'swatch-selected' : ''}`}
              onClick={() => choose({ accent: a.id })}
            >
              <span className="swatch-dot" data-accent={a.id} style={{ background: `var(--sw-${a.id})` }} />
              {a.name}
            </button>
          ))}
        </div>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
