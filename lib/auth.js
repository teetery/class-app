// Sign-in as the browser sees it. The server (lib/server/auth.js) does the real
// work: it emails a 6-digit code, checks it, and sets a sign-in cookie.
//
// Later, when Pitt Passport (SAML) is approved, the sign-in button can send
// people to Pitt's login page instead; nothing else in the app needs to change.

import { api, redirectToLogin } from '@/lib/api'

export { redirectToLogin }

export const EMAIL_DOMAIN = process.env.NEXT_PUBLIC_EMAIL_DOMAIN || 'pitt.edu'

export const normalizeEmail = (raw) => String(raw || '').trim().toLowerCase()

export async function sendLoginCode(email) {
  await api('/auth/request', { method: 'POST', body: { email }, allow401: true })
}

export async function verifyLoginCode(email, code) {
  return api('/auth/verify', { method: 'POST', body: { email, code: String(code).trim() }, allow401: true })
}

export async function activateWithClassCode(email, code) {
  return api('/auth/activate', { method: 'POST', body: { email, code: String(code).trim() }, allow401: true })
}

export async function signOut() {
  try {
    await api('/auth/logout', { method: 'POST', allow401: true })
  } catch {
    /* signing out should never get stuck */
  }
}

// The signed-in person, or null.
export async function getMyProfile() {
  const data = await api('/me', { allow401: true })
  return data?.user ?? null
}

export function friendlyAuthError(err) {
  return err?.message || 'Something went wrong. Try again.'
}
