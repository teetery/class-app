// The whole HTTP API in one place. Next.js hands every /api/* request to
// handle(); keeping the router in plain code (standard Request and Response)
// means it can be tested without starting a web server.
//
// Every route declares who may call it:
//   'none'        anyone
//   'user'        anyone signed in
//   'instructor'  signed in and listed in INSTRUCTOR_EMAILS

import { HttpError } from './errors.js'
import * as canvasApi from './canvas.js'
import { sendTestEmail } from './mail.js'
import { hit } from './ratelimit.js'
import { get } from './db.js'
import { CHANNEL_PATTERN, subscribe } from './events.js'
import {
  activateWithCode,
  activationStatus,
  clearedCookie,
  destroySession,
  endActivation,
  makeRescueCode,
  readCookie,
  requestLoginCode,
  sessionCookie,
  startActivation,
  toUser,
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
    if (err instanceof HttpError) {
      return json({ error: err.message, ...(err.details ? { details: err.details } : {}) }, err.status, headers)
    }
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
// Sign-in and the signed-in person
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

route('POST', '/auth/activate', 'none', async (ctx) => {
  const { email, code } = await ctx.body()
  const { token, user } = activateWithCode(email, code, ctx.ip)
  ctx.setCookie(sessionCookie(token))
  return { ok: true, user }
})

// The instructor's single class code for day one.
route('GET', '/instructor/activation', 'instructor', () => activationStatus())
route('POST', '/instructor/activation', 'instructor', async (ctx) => startActivation((await ctx.body()).hours))
route('DELETE', '/instructor/activation', 'instructor', () => endActivation())

// A group's sessions and questions as one block of text, and the same block read back in (with a preview first).
// Pictures for questions: the instructor uploads the file itself (not JSON), and any signed-in person can view one.
route('POST', '/instructor/images', 'instructor', async (ctx) => {
  const declared = Number(ctx.request.headers.get('content-length') || 0)
  if (declared > 2_500_000) throw new HttpError(413, 'That picture is too large (2 MB at most).')
  return svc.saveImage(new Uint8Array(await ctx.request.arrayBuffer()))
})
route('GET', '/images/:id', 'user', (ctx) => {
  const { mime, bytes } = svc.getImage(ctx.params.id)
  return new Response(bytes, {
    headers: {
      'Content-Type': mime,
      'Cache-Control': 'private, max-age=31536000, immutable', // a picture never changes under its id
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  })
})

route('GET', '/instructor/groups/:id/text', 'instructor', (ctx) => ({ text: svc.courseTextForGroup(ctx.params.id) }))
route('POST', '/instructor/course-text/:action', 'instructor', async (ctx) => {
  const b = await ctx.body()
  if (ctx.params.action !== 'preview' && ctx.params.action !== 'apply') throw new HttpError(404, 'Not found.')
  return svc.importCourseText(ctx.user, b.text, { groupId: b.group_id || null, removeMissing: b.remove_missing === true, dryRun: ctx.params.action === 'preview' })
})

route('GET', '/instructor/groups', 'instructor', () => ({ groups: svc.listGroups() }))
route('POST', '/instructor/groups', 'instructor', async (ctx) => ({ group: svc.createGroup(await ctx.body()) }))
route('PATCH', '/instructor/groups/:id', 'instructor', async (ctx) => ({ group: svc.updateGroup(ctx.params.id, await ctx.body()) }))
route('DELETE', '/instructor/groups/:id', 'instructor', (ctx) => {
  svc.deleteGroup(ctx.params.id)
  return { ok: true }
})

// The gradebook for the whole course, a student's vibe history, and a one-time sign-in code for a locked-out student.
route('GET', '/instructor/course', 'instructor', (ctx) => svc.courseGradebook(ctx.query.get('section') || null))
route('GET', '/instructor/students/:id/vibes', 'instructor', (ctx) => ({ vibes: svc.studentVibes(ctx.params.id) }))
route('POST', '/instructor/students/:id/rescue-code', 'instructor', (ctx) => makeRescueCode(ctx.params.id))

route('POST', '/auth/logout', 'none', (ctx) => {
  destroySession(ctx.token)
  ctx.setCookie(clearedCookie())
  return { ok: true }
})

const me = (user) => ({ ...user, section_ids: svc.userSectionIds(user.id) })

route('GET', '/me', 'user', (ctx) => ({ user: me(ctx.user) }))

// Name, display preferences, and sections can each be changed on their own.
route('PATCH', '/me', 'user', async (ctx) => {
  const body = await ctx.body()
  if (body.full_name !== undefined) updateName(ctx.user.id, body.full_name)
  if (body.accent !== undefined || body.theme !== undefined || body.style !== undefined) {
    svc.updatePrefs(ctx.user.id, { accent: body.accent, theme: body.theme, style: body.style })
  }
  if (body.section_ids !== undefined) svc.setUserSections(ctx.user, body.section_ids)
  const row = get('SELECT * FROM users WHERE id = ?', ctx.user.id)
  return { user: me(toUser(row)) }
})

route('GET', '/sections', 'user', () => ({ sections: svc.listSections() }))

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

route('POST', '/runs/:id/react', 'user', async (ctx) => svc.react(ctx.user, ctx.params.id, (await ctx.body()).emoji))

route('POST', '/runs/:id/vibe', 'user', async (ctx) => {
  const b = await ctx.body()
  return svc.submitVibe(ctx.user, ctx.params.id, b.mood, b.note)
})

// ---- Canvas LMS: pairing a section with a Canvas section, bringing the roster over, and sending scores ----
const canvasLimit = (ctx) => {
  if (!hit(`canvas:${ctx.user.id}`, 40, 60_000)) throw new HttpError(429, 'Slow down a moment, then try again.')
}
route('GET', '/instructor/canvas', 'instructor', async () => ({ connection: await svc.canvasConnection(), sections: svc.canvasSections() }))
route('GET', '/instructor/canvas/courses', 'instructor', async (ctx) => (canvasLimit(ctx), { courses: await canvasApi.listCourses() }))
route('GET', '/instructor/canvas/courses/:id/sections', 'instructor', async (ctx) => (canvasLimit(ctx), { sections: await canvasApi.listSections(ctx.params.id) }))
route('GET', '/instructor/canvas/courses/:id/assignments', 'instructor', async (ctx) => (canvasLimit(ctx), { assignments: await canvasApi.listAssignments(ctx.params.id) }))
route('PUT', '/instructor/sections/:id/canvas', 'instructor', async (ctx) => (canvasLimit(ctx), { canvas: await svc.pairWithCanvas(ctx.params.id, await ctx.body()) }))
route('PATCH', '/instructor/sections/:id/canvas', 'instructor', async (ctx) => ({ canvas: svc.updateCanvasSettings(ctx.params.id, await ctx.body()) }))
route('DELETE', '/instructor/sections/:id/canvas', 'instructor', (ctx) => ({ canvas: svc.unpairFromCanvas(ctx.params.id) }))
route('POST', '/instructor/sections/:id/canvas/roster', 'instructor', async (ctx) => (canvasLimit(ctx), svc.importCanvasRoster(ctx.params.id, { dryRun: (await ctx.body()).dry_run === true })))
route('POST', '/instructor/sections/:id/canvas/sync', 'instructor', async (ctx) => (canvasLimit(ctx), svc.syncCanvas(ctx.params.id, { dryRun: (await ctx.body()).dry_run === true, trigger: 'manual' })))
route('GET', '/instructor/sections/:id/students', 'instructor', (ctx) => ({ students: svc.listSectionStudents(ctx.params.id) }))
route('POST', '/instructor/sections/:id/students', 'instructor', async (ctx) => ({ student: svc.addSectionStudent(ctx.params.id, await ctx.body()) }))
route('DELETE', '/instructor/sections/:id/students/:userId', 'instructor', (ctx) => {
  svc.removeSectionStudent(ctx.params.id, ctx.params.userId)
  return { ok: true }
})

// Lets the instructor see how fast sign-in email really is: a test message to their own address, with how long our side took.
route('POST', '/instructor/test-email', 'instructor', async (ctx) => {
  if (!hit(`test-email:${ctx.user.id}`, 5, 60_000)) throw new HttpError(429, 'Wait a moment before sending another test.')
  try {
    return await sendTestEmail(ctx.user.email)
  } catch (err) {
    throw new HttpError(502, `The mail service would not take it: ${err.message}`)
  }
})

// The anonymous question wall
route('POST', '/runs/:id/wall', 'user', async (ctx) => svc.wallPost(ctx.user, ctx.params.id, (await ctx.body()).text))
route('POST', '/runs/:id/wall/:pid/vote', 'user', (ctx) => svc.wallVote(ctx.user, ctx.params.id, ctx.params.pid))
route('DELETE', '/runs/:id/wall/:pid', 'user', (ctx) => {
  svc.wallWithdraw(ctx.user, ctx.params.id, ctx.params.pid)
  return { ok: true }
})
route('PATCH', '/instructor/runs/:id/wall/:pid', 'instructor', async (ctx) => {
  const b = await ctx.body()
  svc.wallModerate(ctx.params.id, ctx.params.pid, { hidden: b.hidden, answered: b.answered, pinned: b.pinned })
  return { ok: true }
})
route('PATCH', '/instructor/runs/:id/responses/:rid', 'instructor', async (ctx) => {
  svc.setResponseHidden(ctx.params.id, ctx.params.rid, Boolean((await ctx.body()).hidden))
  return { ok: true }
})

route('GET', '/my/classes', 'user', (ctx) => ({ classes: svc.myClasses(ctx.user) }))

// A student's own attendance and scores across the semester.
route('GET', '/my/history', 'user', (ctx) => svc.studentHistory(ctx.user))
route('GET', '/my/history/:sid', 'user', (ctx) => svc.studentHistoryDetail(ctx.user, ctx.params.sid))

route('GET', '/runs/:id/state', 'user', (ctx) => svc.studentState(ctx.user, ctx.params.id))

route('POST', '/runs/:id/checkin', 'user', async (ctx) => {
  const { code } = await ctx.body()
  return { checkedInAt: svc.checkIn(ctx.user, ctx.params.id, code) }
})

route('POST', '/runs/:id/answers', 'user', async (ctx) => {
  const { answers, revs, confidences, locks } = await ctx.body()
  const obj = (x) => (x && typeof x === 'object' ? x : {})
  return svc.submitAnswers(ctx.user, ctx.params.id, answers, obj(revs), obj(confidences), obj(locks))
})

// ---------------------------------------------------------------------------
// Live updates (Server-Sent Events)
// ---------------------------------------------------------------------------

route('GET', '/events', 'user', (ctx) => {
  const channels = [...new Set(ctx.query.getAll('ch'))]
  if (channels.length === 0 || channels.length > 20 || channels.some((c) => !CHANNEL_PATTERN.test(c))) {
    throw new HttpError(400, 'Bad channel list.')
  }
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

      unsubscribe = subscribe(channels, ctx.user.role === 'instructor', (kind, data) =>
        send(`event: ${kind}\ndata: ${data ?? '{}'}\n\n`)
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
// Instructors: settings and sections
// ---------------------------------------------------------------------------

route('GET', '/instructor/settings', 'instructor', () => ({
  settings: svc.getSettings(),
  sections: svc.listSections({ includeArchived: true }),
}))

route('PUT', '/instructor/settings', 'instructor', async (ctx) => ({
  settings: svc.saveSettings(await ctx.body()),
}))

route('POST', '/instructor/sections', 'instructor', async (ctx) => {
  const { name } = await ctx.body()
  return { section: svc.createSection(name) }
})

route('PATCH', '/instructor/sections/:id', 'instructor', async (ctx) => ({
  section: svc.updateSection(ctx.params.id, await ctx.body()),
}))

// ---------------------------------------------------------------------------
// Instructors: sessions and their questions
// ---------------------------------------------------------------------------

route('GET', '/instructor/sessions', 'instructor', () => ({ sessions: svc.listSessions() }))

route('POST', '/instructor/sessions', 'instructor', async (ctx) => ({
  session: svc.createSession(ctx.user, await ctx.body()),
}))

route('GET', '/instructor/sessions/:id', 'instructor', (ctx) => svc.sessionEditorState(ctx.params.id))

route('PATCH', '/instructor/sessions/:id', 'instructor', async (ctx) => {
  const b = await ctx.body()
  if (b.title !== undefined) svc.renameSession(ctx.params.id, b.title)
  if (b.group_id !== undefined) svc.moveSession(ctx.params.id, b.group_id)
  return { ok: true }
})

route('DELETE', '/instructor/sessions/:id', 'instructor', (ctx) => {
  svc.deleteSession(ctx.params.id, { force: ctx.query.get('force') === '1' })
  return { ok: true }
})

// Clear what students did in a session (every class run of it) and keep its questions.
route('POST', '/instructor/sessions/:id/clear', 'instructor', (ctx) => svc.clearSessionResponses(ctx.params.id))

route('POST', '/instructor/sessions/:id/questions', 'instructor', async (ctx) => ({
  question: svc.createQuestion(ctx.params.id, await ctx.body()),
}))

route('PUT', '/instructor/questions/:id', 'instructor', async (ctx) => ({
  question: svc.updateQuestion(ctx.params.id, await ctx.body()),
}))

route('DELETE', '/instructor/questions/:id', 'instructor', (ctx) => {
  svc.deleteQuestion(ctx.params.id)
  return { ok: true }
})

route('GET', '/instructor/sessions/:id/questions-text', 'instructor', (ctx) => ({
  text: svc.questionsAsText(ctx.params.id),
}))

route('PUT', '/instructor/sessions/:id/questions-text', 'instructor', async (ctx) => {
  const { text } = await ctx.body()
  return svc.syncQuestionsFromText(ctx.params.id, text)
})

route('POST', '/instructor/sessions/:id/import', 'instructor', async (ctx) => {
  const { text } = await ctx.body()
  return svc.importQuestions(ctx.params.id, text)
})

route('GET', '/instructor/sessions/:id/grades', 'instructor', (ctx) => svc.gradesData(ctx.params.id))

// ---------------------------------------------------------------------------
// Instructors: running a session for a section
// ---------------------------------------------------------------------------

route('POST', '/instructor/sessions/:id/runs', 'instructor', async (ctx) => {
  const { section_id } = await ctx.body()
  return { run: svc.startRun(ctx.params.id, section_id) }
})

route('GET', '/instructor/runs/:id', 'instructor', (ctx) => svc.controlState(ctx.params.id))

route('PATCH', '/instructor/runs/:id', 'instructor', async (ctx) => {
  const body = await ctx.body()
  svc.updateRun(ctx.params.id, {
    attendance_open: typeof body.attendance_open === 'boolean' ? body.attendance_open : undefined,
    show_attendance: typeof body.show_attendance === 'boolean' ? body.show_attendance : undefined,
    status: body.status === 'ended' ? 'ended' : undefined,
    focus_question_id: body.focus_question_id,
  })
  return { ok: true }
})

route('DELETE', '/instructor/runs/:id', 'instructor', (ctx) => {
  svc.deleteRun(ctx.params.id)
  return { ok: true }
})

route('GET', '/instructor/runs/:id/present', 'instructor', (ctx) => svc.presenterState(ctx.params.id))
// The instructor's own action window: like the projector, but the results are always visible to them.
route('GET', '/instructor/runs/:id/stage', 'instructor', (ctx) => svc.presenterState(ctx.params.id, { live: true }))

route('GET', '/instructor/runs/:id/attendance-code', 'instructor', (ctx) => svc.currentAttendanceCode(ctx.params.id))
route('POST', '/instructor/runs/:id/attendance-code', 'instructor', (ctx) => {
  svc.rotateAttendanceCode(ctx.params.id)
  return svc.currentAttendanceCode(ctx.params.id)
})

route('POST', '/instructor/runs/:id/open', 'instructor', async (ctx) => {
  const body = await ctx.body()
  svc.openQuestions(ctx.params.id, body.question_ids, { seconds: body.seconds })
  return { ok: true }
})

route('POST', '/instructor/runs/:id/close', 'instructor', async (ctx) => {
  const body = await ctx.body()
  svc.closeQuestions(ctx.params.id, body.question_ids)
  return { ok: true }
})

route('PATCH', '/instructor/runs/:id/questions/:qid', 'instructor', async (ctx) => {
  svc.setQuestionDisplay(ctx.params.id, ctx.params.qid, await ctx.body())
  return { ok: true }
})

route('PATCH', '/instructor/runs/:id/reveal', 'instructor', async (ctx) => {
  const { reveal } = await ctx.body()
  svc.setRevealAll(ctx.params.id, reveal === true)
  return { ok: true }
})
