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

// The overall look: shape, borders, type, and how the charts are drawn. (Light/dark and the accent color are separate.)
export const STYLES = [
  { id: 'bold', name: 'Bright and bold', blurb: 'Chunky buttons, thick outlines, big type' },
  { id: 'clean', name: 'Clean and clear', blurb: 'Hairlines, soft shadows, lots of air' },
  { id: 'professional', name: 'Professional', blurb: 'Ledger-style: serif headings, square corners' },
  { id: 'friendly', name: 'Soft and friendly', blurb: 'Rounded, pastel, playful bars' },
]

export const DEFAULT_PREFS = { accent: 'royal', theme: 'auto', style: 'bold' }

export const isAccent = (v) => ACCENTS.some((a) => a.id === v)
export const isTheme = (v) => THEMES.some((t) => t.id === v)
export const isStyle = (v) => STYLES.some((s) => s.id === v)
