import type { OidcConfig } from './oidc-config'

// Protocol-neutral SSO seam (task #99). The login flow in service.ts (state, browser binding, domain checks,
// JIT provisioning, sessions, audit) is shared; a protocol only knows how to send the browser to its IdP and how
// to turn the IdP's answer into an asserted identity. OIDC implements it today (oidc.ts). SAML 2.0 plugs in as
// another SsoProtocolHandler: begin() returns the HTTP-Redirect binding URL with RelayState = state, complete()
// validates the SAMLResponse (signature, audience, recipient, InResponseTo = attempt.requestId, NotOnOrAfter).
// SAML needs a POST callback (HTTP-POST binding): see routes.ts for the note on the browser-binding cookie.

export type SsoProtocol = 'oidc' // | 'saml'

/** Protocol-specific, non-secret connection settings stored as JSON. Becomes a union when SAML lands. */
export type SsoProtocolConfig = OidcConfig

/** Roles JIT provisioning may grant; never owner. */
export type SsoDefaultRole = 'admin' | 'member' | 'viewer'
export const SSO_DEFAULT_ROLES = ['admin', 'member', 'viewer'] as const satisfies readonly SsoDefaultRole[]

/** Who the IdP says signed in. */
export interface SsoAssertedIdentity {
  /** Stable IdP subject (OIDC `sub`, SAML NameID persistent). */
  subject: string
  email: string
  /** false = the IdP says the address is NOT verified (rejected); null = the IdP did not say. */
  emailVerified: boolean | null
  name: string | null
}

export interface SsoBeginResult {
  redirectUrl: string
  /** Per-attempt secrets persisted server side until the callback (OIDC: nonce, PKCE verifier). */
  attempt: Record<string, string>
}

export interface SsoProtocolHandler<C extends SsoProtocolConfig = SsoProtocolConfig> {
  protocol: SsoProtocol
  begin(input: { config: C; redirectUri: string; state: string }): Promise<SsoBeginResult>
  /** Validate the IdP response. Throws SsoError. `params` = callback query (or form body for POST bindings). */
  complete(input: {
    config: C
    secret: string | null
    redirectUri: string
    params: Record<string, string>
    attempt: Record<string, string>
  }): Promise<SsoAssertedIdentity>
}

/**
 * Reasons a browser SSO login fails. Sent to the web app as /login?sso_error=<code>; messages stay server side
 * (logged + org audit) so IdP details never reach the URL.
 */
export type SsoErrorCode =
  | 'state_invalid' // unknown, reused, or started in another browser
  | 'state_expired'
  | 'sso_unavailable' // connection missing, disabled, or the workspace lost the sso entitlement
  | 'idp_error' // the IdP returned an error or could not be reached
  | 'token_invalid' // ID token / assertion failed validation
  | 'email_missing'
  | 'email_unverified'
  | 'domain_not_allowed' // email domain is not a verified domain of the connection
  | 'not_provisioned' // JIT off and no account/membership exists
  | 'seat_limit' // JIT would exceed the workspace's seats
  | 'internal'

export class SsoError extends Error {
  readonly code: SsoErrorCode
  constructor(code: SsoErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'SsoError'
    this.code = code
  }
}
