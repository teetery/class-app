'use client'

import { useCallback, useState } from 'react'
import Link from 'next/link'
import TopBar from '@/components/TopBar'
import SectionPicker from '@/components/SectionPicker'
import { api } from '@/lib/api'
import { useLive } from '@/lib/useLive'
import { useProfile } from '@/lib/useProfile'

export default function ClassHome() {
  const { profile, loading, reload } = useProfile()
  const [classes, setClasses] = useState(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const sectionIds = profile?.section_ids || []
  const isInstructor = profile?.role === 'instructor'
  const needsName = profile && !profile.full_name
  const needsSection = profile && !needsName && !isInstructor && sectionIds.length === 0
  const ready = profile && !needsName && !needsSection

  const load = useCallback(async () => {
    const d = await api('/my/classes')
    setClasses(d.classes)
  }, [])

  // A class starting or ending in one of your sections shows up here by itself.
  useLive(load, {
    channels: sectionIds.map((id) => `section:${id}`),
    enabled: Boolean(ready),
    pollMs: 15000,
  })

  async function saveName(e) {
    e.preventDefault()
    setError('')
    if (name.trim().length < 2) return setError('Enter your name as it appears in Canvas.')
    setBusy(true)
    try {
      await api('/me', { method: 'PATCH', body: { full_name: name } })
      await reload()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  async function saveSections(ids) {
    setError('')
    setBusy(true)
    try {
      await api('/me', { method: 'PATCH', body: { section_ids: ids } })
      await reload()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  if (loading || !profile) {
    return (
      <>
        <TopBar />
        <main className="wrap"><p className="muted">Loading…</p></main>
      </>
    )
  }

  return (
    <>
      <TopBar profile={profile} />
      <main className="wrap wrap-narrow stack-lg">
        {needsName && (
          <form className="card stack" onSubmit={saveName}>
            <div>
              <h1 className="card-title">What’s your name?</h1>
              <p className="muted">Use your name as it appears in Canvas so your grades match the right student.</p>
            </div>
            <div className="field">
              <label htmlFor="name">Full name</label>
              <input id="name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn btn-block" disabled={busy}>Continue</button>
          </form>
        )}

        {needsSection && (
          <section className="card stack">
            <div>
              <h1 className="card-title">Which section are you in?</h1>
              <p className="muted">Pick it once and your class shows up here automatically. No codes to type. You can change this in Settings.</p>
            </div>
            <SectionPicker selected={[]} onSave={saveSections} saveLabel="Save and continue" busy={busy} error={error} />
          </section>
        )}

        {ready && (
          <>
            <div>
              <h1 className="page-title">Your class</h1>
              {isInstructor && <p className="muted">You’re signed in as an instructor. This is the student view.</p>}
            </div>

            {classes === null ? (
              <p className="muted">Loading…</p>
            ) : classes.length === 0 ? (
              <div className="card waiting">
                <p className="waiting-title">No class is running right now</p>
                <p className="muted">When your instructor starts one, it appears here by itself. You don’t need to refresh.</p>
              </div>
            ) : (
              <div className="class-list">
                {classes.map((c) => (
                  <Link key={c.id} href={`/class/${c.id}`} className="class-card">
                    <div className="grow stack" style={{ gap: 6 }}>
                      <span className="row row-wrap" style={{ gap: 8 }}>
                        <span className="chip chip-live">Live</span>
                        {c.mode === 'quiz' && <span className="chip chip-quiz">Quiz</span>}
                        <span className="muted small">{c.section.name}</span>
                      </span>
                      <span className="class-title">{c.title}</span>
                    </div>
                    <span className="class-go">Join</span>
                  </Link>
                ))}
              </div>
            )}

            {!isInstructor && (
              <ul className="help-links">
                <li><Link href="/record">Your attendance and points</Link></li>
                <li><Link href="/settings">Not your section? Change it in Settings</Link></li>
                <li><Link href="/settings">Install this as an app on your phone</Link></li>
              </ul>
            )}
          </>
        )}
      </main>
    </>
  )
}
