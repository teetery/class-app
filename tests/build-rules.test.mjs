// Run with:  node tests/build-rules.test.mjs
// Rules Next.js enforces when it builds the app. They can't be tried here without a full install,
// and breaking one stops a deploy, so they are checked directly in the source.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? (e.name === 'node_modules' || e.name === '.next' ? [] : walk(full)) : [full]
  })
const files = walk(root).filter((f) => f.endsWith('.js'))
const rel = (f) => path.relative(root, f)
const read = (f) => fs.readFileSync(f, 'utf8')
const exportsOf = (src) => [...src.matchAll(/^export\s+(default\s+)?(?:async\s+)?(?:function|const|let|class)?\s*(\w+)?/gm)].map((m) => (m[1] ? 'default' : m[2]))

let n = 0
const t = (name, fn) => {
  fn()
  n++
  console.log('  ok  ', name)
}

t('every page exports exactly one component and nothing else a page may not export', () => {
  const allowed = new Set(['default', 'metadata', 'generateMetadata', 'viewport', 'generateViewport', 'dynamic', 'revalidate', 'runtime', 'generateStaticParams'])
  const pages = files.filter((f) => /[\\/]app[\\/].*page\.js$/.test(f) || /[\\/]app[\\/]layout\.js$/.test(f))
  assert.ok(pages.length >= 10, `found ${pages.length} pages`)
  for (const f of pages) {
    const ex = exportsOf(read(f))
    assert.equal(ex.filter((x) => x === 'default').length, 1, `${rel(f)} needs exactly one default export`)
    const bad = ex.filter((x) => !allowed.has(x))
    assert.deepEqual(bad, [], `${rel(f)} exports ${bad.join(', ')}, which Next.js refuses to build in a page`)
  }
})

t('route handlers export only HTTP methods and route settings', () => {
  const allowed = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'runtime', 'dynamic', 'revalidate', 'maxDuration'])
  for (const f of files.filter((f) => /[\\/]route\.js$/.test(f))) {
    const src = read(f)
    const named = [...(src.match(/export\s*\{([^}]*)\}/g) || []).flatMap((b) => b.replace(/export\s*\{|\}/g, '').split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)), ...exportsOf(src).filter((x) => x && x !== 'default')]
    assert.deepEqual(named.filter((x) => !allowed.has(x)), [], rel(f))
  }
})

t('code that runs in the browser never reaches into the server-only code', () => {
  const browser = files.filter((f) => /[\\/](app|components)[\\/]/.test(f) && !/[\\/]app[\\/]api[\\/]/.test(f) && !/[\\/]tests[\\/]/.test(f))
  browser.push(...files.filter((f) => /[\\/]lib[\\/][^\\/]+\.js$/.test(f)))
  for (const f of browser) {
    const src = read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(src, /from\s+['"][^'"]*lib\/server/, `${rel(f)} imports server code`)
    assert.doesNotMatch(src, /from\s+['"]node:/, `${rel(f)} imports a Node-only module`)
  }
})

t('every file that uses React state or effects says so ("use client")', () => {
  const hooks = /\buse[A-Z]\w*\s*\(/ // React's own hooks and ours (useTick, useLive, ...)
  for (const f of files.filter((f) => /[\\/](app|components)[\\/]/.test(f) && !/[\\/]app[\\/]api[\\/]/.test(f) && !/layout\.js$/.test(f))) {
    const src = read(f)
    if (hooks.test(src.replace(/\/\/.*$/gm, ''))) assert.match(src, /^['"]use client['"]/, `${rel(f)} uses hooks but is not marked "use client"`)
  }
  for (const f of files.filter((f) => /[\\/]lib[\\/][^\\/]*use[A-Z][^\\/]*\.js$/.test(f))) {
    assert.match(read(f), /^['"]use client['"]/, `${rel(f)} is a hook but is not marked "use client"`)
  }
})

t('the project never asks the server to load a font or script from somewhere the app cannot reach', () => {
  assert.doesNotMatch(read(path.join(root, 'app/layout.js')), /https?:\/\/(?!www\.w3\.org)/)
})

t('the stack builds the app on the server and never tries to download it', () => {
  const yml = read(path.join(root, 'docker-compose.yml')).replace(/#.*$/gm, '')
  assert.match(yml, /^\s+build:/m, 'the app is built from the repository')
  assert.match(yml, /^\s+pull_policy:\s*build\s*$/m, 'and always rebuilt, never pulled')
  assert.doesNotMatch(yml, /^\s+image:/m, 'an image name makes "Pull and redeploy" look for it on Docker Hub')
})

console.log(`\nAll ${n} build-rule checks passed`)
