// A tiny stand-in for Next's router, so the real pages can run in a plain browser.
import { useSyncExternalStore } from 'react'

const listeners = new Set()
const notify = () => listeners.forEach((l) => l())
if (typeof window !== 'undefined') window.addEventListener('popstate', notify)

export function navigate(href, replace = false) {
  history[replace ? 'replaceState' : 'pushState']({}, '', href)
  notify()
  window.scrollTo(0, 0)
}
export function useLocation() {
  return useSyncExternalStore(
    (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    () => window.location.pathname + window.location.search,
    () => '/'
  )
}

// In the same order Next would prefer them: specific before general.
export const ROUTES = []
export function matchRoute(pathname) {
  for (const r of ROUTES) {
    const m = r.re.exec(pathname)
    if (m) return { Comp: r.Comp, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }
  }
  return null
}
export function defineRoute(pattern, Comp) {
  const keys = []
  const src = pattern.replace(/\[(\w+)\]/g, (_, k) => (keys.push(k), '([^/]+)'))
  ROUTES.push({ re: new RegExp(`^${src}/?$`), keys, Comp })
}
