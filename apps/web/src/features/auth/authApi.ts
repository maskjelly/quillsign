import type { AuthSession, InvitationPreview, SignupRequest } from '@quillsign/core'
import { api } from '../../lib/api'

// Auth endpoints that only the account screens use. Commercial endpoints (/api/ee/*) answer 404 on a
// community server; callers treat that as "not available here".

/** Sign-up with the self-host first-admin setup token (decision backend:admin-bootstrap). */
export type SignupWithSetupRequest = SignupRequest & { adminBootstrapToken?: string }
export const signupWithSetup = (body: SignupWithSetupRequest) => api.post<AuthSession>('/auth/signup', body)

/** Signed in: become the instance administrator with the setup token. */
export const claimInstanceAdmin = (token: string) => api.post<unknown>('/auth/admin-bootstrap', { token })

/**
 * POST /api/ee/sso/discover (decision commercial:sso-api). Mirrors SsoDiscoverResponse from
 * @quillsign/ee-server/sso/types: declared here so the community build never imports ee code.
 */
export interface SsoDiscovery {
  sso: boolean
  enforced: boolean
  displayName: string | null
  startPath: string | null
}
export const discoverSso = (email: string) => api.post<SsoDiscovery>('/ee/sso/discover', { email })

/** Team invitations (decision commercial:teams-api). The token travels in the body, never in a path. */
export const previewInvitation = (token: string) => api.post<InvitationPreview>('/ee/invitations/preview', { token })
export const acceptInvitation = (token: string) => api.post<AuthSession>('/ee/invitations/accept', { token })
