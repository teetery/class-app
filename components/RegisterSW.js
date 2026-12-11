'use client'

import { useEffect } from 'react'

// Registers the (do-nothing) service worker that makes the site installable as an app.
export default function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      /* installing as an app is a convenience; the site works without it */
    })
  }, [])
  return null
}
