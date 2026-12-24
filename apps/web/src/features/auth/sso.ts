import { isApiClientError } from '../../lib/api'

// Single sign-on on the account screens (task #151, decisions commercial:sso-api + commercial:sso-enforce).

/** Human message for /login?sso_error=<SsoErrorCode>. IdP details never reach the URL, so these stay generic. */
const SSO_ERRORS: Record<string, { title: string; body: string }> = {
  state_invalid: {
    title: 'That sign-in attempt can’t be used',
    body: 'It was already used or started in another browser. Start again here.',
  },
  state_expired: { title: 'Sign-in took too long', body: 'For your security, single sign-on attempts expire after a few minutes. Try again.' },
  sso_unavailable: {
    title: 'Single sign-on isn’t available right now',
    body: 'Your organization’s connection is turned off or no longer active. Ask your administrator, or sign in with your password.',
  },
  idp_error: {
    title: 'Your identity provider couldn’t sign you in',
    body: 'Try again. If it keeps happening, contact your IT administrator.',
  },
  token_invalid: {
    title: 'We couldn’t verify your sign-in',
    body: 'The response from your identity provider didn’t pass our checks. Try again, or contact your IT administrator.',
  },
  email_missing: {
    title: 'No email address was shared',
    body: 'Your identity provider didn’t send your email address. Ask your administrator to include the email claim.',
  },
  email_unverified: {
    title: 'Your email isn’t verified',
    body: 'Your identity provider hasn’t verified your email address yet. Verify it there, then try again.',
  },
  domain_not_allowed: {
    title: 'This email can’t use that sign-in',
    body: 'Your email domain isn’t set up for this organization’s single sign-on. Check you chose the right account.',
  },
  not_provisioned: {
    title: 'You don’t have access yet',
    body: 'Your organization hasn’t added you to Quillsign. Ask your administrator for an invitation.',
  },
  seat_limit: {
    title: 'No seats left',
    body: 'Your organization has used all its Quillsign seats. Ask your administrator to add one for you.',
  },
}
const INTERNAL = { title: 'Something went wrong', body: 'Single sign-on didn’t finish. Try again in a moment.' }

export function ssoErrorMessage(code: string): { title: string; body: string } {
  return SSO_ERRORS[code] ?? INTERNAL
}

/** Full-page navigation to the SSO start endpoint, coming back to `returnTo` (an in-app path). */
export function startSso(startPath: string, returnTo: string) {
  const url = new URL(startPath, window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/ee/sso/start')) return
  url.searchParams.set('returnTo', returnTo)
  window.location.assign(url.pathname + url.search)
}

/** 403 forbidden { reason: 'sso_required', ssoStartPath } from password signup/login/reset. */
export function ssoRequiredPath(err: unknown): string | null {
  if (!isApiClientError(err, 'forbidden')) return null
  const d = err.details as { reason?: unknown; ssoStartPath?: unknown } | undefined
  return d?.reason === 'sso_required' && typeof d.ssoStartPath === 'string' ? d.ssoStartPath : null
}

/** Domain part of an email, for messages ("acme.com"). */
export const emailDomain = (email: string) => email.trim().split('@')[1]?.toLowerCase() ?? ''
