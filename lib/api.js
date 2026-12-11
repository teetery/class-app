// How the browser talks to the server. Every call goes to this app's own
// /api routes on the same address, and the sign-in cookie rides along.

export class ApiError extends Error {
  /**
   * status 0 means the request never got an answer (no connection, or too slow).
   * retryable means "the same request may well work in a moment": no connection, a
   * timeout, or a server hiccup. Anything else is the server saying no, and retrying won't change it.
   */
  constructor(message, status, details, retryable = false) {
    super(message)
    this.status = status
    this.details = details
    this.retryable = retryable
  }
}

export function redirectToLogin() {
  const here = window.location.pathname + window.location.search
  window.location.replace('/login?next=' + encodeURIComponent(here))
}

/**
 * api('/sessions/abc/state')
 * api('/me', { method: 'PATCH', body: { full_name: 'Ada' } })
 * api('/runs/x/answers', { method: 'POST', body, timeoutMs: 12000 })
 *
 * A 401 (not signed in) sends the visitor to the login page, unless the
 * caller passes allow401 to receive null instead.
 */
export async function api(path, { method = 'GET', body, allow401 = false, timeoutMs } = {}) {
  const controller = timeoutMs ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null

  let res
  let data = null
  try {
    res = await fetch('/api' + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller?.signal,
    })
    try {
      data = await res.json()
    } catch {
      /* empty or non-JSON body */
    }
  } catch (e) {
    // fetch itself failed: the phone is offline, the signal dropped, or it took too long
    throw new ApiError(e?.name === 'AbortError' ? 'The connection is too slow.' : 'No connection.', 0, undefined, true)
  } finally {
    if (timer) clearTimeout(timer)
  }

  if (res.status === 401) {
    if (allow401) return null
    redirectToLogin()
    throw new ApiError('Please sign in.', 401)
  }
  if (!res.ok) {
    const retryable = res.status >= 500 || res.status === 429 || res.status === 408
    throw new ApiError(
      data?.error || (retryable ? 'The server is busy.' : 'Something went wrong. Try again.'),
      res.status,
      data?.details,
      retryable
    )
  }
  return data
}
