// Display preferences. Shared by the browser and the server.

export const ACCENTS = [
  { id: 'royal', name: 'Royal blue' },
  { id: 'violet', name: 'Violet' },
  { id: 'teal', name: 'Teal' },
  { id: 'green', name: 'Green' },
  { id: 'orange', name: 'Orange' },
  { id: 'red', name: 'Red' },
  { id: 'pink', name: 'Pink' },
  { id: 'amber', name: 'Amber' },
]

export const THEMES = [
  { id: 'auto', name: 'Match my device' },
  { id: 'light', name: 'Light' },
  { id: 'dark', name: 'Dark' },
]

export const DEFAULT_PREFS = { accent: 'royal', theme: 'auto' }

export const isAccent = (v) => ACCENTS.some((a) => a.id === v)
export const isTheme = (v) => THEMES.some((t) => t.id === v)
