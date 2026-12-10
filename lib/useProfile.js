'use client'

import { useCallback, useEffect, useState } from 'react'
import { getMyProfile, redirectToLogin } from '@/lib/auth'

// Loads the signed-in person's profile. Visitors who aren't signed in are sent
// to /login and brought back to the page they asked for afterwards.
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
      setProfile(p)
    } catch (e) {
      console.error(e)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  return { profile, loading, reload }
}
