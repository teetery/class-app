'use client'

import Link from 'next/link'
import { signOut } from '@/lib/auth'

export default function TopBar({ profile, children }) {
  async function handleSignOut() {
    await signOut()
    window.location.assign('/login')
  }

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">
          Pitt Accounting
        </Link>
        <div className="topbar-right">
          {children}
          {profile && <span className="who">{profile.full_name || profile.email}</span>}
          {profile && (
            <button type="button" className="btn btn-quiet btn-small" onClick={handleSignOut}>
              Sign out
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
