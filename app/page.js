'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useProfile } from '@/lib/useProfile'

export default function Home() {
  const router = useRouter()
  const { profile, loading } = useProfile()

  useEffect(() => {
    if (loading) return
    if (!profile) router.replace('/login')
    else if (profile.role === 'instructor') router.replace('/instructor')
    else router.replace('/join')
  }, [loading, profile, router])

  return (
    <main className="wrap">
      <p className="muted">Loading…</p>
    </main>
  )
}
