// Runs the real app (real pages, real server code, a throwaway database) so it can be looked at and
// driven in a real browser.   node tools/harness/server.mjs [port]
// Nothing is mocked but Next's router, the QR image, and outgoing email.

import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')
const port = Number(process.argv[2] || process.env.PORT || 4010)

// server code runs from a copy marked as ES modules (the project itself isn't, for Next's sake)
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-harness-'))
fs.mkdirSync(path.join(work, 'lib/server'), { recursive: true })
for (const f of fs.readdirSync(path.join(root, 'lib/server'))) fs.copyFileSync(path.join(root, 'lib/server', f), path.join(work, 'lib/server', f))
for (const f of fs.readdirSync(path.join(root, 'lib'))) if (f.endsWith('.js')) fs.copyFileSync(path.join(root, 'lib', f), path.join(work, 'lib', f))
fs.writeFileSync(path.join(work, 'package.json'), '{"type":"module"}')

Object.assign(process.env, {
  DATA_DIR: path.join(work, 'data'),
  APP_SECRET: 'harness-secret-that-is-at-least-thirty-two-chars',
  INSTRUCTOR_EMAILS: 'prof@pitt.edu',
  DISABLE_BACKUPS: '1',
  DB_ENCRYPTION_KEY: process.env.DB_ENCRYPTION_KEY || 'J0FU9sLCe5iAt4Ai1g4Mr++E3jbk+IvmnRQtX0I8HXw=',
  COOKIE_SECURE: '0',
  APP_ORIGIN: `http://localhost:${port}`,
  NODE_ENV: 'test',
})
const imp = (p) => import(pathToFileURL(path.join(work, p)).href)
const { handle } = await imp('lib/server/api.js')
const { setMailer } = await imp('lib/server/mail.js')
const { resetRateLimits } = await imp('lib/server/ratelimit.js')

const sent = []
setMailer(async (m) => sent.push(m))

// the client bundle, built from the project's own files
const require = createRequire(import.meta.url)
const searchPaths = ['/opt/npm-tools/node_modules', path.join(root, 'node_modules')].filter((p) => fs.existsSync(p))
const esbuild = require(path.join(searchPaths[0], 'esbuild'))
const built = await esbuild.build({
  entryPoints: [path.join(here, 'entry.jsx')],
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  loader: { '.js': 'jsx' },
  alias: {
    '@': root,
    'qrcode.react': path.join(here, 'stubs/qrcode.js'),
    'next/link': path.join(here, 'stubs/link.js'),
    'next/navigation': path.join(here, 'stubs/navigation.js'),
  },
  nodePaths: searchPaths,
  define: { 'process.env.NODE_ENV': '"development"', 'process.env.NEXT_PUBLIC_EMAIL_DOMAIN': '"pitt.edu"' },
  logLevel: 'error',
})
const bundle = built.outputFiles[0].text

// the little script that sets light/dark and the accent colour before the page paints
const themeBuilt = await esbuild.build({ entryPoints: [path.join(root, 'lib/theme.js')], bundle: true, write: false, format: 'esm', loader: { '.js': 'jsx' }, alias: { '@': root }, logLevel: 'error' })
const { THEME_BOOT_SCRIPT } = await import('data:text/javascript;base64,' + Buffer.from(themeBuilt.outputFiles[0].text).toString('base64'))

// IBM Plex isn't installed here; Inter is the nearest installed stand-in. Real phones will differ slightly.
const css =
  `:root{--font-sans:'IBM Plex Sans','Inter';--font-serif:'IBM Plex Serif','Source Serif 4','Noto Serif';--font-mono:'IBM Plex Mono','DejaVu Sans Mono'}\n` +
  fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8')

const shell = `<!doctype html><html lang="en" data-theme="light" data-accent="royal"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<title>Pitt Accounting Class</title><script>${THEME_BOOT_SCRIPT}</script><link rel="stylesheet" href="/__app.css"></head>
<body><div id="root"></div><script src="/__app.js"></script></body></html>`

async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  return Buffer.concat(chunks)
}

async function api(req, res, url) {
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req)
  const headers = { 'cf-connecting-ip': req.headers['x-test-ip'] || '127.0.0.1' }
  for (const h of ['cookie', 'content-type', 'origin']) if (req.headers[h]) headers[h] = req.headers[h]
  const request = new Request(`http://localhost:${port}${url.pathname}${url.search}`, { method: req.method, headers, body })
  const response = await handle(request, url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean))
  const out = {}
  response.headers.forEach((v, k) => (out[k] = v))
  const cookies = response.headers.getSetCookie?.() ?? []
  if (cookies.length) out['set-cookie'] = cookies
  res.writeHead(response.status, out)
  if (!response.body) return res.end()
  const reader = response.body.getReader()
  res.on('close', () => reader.cancel().catch(() => {}))
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true }))
    if (done) break
    res.write(value)
  }
  res.end()
}

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://localhost:${port}`)
      if (url.pathname.startsWith('/api/')) return await api(req, res, url)
      if (url.pathname === '/__app.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle)
      if (url.pathname === '/__app.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(css)
      if (url.pathname === '/__login') {
        // harness-only shortcut: sign in as anyone without email
        const email = url.searchParams.get('email')
        resetRateLimits()
        const ip = { 'x-test-ip': '10.1.' + Math.floor(Math.random() * 250) + '.' + Math.floor(Math.random() * 250) }
        const post = (p, b) => handle(new Request(`http://localhost:${port}/api${p}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: process.env.APP_ORIGIN, 'cf-connecting-ip': ip['x-test-ip'] }, body: JSON.stringify(b) }), p.split('/').filter(Boolean))
        await post('/auth/request', { email })
        const code = [...sent].reverse().find((m) => m.to === email).text.match(/\b(\d{6})\b/)[1]
        const v = await post('/auth/verify', { email, code })
        const cookie = v.headers.get('set-cookie')
        return res.writeHead(302, { 'set-cookie': cookie, location: url.searchParams.get('next') || '/' }).end()
      }
      if (url.pathname === '/__sent') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(sent))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(shell)
    } catch (e) {
      console.error(e)
      res.writeHead(500).end(String(e?.stack || e))
    }
  })
  .listen(port, () => console.log(`harness ready on http://localhost:${port}`))
