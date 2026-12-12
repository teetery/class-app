// Talking to Canvas LMS (Instructure's REST API, https://<your canvas>/api/v1).
//
// You give the app an instructor's API token in the environment:
//   CANVAS_BASE_URL   e.g. https://canvas.pitt.edu   (the address you open Canvas at)
//   CANVAS_API_TOKEN  Canvas > Account > Settings > New Access Token
// The token never leaves the server: it isn't sent to the browser, and it isn't in any error message.
//
// Everything here goes through one request function so that tests can swap in a pretend Canvas (setCanvasTransport).

import { HttpError } from './errors.js'

let transport = null
/** Tests use this to stand in for Canvas. */
export function setCanvasTransport(fn) {
  transport = fn
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const retryMs = () => Number(process.env.CANVAS_RETRY_MS ?? 1000)
const pollMs = () => Number(process.env.CANVAS_POLL_MS ?? 1500)

export function canvasConfig() {
  const base = String(process.env.CANVAS_BASE_URL || '').trim().replace(/\/+$/, '')
  const token = String(process.env.CANVAS_API_TOKEN || '').trim()
  let host = ''
  let valid = false
  try {
    const u = new URL(base)
    valid = u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))
    host = u.host
  } catch {
    /* not a URL */
  }
  return { base, token, host, configured: Boolean(base && token && valid), problem: !base || !token ? 'not-set' : !valid ? 'bad-url' : null }
}

function need() {
  const c = canvasConfig()
  if (c.problem === 'not-set') throw new HttpError(409, 'Canvas isn’t connected. Set CANVAS_BASE_URL and CANVAS_API_TOKEN in the app’s environment, then restart it.')
  if (c.problem === 'bad-url') throw new HttpError(409, 'CANVAS_BASE_URL should be an https address like https://canvas.pitt.edu.')
  return c
}

async function realTransport({ method, url, headers, body }) {
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(25_000) })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text.replace(/^while\(1\);/, ''))
  } catch {
    /* not JSON */
  }
  return { status: res.status, link: res.headers.get('link'), json, text }
}

function describeFailure(status, json) {
  const detail = json?.errors?.[0]?.message || json?.message || ''
  if (status === 401) return 'Canvas didn’t accept the API token. Make a new one in Canvas (Account, Settings, New Access Token) and update CANVAS_API_TOKEN.'
  if (status === 403) return `Canvas says this token isn’t allowed to do that${detail ? ` (${detail})` : ''}. Use a token from an instructor of the course.`
  if (status === 404) return 'Canvas couldn’t find that. The course, section or assignment may have been deleted or moved.'
  return `Canvas answered with an error (${status})${detail ? `: ${detail}` : ''}.`
}

function encode(obj) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(obj || {})) {
    if (Array.isArray(v)) for (const x of v) p.append(k, String(x))
    else if (v !== undefined && v !== null) p.append(k, String(v))
  }
  return p
}

/** One call to Canvas. Returns { json, link }. Waits and tries again if Canvas says we're going too fast. */
export async function request(method, path, { query, form, absolute } = {}) {
  const c = need()
  let url
  if (absolute) {
    // a "next page" link must still be on the same Canvas, so the token can never be sent anywhere else
    if (!absolute.startsWith(c.base + '/')) throw new HttpError(502, 'Canvas sent a link to a different address, so it was ignored.')
    url = absolute
  } else {
    const qs = encode(query).toString()
    url = `${c.base}/api/v1${path}${qs ? `?${qs}` : ''}`
  }
  const headers = { Authorization: `Bearer ${c.token}`, Accept: 'application/json' }
  let body
  if (form) {
    body = encode(form).toString()
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
  }
  const send = transport || realTransport
  let last
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      last = await send({ method, url, headers, body })
    } catch (e) {
      throw new HttpError(502, `Couldn’t reach Canvas (${e?.name === 'TimeoutError' ? 'it took too long to answer' : 'a network problem'}). Try again in a moment.`)
    }
    const throttled = last.status === 429 || (last.status === 403 && /rate limit/i.test(last.text || JSON.stringify(last.json || '')))
    if (!throttled || attempt === 4) break
    await sleep(retryMs() * attempt)
  }
  if (last.status >= 400) throw new HttpError(502, describeFailure(last.status, last.json))
  return { json: last.json, link: last.link }
}

