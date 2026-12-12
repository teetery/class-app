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
  { id: 'bold', name: 'Bright and bold', blurb: 'Big rounded cards, vivid answer colors, lime highlights' },
  { id: 'around', name: 'All around', blurb: 'Clean slides, one-color bars, simple rounded buttons' },
  { id: 'hoot', name: 'Hoot', blurb: 'Game show: purple, big colored answer tiles with shapes' },
  { id: 'trix', name: 'Trix', blurb: 'Survey-tool calm: cobalt and teal, square-cornered, tidy' },
]

export const DEFAULT_PREFS = { accent: 'royal', theme: 'auto', style: 'bold' }

export const isAccent = (v) => ACCENTS.some((a) => a.id === v)
export const isTheme = (v) => THEMES.some((t) => t.id === v)
export const isStyle = (v) => STYLES.some((s) => s.id === v)
