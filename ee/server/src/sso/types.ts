import type { SsoDefaultRole, SsoErrorCode, SsoProtocol } from './provider'

// SSO API types (task #99). ee/web imports them type-only: `import type { … } from '@quillsign/ee-server/sso/types'`.

export type { SsoDefaultRole, SsoErrorCode, SsoProtocol }

export interface SsoDomainView {
  domain: string
  verified: boolean
  verifiedAt: string | null
  /** The DNS TXT record that proves control of the domain. */
  txtRecord: { name: string; value: string }
}

export interface SsoConnectionView {
  id: string
  protocol: SsoProtocol
  displayName: string
  enabled: boolean
  enforce: boolean
  jitProvisioning: boolean
  defaultRole: SsoDefaultRole
  issuer: string
  clientId: string
  scopes: string[]
  /** The client secret is write-only; this says whether one is stored. */
  hasClientSecret: boolean
  domains: SsoDomainView[]
  /** Link that starts SSO for this connection, e.g. for a bookmark or the IdP's app tile. */
  startPath: string
  discoveredAt: string
  createdAt: string
  updatedAt: string
}

/** GET/PUT /api/ee/sso/connection */
export interface SsoConnectionResponse {
  connection: SsoConnectionView | null
  /** Register this as the redirect (callback) URI at the IdP. */
  redirectUri: string
  /** False when the operator has not set QUILLSIGN_SECRET_KEY (or the older QUILLSIGN_SSO_SECRET_KEY) in production: saving fails until they do. */
  secretKeyConfigured: boolean
}

/** PUT /api/ee/sso/connection body. Omit clientSecret to keep the stored one. */
export interface SsoConnectionInput {
  displayName?: string
  issuer: string
  clientId: string
  clientSecret?: string
  scopes?: string[]
  enabled?: boolean
  enforce?: boolean
  jitProvisioning?: boolean
  defaultRole?: SsoDefaultRole
}

/** POST /api/ee/sso/discover {email} — whether the login page should offer (or require) SSO for this address. */
export interface SsoDiscoverResponse {
  sso: boolean
  enforced: boolean
  displayName: string | null
  /** GET this path (full-page navigation) to start SSO. Append &returnTo=/path to come back somewhere specific. */
  startPath: string | null
}
