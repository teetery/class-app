'use client'

import { useCallback, useEffect, useState } from 'react'
import { getMyProfile, redirectToLogin } from '@/lib/auth'
import { savePrefs } from '@/lib/theme'

// Loads the signed-in person. Visitors who aren't signed in are sent to /login
// and brought back to the page they asked for afterwards. Their saved theme and
// accent color are applied, so they follow the person from device to device.
export function useProfile() {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    try {
      const p = await getMyProfile()
      if (!p) {
        redirectToLogin()
        return
      }
      savePrefs({ theme: p.theme, accent: p.accent, style: p.style })
      setProfile(p)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  return { profile, loading, reload, setProfile }
}
