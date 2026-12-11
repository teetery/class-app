// Runs inside the page: measures what a person with a phone, or someone at the back of a room, would run into.
(opts) => {
  const o = Object.assign({ minTap: 44, minText: 14 }, opts || {})
  const vis = (el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0'
  }
  const label = (el) => ((el.innerText || el.getAttribute('aria-label') || el.placeholder || el.value || el.name || '') + '').trim().replace(/\s+/g, ' ').slice(0, 34)

  // 1. things you tap that are too small
  const taps = []
  document.querySelectorAll('a[href],button,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea,[role=radio],[role=button],[role=tab],summary').forEach((el) => {
    if (!vis(el)) return
    // a link inside a sentence is as big as the sentence; judge standalone links only
    if (el.tagName === 'A' && el.closest('p, li, span.hint, .hint, .notice, .muted') && getComputedStyle(el).display === 'inline') return
    const r = el.getBoundingClientRect()
    if (r.height < o.minTap || r.width < o.minTap) taps.push({ el: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : ''), text: label(el), w: Math.round(r.width), h: Math.round(r.height) })
  })
  // checkboxes and radios are judged with their label
  document.querySelectorAll('input[type=checkbox],input[type=radio]').forEach((el) => {
    if (!vis(el)) return
    const lab = el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`))
    const r = (lab || el).getBoundingClientRect()
    if (r.height < o.minTap) taps.push({ el: el.type, text: label(lab || el), w: Math.round(r.width), h: Math.round(r.height) })
  })

  // 2. text that is too small
  const small = {}
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w.nextNode()) {
    const t = w.currentNode
    if (!t.textContent.trim()) continue
    const el = t.parentElement
    if (!el || !vis(el) || el.closest('script,style')) continue
    const fs = parseFloat(getComputedStyle(el).fontSize)
    if (fs < o.minText) {
      const k = el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0] + ' ' + fs.toFixed(1) + 'px'
      small[k] = small[k] || t.textContent.trim().slice(0, 30)
    }
  }

  // 3. contrast of text against whatever is behind it
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] } }
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 })
  const bgOf = (el) => {
    const stack = []
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break } }
    let acc = { r: 255, g: 255, b: 255, a: 1 }
    const rootBg = parse(getComputedStyle(document.documentElement).backgroundColor); if (rootBg && rootBg.a > 0) acc = rootBg
    for (const c of stack.reverse()) acc = over(c, acc)
    return acc
  }
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
  const low = {}
  const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (w2.nextNode()) {
    const t = w2.currentNode
    if (!t.textContent.trim()) continue
    const el = t.parentElement
    if (!el || !vis(el) || el.closest('script,style,svg')) continue
    const cs = getComputedStyle(el)
    const fg0 = parse(cs.color); if (!fg0) continue
    const bg = bgOf(el), fg = over(fg0, bg)
    const L1 = lum(fg), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
    const size = parseFloat(cs.fontSize), bold = parseInt(cs.fontWeight) >= 700
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5
    if (ratio < need) { const k = el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0]; if (!low[k] || ratio < low[k].ratio) low[k] = { ratio: +ratio.toFixed(2), need, text: t.textContent.trim().slice(0, 28) } }
  }

  return {
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 ? document.documentElement.scrollWidth : 0,
    taps, small, low,
    pageHeight: document.documentElement.scrollHeight, viewport: window.innerHeight,
  }
}
