import type { Context } from 'hono'
import { deleteCookie, setCookie } from 'hono/cookie'
import type { AppEnv } from '../../platform/context'

// qs_session cookie (docs/ARCHITECTURE.md §8): httpOnly, SameSite=Lax, Path=/, Secure on https APP_URL.

export const SESSION_COOKIE = 'qs_session'

export function setSessionCookie(c: Context<AppEnv>, token: string): void {
  const { config } = c.get('deps')
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: config.secureCookies,
    maxAge: config.sessionTtlDays * 24 * 60 * 60,
  })
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'Lax', secure: c.get('deps').config.secureCookies })
}
