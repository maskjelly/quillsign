// The invitation token survives the detour through /signup or /login in sessionStorage (this tab only),
// so it never sits in the address bar, browser history, referrers or analytics (task #124).

const KEY = 'qs.invite'

export interface PendingInvite {
  token: string
  workspaceName?: string
  email?: string
  /** Set when the visitor chose "Create account" / "Sign in" on /invite: accept automatically on return. */
  continueAfterAuth?: boolean
}

export const INVITE_PATH = '/invite'

export function readPendingInvite(): PendingInvite | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    const v = raw ? (JSON.parse(raw) as PendingInvite) : null
    return v && typeof v.token === 'string' && v.token ? v : null
  } catch {
    return null
  }
}

export function savePendingInvite(v: PendingInvite) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(v))
  } catch {
    /* private mode: the link still works when opened again */
  }
}

export function clearPendingInvite() {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

/** On /signup or /login with ?next=/invite: the workspace the visitor is about to join, for the subtitle. */
export function inviteContext(next: string): PendingInvite | null {
  return next === INVITE_PATH ? readPendingInvite() : null
}
