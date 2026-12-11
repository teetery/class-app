'use client'

import { useState } from 'react'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import Appearance from '@/components/Appearance'
import InstallCard from '@/components/InstallCard'
import SectionPicker from '@/components/SectionPicker'
import { api } from '@/lib/api'
import { signOut } from '@/lib/auth'
import { useProfile } from '@/lib/useProfile'

export default function SettingsPage() {
  const { profile, loading, reload, setProfile } = useProfile()
  const [name, setName] = useState(null)
  const [msg, setMsg] = useState({ name: '', sections: '' })
  const [err, setErr] = useState({ name: '', sections: '' })
  const [busy, setBusy] = useState('')

  if (loading || !profile) {
    return (
      <>
        <TopBar />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }
  const isInstructor = profile.role === 'instructor'
  const nameValue = name ?? profile.full_name ?? ''

  async function saveName(e) {
    e.preventDefault()
    setErr((x) => ({ ...x, name: '' }))
    setMsg((x) => ({ ...x, name: '' }))
    setBusy('name')
    try {
      await api('/me', { method: 'PATCH', body: { full_name: nameValue } })
      await reload()
      setMsg((x) => ({ ...x, name: 'Saved.' }))
    } catch (e2) {
      setErr((x) => ({ ...x, name: e2.message }))
    }
    setBusy('')
  }

  async function saveSections(ids) {
    setErr((x) => ({ ...x, sections: '' }))
    setMsg((x) => ({ ...x, sections: '' }))
    setBusy('sections')
    try {
      await api('/me', { method: 'PATCH', body: { section_ids: ids } })
      await reload()
      setMsg((x) => ({ ...x, sections: 'Saved. Your class will show up on the Class page.' }))
    } catch (e2) {
      setErr((x) => ({ ...x, sections: e2.message }))
    }
    setBusy('')
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap wrap-narrow stack-lg">
        <h1 className="page-title">Settings</h1>

        <section className="card stack">
          <h2 className="card-title">Appearance</h2>
          <Appearance profile={profile} onChange={setProfile} />
        </section>

        <InstallCard />

        <form className="card stack" onSubmit={saveName}>
          <h2 className="card-title">Your name</h2>
          <p className="muted small">Use your name as it appears in Canvas.</p>
          <div className="row row-wrap">
            <input className="input grow" aria-label="Full name" value={nameValue} onChange={(e) => setName(e.target.value)} />
            <button className="btn" disabled={busy === 'name'}>Save</button>
          </div>
          {err.name && <p className="error" role="alert">{err.name}</p>}
          {msg.name && <p className="saved-note" role="status">{msg.name}</p>}
        </form>

        {!isInstructor && (
          <section className="card stack">
            <h2 className="card-title">Your section</h2>
            <p className="muted small">Tick every section you attend. Your instructor’s class appears automatically when it starts.</p>
            <SectionPicker
              key={profile.section_ids.join(',')}
              selected={profile.section_ids}
              onSave={saveSections}
              busy={busy === 'sections'}
              error={err.sections}
            />
            {msg.sections && <p className="saved-note" role="status">{msg.sections}</p>}
          </section>
        )}

        {isInstructor && (
          <section className="card stack">
            <h2 className="card-title">Instructor defaults</h2>
            <p className="muted small">Default timer, default points, and the list of sections students choose from.</p>
            <Link className="btn btn-secondary" href="/instructor/settings">Open instructor settings</Link>
          </section>
        )}
        <section className="card stack">
          <h2 className="card-title">Sign out</h2>
          <p className="muted">Signed in as {profile.email}.</p>
          <div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={async () => {
                await signOut()
                window.location.assign('/login')
              }}
            >
              Sign out
            </button>
          </div>
        </section>
      </main>
    </>
  )
}
