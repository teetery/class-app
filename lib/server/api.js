// The whole HTTP API in one place. Next.js hands every /api/* request to
// handle(); keeping the router in plain code (standard Request and Response)
// means it can be tested without starting a web server.
//
// Every route declares who may call it:
//   'none'        anyone
//   'user'        anyone signed in
//   'instructor'  signed in and listed in INSTRUCTOR_EMAILS

import { HttpError } from './errors.js'
import { get } from './db.js'
import { subscribe } from './events.js'
import {
  clearedCookie,
  destroySession,
  readCookie,
  requestLoginCode,
  sessionCookie,
  updateName,
  userFromToken,
  verifyLoginCode,
} from './auth.js'
import * as svc from './service.js'

const routes = []

function route(method, pattern, auth, handler) {
  const keys = []
  const source = pattern.replace(/:([a-zA-Z]+)/g, (_, k) => {
    keys.push(k)
    return '([^/]+)'
  })
  routes.push({ method, re: new RegExp(`^${source}$`), keys, auth, handler })
}

// ---------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------

function json(data, status = 200, headers = new Headers()) {
  headers.set('Content-Type', 'application/json; charset=utf-8')
  headers.set('Cache-Control', 'no-store')
  return new Response(JSON.stringify(data), { status, headers })
}

// Behind Cloudflare Tunnel the real visitor address is in CF-Connecting-IP.
function clientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown'
  )
}

// Browsers attach Origin to cross-site POSTs. Refuse any that isn't us.
function checkOrigin(request) {
  const origin = request.headers.get('origin')
  if (origin) {
    const expected = process.env.APP_ORIGIN
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host')
    let ok
    if (expected) ok = origin === expected
    else {
      try {
        ok = new URL(origin).host === host
      } catch {
        ok = false
      }
    }
    if (!ok) throw new HttpError(403, 'Request blocked.')
    return
  }
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'Request blocked.')
}

async function readJson(request) {
  const text = await request.text()
  if (text.length > 50_000) throw new HttpError(413, 'That request is too large.')
  if (!text) return {}
  try {
    const body = JSON.parse(text)
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {
    /* fall through */
  }
  throw new HttpError(400, 'That request was not understood.')
}

export async function handle(request, segments) {
  const headers = new Headers()
  try {
    const path = '/' + (segments || []).map(decodeURIComponent).join('/')
    const method = request.method === 'HEAD' ? 'GET' : request.method

    let matched = null
    let allowedElsewhere = false
    for (const r of routes) {
      const m = r.re.exec(path)
      if (!m) continue
      if (r.method !== method) {
        allowedElsewhere = true
        continue
      }
      matched = { r, params: Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]])) }
      break
    }
    if (!matched) {
      return json({ error: allowedElsewhere ? 'Method not allowed.' : 'Not found.' }, allowedElsewhere ? 405 : 404)
    }

    if (method !== 'GET') checkOrigin(request)

    const token = readCookie(request)
    const user = userFromToken(token)
    const { r, params } = matched
    if (r.auth !== 'none' && !user) throw new HttpError(401, 'Please sign in.')
    if (r.auth === 'instructor' && user.role !== 'instructor') throw new HttpError(403, 'Instructors only.')

    let body
    const ctx = {
      request,
      params,
      user,
      token,
      ip: clientIp(request),
      query: new URL(request.url).searchParams,
      body: async () => (body ??= await readJson(request)),
      setCookie: (value) => headers.append('Set-Cookie', value),
    }

    const result = await r.handler(ctx)
    if (result instanceof Response) return result
    return json(result ?? { ok: true }, 200, headers)
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status, headers)
    console.error(err)
    return json({ error: 'Something went wrong on the server. Try again.' }, 500, headers)
  }
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

route('GET', '/health', 'none', () => {
  get('SELECT 1 AS ok')
  return { ok: true }
})

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

route('POST', '/auth/request', 'none', async (ctx) => {
  const { email } = await ctx.body()
  await requestLoginCode(email, ctx.ip)
  return { ok: true }
})

route('POST', '/auth/verify', 'none', async (ctx) => {
  const { email, code } = await ctx.body()
  const { token, user } = verifyLoginCode(email, code, ctx.ip)
  ctx.setCookie(sessionCookie(token))
  return { ok: true, user }
})

