// How the browser talks to the server. Every call goes to this app's own
// /api routes on the same address, and the sign-in cookie rides along.

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

export function redirectToLogin() {
  const here = window.location.pathname + window.location.search
  window.location.replace('/login?next=' + encodeURIComponent(here))
}

/**
 * api('/sessions/abc/state')
 * api('/me', { method: 'PATCH', body: { full_name: 'Ada' } })
 *
 * A 401 (not signed in) sends the visitor to the login page, unless the
 * caller passes allow401 to receive null instead.
 */
export async function api(path, { method = 'GET', body, allow401 = false } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  })

  let data = null
  try {
    data = await res.json()
  } catch {
    /* empty or non-JSON body */
  }

  if (res.status === 401) {
    if (allow401) return null
    redirectToLogin()
    throw new ApiError('Please sign in.', 401)
  }
  if (!res.ok) throw new ApiError(data?.error || 'Something went wrong. Try again.', res.status)
  return data
}
