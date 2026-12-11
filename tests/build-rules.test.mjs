// Run with:  node tests/build-rules.test.mjs
// Rules Next.js enforces when it builds the app. They can't be tried here without a full install,
// and breaking one stops a deploy, so they are checked directly in the source.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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

t('the compose file is valid YAML (a ": " inside an unquoted value stops the deploy, and Portainer only says so at deploy time)', () => {
  const file = path.join(root, 'docker-compose.yml')
  // 1. a check that needs nothing installed: in "key: value" lines, a bare value must not contain ": " or end in ":"
  read(file).split('\n').forEach((line, i) => {
    if (/^\s*#/.test(line)) return
    const m = /^\s*(?:- )?[A-Za-z_][\w.-]*:\s+(.*)$/.exec(line)
    if (!m) return
    const value = m[1].replace(/\s+#.*$/, '')
    if (/^["'[{|>&*!]/.test(value)) return // quoted, a list, a block, an anchor
    assert.ok(!/:(\s|$)/.test(value), `docker-compose.yml line ${i + 1}: the value "${value.slice(0, 70)}" has a colon followed by a space, which YAML takes as a new setting. Reword it, or put the whole value in quotes.`)
  })
  // 2. a real YAML parser, where one is available
  const r = spawnSync('python3', ['-c', 'import sys, yaml; yaml.safe_load(open(sys.argv[1]))', file], { encoding: 'utf8' })
  if (r.error || /ModuleNotFoundError|No module named/.test(r.stderr || '')) console.log('       (no YAML parser here, so only the built-in check ran)')
  else assert.equal(r.status, 0, 'docker-compose.yml is not valid YAML:\n' + (r.stderr || '').split('\n').slice(-4).join('\n'))
})

t('every setting the stack needs is passed to the app (and each has a way to be generated or filled in)', () => {
  const yml = read(path.join(root, 'docker-compose.yml'))
  const example = read(path.join(root, 'stack.env.example'))
  for (const name of ['APP_SECRET', 'DB_ENCRYPTION_KEY', 'APP_ORIGIN', 'INSTRUCTOR_EMAILS', 'SMTP_HOST', 'MAIL_FROM']) {
    assert.match(yml, new RegExp(`^\\s+${name}: \\$\\{${name}:\\?`, 'm'), `${name} is required by the stack`)
    assert.match(example, new RegExp(`^${name}=`, 'm'), `${name} is in stack.env.example`)
  }
})

t('every icon a screen asks for exists in the icon set (an unknown name would draw nothing)', () => {
  const have = new Set([...read(path.join(root, 'lib/icons.js')).matchAll(/^  "([a-z0-9-]+)":/gm)].map((m) => m[1]))
  assert.ok(have.size >= 80, `found ${have.size} icons`)
  const used = new Set()
  for (const f of files.filter((f) => /[\\/](app|components|lib)[\\/]/.test(f) && !f.endsWith('icons.js'))) {
    const src = read(f)
    for (const m of src.matchAll(/<Icon name="([a-z0-9-]+)"/g)) used.add([m[1], rel(f)])
    for (const m of src.matchAll(/(?:STEP_ICON|icon)[^\n]*['"]([a-z][a-z0-9-]+)['"]/g)) if (have.has(m[1])) used.add([m[1], rel(f)])
    for (const e of src.matchAll(/STEP_ICON = \{([^}]*)\}/g)) for (const m of e[1].matchAll(/'([a-z0-9-]+)'/g)) used.add([m[1], rel(f)])
    // an icon chosen by a condition: only the values it can pick (after ? and :), not what it compares against
    for (const e of src.matchAll(/Icon name=\{([^}]*)\}/g)) for (const m of e[1].matchAll(/[?:]\s*'([a-z0-9-]+)'/g)) used.add([m[1], rel(f)])
    for (const m of src.matchAll(/return '([a-z][a-z0-9-]+)'/g)) if (f.endsWith('kindIcons.js')) used.add([m[1], rel(f)])
  }
  assert.ok(used.size >= 20, `only found ${used.size} icon uses, so the scan is not working`)
  const missing = [...used].filter(([name]) => !have.has(name))
  assert.deepEqual(missing, [], 'icons used but missing: ' + missing.map((m) => m.join(' in ')).join(', '))
})

t('Font Awesome is credited where its icons are (CC BY 4.0 requires it)', () => {
  assert.match(read(path.join(root, 'lib/icons.js')), /Font Awesome Free.*CC BY 4\.0/s)
  assert.match(read(path.join(root, 'README.md')), /Font Awesome Free.*CC BY 4\.0/s)
})

console.log(`\nAll ${n} build-rule checks passed`)