route('POST', '/auth/logout', 'none', (ctx) => {
  destroySession(ctx.token)
  ctx.setCookie(clearedCookie())
  return { ok: true }
})

route('GET', '/me', 'user', (ctx) => ({ user: ctx.user }))

route('PATCH', '/me', 'user', async (ctx) => {
  const { full_name } = await ctx.body()
  return { user: updateName(ctx.user.id, full_name) }
})

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

route('GET', '/sessions/by-code/:code', 'user', (ctx) => ({ session: svc.sessionByCode(ctx.params.code) }))

route('GET', '/sessions/:id/state', 'user', (ctx) => svc.studentState(ctx.user, ctx.params.id))

route('POST', '/sessions/:id/checkin', 'user', async (ctx) => {
  const { code } = await ctx.body()
  return { checkedInAt: svc.checkIn(ctx.user, ctx.params.id, code) }
})

route('POST', '/questions/:id/respond', 'user', async (ctx) => {
  const { answer } = await ctx.body()
  return { response: svc.submitResponse(ctx.user, ctx.params.id, answer) }
})

// ---------------------------------------------------------------------------
// Live updates (Server-Sent Events)
// ---------------------------------------------------------------------------

route('GET', '/events', 'user', (ctx) => {
  const sessionId = ctx.query.get('session') || ''
  if (!sessionId) throw new HttpError(400, 'Missing session.')
  const enc = new TextEncoder()
  let cleanup = () => {}

  const stream = new ReadableStream({
    start(controller) {
      let done = false
      let heartbeat = null
      let unsubscribe = () => {}

      cleanup = () => {
        if (done) return
        done = true
        clearInterval(heartbeat)
        unsubscribe()
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
      const send = (text) => {
        if (done) return
        try {
          controller.enqueue(enc.encode(text))
        } catch {
          cleanup()
        }
      }

      unsubscribe = subscribe(sessionId, ctx.user.role === 'instructor', (kind) =>
        send(`event: ${kind}\ndata: {}\n\n`)
      )
      // A comment line every 20s keeps proxies (Cloudflare closes idle streams at ~100s) from hanging up.
      heartbeat = setInterval(() => send(': keep-alive\n\n'), 20_000)
      heartbeat.unref?.()
      ctx.request.signal?.addEventListener('abort', cleanup)

      // "hello" is sent on every (re)connection so the page can catch up on anything it missed.
      send('retry: 3000\n\nevent: hello\ndata: {}\n\n')
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  })
})

// ---------------------------------------------------------------------------
// Instructors
// ---------------------------------------------------------------------------

route('GET', '/instructor/sessions', 'instructor', () => ({ sessions: svc.listSessions() }))

route('POST', '/instructor/sessions', 'instructor', async (ctx) => {
  const { title } = await ctx.body()
  return { session: svc.createSession(ctx.user, title) }
})

route('GET', '/instructor/sessions/:id', 'instructor', (ctx) => svc.controlState(ctx.params.id))

route('PATCH', '/instructor/sessions/:id', 'instructor', async (ctx) => {
  const body = await ctx.body()
  svc.updateSession(ctx.params.id, {
    attendance_open: typeof body.attendance_open === 'boolean' ? body.attendance_open : undefined,
    status: body.status === 'ended' ? 'ended' : undefined,
  })
  return { ok: true }
})

route('POST', '/instructor/sessions/:id/questions', 'instructor', async (ctx) => ({
  question: svc.createQuestion(ctx.params.id, await ctx.body()),
}))

route('POST', '/instructor/sessions/:id/attendance-code', 'instructor', (ctx) => ({
  code: svc.rotateAttendanceCode(ctx.params.id),
}))

route('GET', '/instructor/sessions/:id/present', 'instructor', (ctx) => svc.presenterState(ctx.params.id))

route('GET', '/instructor/sessions/:id/grades', 'instructor', (ctx) => svc.gradesData(ctx.params.id))

route('PATCH', '/instructor/questions/:id', 'instructor', async (ctx) => {
  const body = await ctx.body()
  if ('status' in body) svc.setQuestionStatus(ctx.params.id, body.status)
  if ('reveal' in body) svc.setReveal(ctx.params.id, body.reveal === true)
  return { ok: true }
})

route('DELETE', '/instructor/questions/:id', 'instructor', (ctx) => {
  svc.deleteQuestion(ctx.params.id)
  return { ok: true }
})
