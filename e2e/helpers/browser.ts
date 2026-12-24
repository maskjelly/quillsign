// Browser-side helpers.
import type { BrowserContext } from '@playwright/test'
import type { SignedInClient } from './api.ts'

/**
 * Sign a browser context in as `client` by copying its qs_session cookie (no login form). The web app
 * fetches /api/auth/me on load and gets its CSRF token from there.
 */
export async function signInBrowser(context: BrowserContext, client: SignedInClient): Promise<void> {
  const url = new URL(client.baseURL)
  await context.addCookies([
    {
      name: 'qs_session',
      value: client.sessionCookie,
      domain: url.hostname,
      path: '/',
      httpOnly: true,
      secure: url.protocol === 'https:',
      sameSite: 'Lax',
    },
  ])
}
