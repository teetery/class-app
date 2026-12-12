'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import Icon from '@/components/Icon'
import { api } from '@/lib/api'
import { signOut } from '@/lib/auth'

// For a student: the classes running for them right now. Checked on a gentle timer and whenever the app comes back to the front.
function useLiveClasses(enabled) {
  const [live, setLive] = useState([])
  useEffect(() => {
    if (!enabled) return undefined
    let stopped = false
    const load = async () => {
      try {
        const d = await api('/my/classes')
        if (!stopped) setLive((d.classes || []).filter((c) => c.status === 'live'))
      } catch {
        /* offline or signed out: no pill */
      }
    }
    load()
    const timer = setInterval(load, 15000)
    const visible = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', visible)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled])
  return live
}

export default function TopBar({ profile, children }) {
  async function handleSignOut() {
    await signOut()
    window.location.assign('/login')
  }
  const instructor = profile?.role === 'instructor'
  const pathname = usePathname() || ''
  const live = useLiveClasses(Boolean(profile) && !instructor)
  // one class running: straight to it. Several: the list. Nothing if they're already in it.
  const target = live.length === 1 ? `/class/${live[0].id}` : live.length > 1 ? '/class' : null
  const showJoin = target && !pathname.startsWith(target)

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">
          Pitt<span className="brand-long"> Accounting</span>
        </Link>
        <nav className="topbar-right" aria-label="Main">
          {children}
          {showJoin && (
            <Link className="join-pill" href={target}>
              <span className="live-dot" aria-hidden="true" />
              Join
              <Icon name="angle-right" />
            </Link>
          )}
          {profile && (
            <>
              <Link className="btn btn-quiet btn-small" href={instructor ? '/instructor' : '/class'}>
                {instructor ? 'Sessions' : 'Class'}
              </Link>
              {instructor && (
                <Link className="btn btn-quiet btn-small" href="/instructor/course">
                  Gradebook
                </Link>
              )}
              {!instructor && (
                <Link className="btn btn-quiet btn-small" href="/record">
                  My record
                </Link>
              )}
              <Link className="btn btn-quiet btn-small" href="/settings">
                Settings
              </Link>
              <span className="who">{profile.full_name || profile.email}</span>
              <button type="button" className="btn btn-secondary btn-small topbar-signout" onClick={handleSignOut}>
                Sign out
              </button>
            </>
          )}
        </nav>
      </div>
    </header>
  )
}
