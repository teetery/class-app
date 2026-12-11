'use client'

// Shown only when something is wrong with the connection, and always says what it means
// for the student's answers, since that's what they're worried about.
export default function ConnectionBanner({ online, trouble, pending }) {
  if (online && !trouble) return null
  return (
    <div className="conn-banner" role="status" aria-live="polite">
      <strong>{online ? 'Having trouble reaching the server.' : 'You’re offline.'}</strong>{' '}
      {pending > 0
        ? 'Your answer is held on this phone and will be sent as soon as the connection is back. Keep this page open.'
        : online
          ? 'We’ll keep trying. What you see may be out of date.'
          : 'New questions won’t appear until you reconnect.'}
    </div>
  )
}
