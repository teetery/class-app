'use client'

import { useState } from 'react'
import { api } from '@/lib/api'
import { ACCENTS, STYLES, THEMES } from '@/lib/prefs'
import { savePrefs } from '@/lib/theme'

// Light / dark and the accent color. Changes apply immediately and are saved.
export default function Appearance({ profile, onChange }) {
  const [error, setError] = useState('')

  async function choose(patch) {
    setError('')
    const next = { theme: profile.theme, accent: profile.accent, style: profile.style, ...patch }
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
        <legend>Style</legend>
        <div className="style-grid">
          {STYLES.map((st) => (
            <button
              key={st.id}
              type="button"
              data-preview={st.id}
              aria-pressed={(profile.style || 'bold') === st.id}
              className="style-option"
              onClick={() => choose({ style: st.id })}
            >
              <span className="style-sample" aria-hidden="true">
                <span className="sample-card">
                  <span className="sample-title">Question 3</span>
                  <span className="sample-bars">
                    {[84, 52, 22].map((w) => (
                      <span key={w} className="tally-bar"><span className="tally-fill" style={{ width: `${w}%` }} /></span>
                    ))}
                  </span>
                  <span className="btn btn-small">Submit</span>
                </span>
              </span>
              <strong>{st.name}</strong>
              <small>{st.blurb}</small>
            </button>
          ))}
        </div>
      </fieldset>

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

      <fieldset className="fieldset" disabled={(profile.style || 'bold') !== 'bold'}>
        <legend>Accent color</legend>
        {(profile.style || 'bold') !== 'bold' && <p className="hint">This style brings its own colors. Accent colors are for Bright and bold.</p>}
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
