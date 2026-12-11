'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useProfile } from '@/lib/useProfile'

export default function Home() {
  const router = useRouter()
  const { profile, loading } = useProfile()

  useEffect(() => {
    if (loading || !profile) return
    router.replace(profile.role === 'instructor' ? '/instructor' : '/class')
  }, [loading, profile, router])

  return (
    <main className="wrap">
      <p className="muted">Loading…</p>
    </main>
  )
}
