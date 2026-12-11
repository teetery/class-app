'use client'

import { useEffect, useState } from 'react'

// "Install on your phone": a one-tap button where the browser supports it (Android,
// desktop Chrome and Edge), and plain steps where it doesn't (iPhone and iPad).
export default function InstallCard() {
  const [prompt, setPrompt] = useState(null)
  const [env, setEnv] = useState({ ready: false, standalone: false, ios: false })

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    setEnv({ ready: true, standalone, ios })

    const onPrompt = (e) => {
      e.preventDefault() // keep it for the button below instead of the browser's own banner
      setPrompt(e)
    }
    const onInstalled = () => {
      setPrompt(null)
      setEnv((x) => ({ ...x, standalone: true }))
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (!env.ready) return null

  if (env.standalone) {
    return (
      <section className="card stack">
        <h2 className="card-title">The app</h2>
        <p className="saved-note" role="status">You’re using the installed app.</p>
      </section>
    )
  }

  return (
    <section className="card stack">
      <div>
        <h2 className="card-title">Install on your phone</h2>
        <p className="muted">Put Pitt Accounting on your home screen so it opens like an app, with no address to type.</p>
      </div>
      {prompt ? (
        <button
          className="btn"
          onClick={async () => {
            prompt.prompt()
            await prompt.userChoice
            setPrompt(null)
          }}
        >
          Install the app
        </button>
      ) : env.ios ? (
        <ol className="install-steps">
          <li>Open this page in <strong>Safari</strong>.</li>
          <li>Tap the <strong>Share</strong> button (the square with an arrow pointing up).</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
        </ol>
      ) : (
        <p>
          Open your browser’s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
        </p>
      )}
    </section>
  )
}
