'use client'

import { useEffect } from 'react'
import { applyPrefs, readLocalPrefs } from '@/lib/theme'

// Re-applies the saved look on every page and follows the device's light/dark
// switch live when the person chose "match my device".
export default function ThemeSync() {
  useEffect(() => {
    applyPrefs(readLocalPrefs())
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      const prefs = readLocalPrefs()
      if (prefs.theme === 'auto') applyPrefs(prefs)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return null
}
