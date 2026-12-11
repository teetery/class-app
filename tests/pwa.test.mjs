// Run with:  node tests/pwa.test.mjs
// Checks that the app can be installed on a phone: the manifest, the icons (and their real
// sizes), the service worker, and the headers that keep the service worker fresh.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'class-pwa-'))
fs.copyFileSync(path.join(root, 'app/manifest.js'), path.join(work, 'manifest.mjs'))
const manifest = (await import(pathToFileURL(path.join(work, 'manifest.mjs')).href)).default()
const config = createRequire(import.meta.url)(path.join(root, 'next.config.js'))

let n = 0
const t = async (name, fn) => {
  await fn()
  n++
  console.log('  ok  ', name)
}

// width, height and colour type straight from a PNG's header
function png(file) {
  const b = fs.readFileSync(file)
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is a PNG`)
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] }
}

await t('the manifest names the app and runs it full screen from the right place', () => {
  assert.equal(manifest.name, 'Pitt Accounting Class')
  assert.ok(manifest.short_name.length <= 12, 'short enough to fit under a home-screen icon')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i)
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i)
})

await t('the manifest has the icons phones need, and every file exists at the size it claims', () => {
  const by = (size, purpose) => manifest.icons.find((i) => i.sizes === size && i.purpose === purpose)
  for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    const icon = by(size, purpose)
    assert.ok(icon, `${size} ${purpose} icon is listed`)
    const { w, h } = png(path.join(root, 'public', icon.src))
    assert.equal(`${w}x${h}`, size, icon.src)
  }
})

await t('the iPhone icon is a 180px square with no transparency', () => {
  const { w, h, colorType } = png(path.join(root, 'app/apple-icon.png'))
  assert.equal([w, h].join('x'), '180x180')
  assert.equal(colorType, 2, 'RGB, not RGBA (iPhones fill transparency with black)')
})

await t('the maskable icon is full-bleed (no transparent corners) so Android can crop it to any shape', () => {
  assert.equal(png(path.join(root, 'public/icons/icon-maskable-512.png')).colorType, 2)
})

await t('the browser-tab icon holds three sizes, and there is a vector version too', () => {
  const ico = fs.readFileSync(path.join(root, 'app/favicon.ico'))
  assert.equal(ico.readUInt16LE(0), 0)
  assert.equal(ico.readUInt16LE(2), 1, 'an icon file')
  const count = ico.readUInt16LE(4)
  assert.equal(count, 3)
  const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16])
  assert.deepEqual(sizes, [16, 32, 48])
  for (let i = 0; i < count; i++) {
    const len = ico.readUInt32LE(6 + i * 16 + 8)
    const off = ico.readUInt32LE(6 + i * 16 + 12)
    assert.equal(ico.subarray(off, off + 4).toString('hex'), '89504e47', 'each size is an embedded PNG')
    assert.ok(off + len <= ico.length)
  }
  assert.match(fs.readFileSync(path.join(root, 'app/icon.svg'), 'utf8'), /^<svg[^>]+viewBox="0 0 512 512"/)
})

await t('the service worker exists, takes over right away, and never caches anything', () => {
  const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8')
  assert.match(sw, /addEventListener\('fetch'/)
  assert.match(sw, /skipWaiting/)
  assert.match(sw, /clients\.claim/)
  assert.doesNotMatch(sw.replace(/\/\/.*$/gm, ''), /caches\.|cache\.|respondWith/, 'no caching and no intercepting')
})

await t('the service worker is served so that updates always reach phones', async () => {
  const rules = await config.headers()
  const h = Object.fromEntries(rules.find((r) => r.source === '/sw.js').headers.map((x) => [x.key, x.value]))
  assert.match(h['Cache-Control'], /no-store/)
  assert.equal(h['Service-Worker-Allowed'], '/')
  assert.match(h['Content-Type'], /javascript/)
})

console.log(`\nAll ${n} install checks passed`)
fs.rmSync(work, { recursive: true, force: true })
