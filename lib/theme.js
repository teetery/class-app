// Light / dark mode and the accent color. The choice is kept in this browser
// (so the page paints correctly with no flash) and on the server (so it follows
// the person to another device).

import { DEFAULT_PREFS, isAccent, isStyle, isTheme } from '@/lib/prefs'

const KEY = 'pc_prefs'

export function readLocalPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || '{}')
    return {
      theme: isTheme(p.theme) ? p.theme : DEFAULT_PREFS.theme,
      accent: isAccent(p.accent) ? p.accent : DEFAULT_PREFS.accent,
      style: isStyle(p.style) ? p.style : DEFAULT_PREFS.style,
    }
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

export function applyPrefs(prefs) {
  const root = document.documentElement
  const dark =
    prefs.theme === 'dark' ||
    (prefs.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  root.dataset.theme = dark ? 'dark' : 'light'
  root.dataset.accent = isAccent(prefs.accent) ? prefs.accent : DEFAULT_PREFS.accent
  root.dataset.style = isStyle(prefs.style) ? prefs.style : DEFAULT_PREFS.style
  root.style.colorScheme = dark ? 'dark' : 'light'
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ theme: prefs.theme, accent: prefs.accent, style: prefs.style }))
  } catch {
    /* private browsing: still apply for this visit */
  }
  applyPrefs(prefs)
}

// Runs in <head> before the page paints, so there is no flash of the wrong theme.
export const THEME_BOOT_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem('${KEY}')||'{}');var t=p.theme||'auto';var d=t==='dark'||(t==='auto'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.dataset.theme=d?'dark':'light';r.dataset.accent=p.accent||'royal';r.dataset.style=p.style||'bold';r.style.colorScheme=d?'dark':'light'}catch(e){}})()`