/** Every item of a list, following Canvas's "next" links. */
export async function pages(path, query) {
  const out = []
  let page = await request('GET', path, { query: { per_page: 100, ...query } })
  for (let i = 0; i < 60; i++) {
    out.push(...(Array.isArray(page.json) ? page.json : []))
    const next = /<([^>]+)>;\s*rel="next"/.exec(page.link || '')
    if (!next) break
    page = await request('GET', '', { absolute: next[1] })
  }
  return out
}

// ---------------------------------------------------------------------------

/** Who the token belongs to: proves the connection works. */
export async function whoAmI() {
  const { json } = await request('GET', '/users/self')
  return { id: String(json.id), name: json.name || json.short_name || 'Canvas user' }
}

/** The courses this instructor teaches in a current or future term. */
export async function listCourses(now = Date.now()) {
  const all = await pages('/courses', { enrollment_type: 'teacher', 'include[]': ['term'], 'state[]': ['available', 'unpublished'] })
  return all
    .filter((c) => c && c.id && c.name)
    .filter((c) => {
      const end = c.term?.end_at ? Date.parse(c.term.end_at) : null
      return end === null || end > now // no end date, or hasn't ended yet
    })
    .map((c) => ({
      id: String(c.id),
      name: c.name,
      code: c.course_code || '',
      published: c.workflow_state === 'available',
      term: c.term ? { name: c.term.name, starts: c.term.start_at || null, ends: c.term.end_at || null } : null,
    }))
    .sort((a, b) => (a.term?.starts || '').localeCompare(b.term?.starts || '') || a.name.localeCompare(b.name))
}

export async function listSections(courseId) {
  const all = await pages(`/courses/${courseId}/sections`, { 'include[]': ['total_students'] })
  return all.map((s) => ({ id: String(s.id), name: s.name, students: s.total_students ?? null })).sort((a, b) => a.name.localeCompare(b.name))
}

/** The students in one section of a course, with their emails where Canvas will say. */
export async function listRoster(courseId, sectionId) {
  const all = await pages(`/courses/${courseId}/users`, {
    'enrollment_type[]': ['student'],
    'enrollment_state[]': ['active', 'invited'],
    'include[]': ['email', 'enrollments'],
  })
  return all
    .filter((u) => (u.enrollments || []).some((e) => String(e.course_section_id) === String(sectionId)))
    .map((u) => ({ id: String(u.id), name: u.name || u.short_name || '', email: u.email || '', login: u.login_id || '' }))
}

export async function listAssignments(courseId) {
  const all = await pages(`/courses/${courseId}/assignments`, {})
  return all.map((a) => ({ id: String(a.id), name: a.name, points: a.points_possible ?? 0, published: a.published !== false }))
}

/** A points assignment that takes no submission: the teacher (here, the app) just enters scores. */
export async function createAssignment(courseId, { name, points }) {
  const { json } = await request('POST', `/courses/${courseId}/assignments`, {
    form: {
      'assignment[name]': name,
      'assignment[points_possible]': points,
      'assignment[grading_type]': 'points',
      'assignment[submission_types][]': 'none',
      'assignment[published]': 'true',
    },
  })
  return { id: String(json.id), name: json.name }
}

export async function setAssignmentPoints(courseId, assignmentId, points) {
  await request('PUT', `/courses/${courseId}/assignments/${assignmentId}`, { form: { 'assignment[points_possible]': points } })
}

/**
 * Enters scores for many students at once (Canvas does it in the background, so this waits for it to finish).
 * scores is { canvasUserId: points }.
 */
export async function postGrades(courseId, assignmentId, scores) {
  const ids = Object.keys(scores)
  if (ids.length === 0) return { state: 'completed', count: 0 }
  const form = {}
  for (const id of ids) form[`grade_data[${id}][posted_grade]`] = String(Math.round(scores[id] * 100) / 100)
  const { json: started } = await request('POST', `/courses/${courseId}/assignments/${assignmentId}/submissions/update_grades`, { form })
  let progress = started
  for (let i = 0; i < 40 && progress && progress.id && !['completed', 'failed'].includes(progress.workflow_state); i++) {
    await sleep(pollMs())
    progress = (await request('GET', `/progress/${progress.id}`)).json
  }
  if (progress?.workflow_state === 'failed') throw new HttpError(502, `Canvas couldn’t post the scores${progress.message ? `: ${progress.message}` : ''}.`)
  return { state: progress?.workflow_state || 'queued', count: ids.length }
}
