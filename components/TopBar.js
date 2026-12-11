'use client'

import Link from 'next/link'
import { signOut } from '@/lib/auth'

export default function TopBar({ profile, children }) {
  async function handleSignOut() {
    await signOut()
    window.location.assign('/login')
  }
  const instructor = profile?.role === 'instructor'

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">
          Pitt<span className="brand-long"> Accounting</span>
        </Link>
        <nav className="topbar-right" aria-label="Main">
          {children}
          {profile && (
            <>
              <Link className="btn btn-quiet btn-small" href={instructor ? '/instructor' : '/class'}>
                {instructor ? 'Sessions' : 'Class'}
              </Link>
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
