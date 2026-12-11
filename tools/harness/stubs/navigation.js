import { useMemo } from 'react'
import { matchRoute, navigate, useLocation } from './router-core.js'

export function useRouter() {
  return useMemo(() => ({ push: (h) => navigate(h), replace: (h) => navigate(h, true), refresh() {}, back: () => history.back(), prefetch() {} }), [])
}
export function useParams() {
  useLocation()
  return matchRoute(window.location.pathname)?.params ?? {}
}
export function usePathname() {
  useLocation()
  return window.location.pathname
}
