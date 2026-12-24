import type { ApiFragment, OperationSpec } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { SSO_DEFAULT_ROLES } from '../sso/provider'
import { connectionSchema, discoverSchema, domainSchema, verifySchema } from '../sso/routes'
import type { SsoConnectionResponse, SsoConnectionView, SsoDiscoverResponse, SsoDomainView } from '../sso/types'

// API description of the ee sso routes (decision platform:openapi, ee/server/src/sso/routes.ts).
// Connection routes act on the signed-in user's ACTIVE workspace (owner or admin).

const domainParam = { domain: { description: 'Email domain on the connection, e.g. example.com.' } }

const operations: OperationSpec[] = [
  {
    method: 'get', path: '/api/ee/sso/connection', tag: 'Single sign-on', auth: 'session',
    summary: 'Get the SSO connection',
    description: 'Owner or admin of the active workspace. `connection` is null when none is set up. Readable without the `sso` entitlement. The client secret is never returned.',
    responses: { 200: { json: 'SsoConnectionResponse', description: 'The connection and the redirect URI to register at the identity provider.' } },
  },
  {
    method: 'put', path: '/api/ee/sso/connection', tag: 'Single sign-on', auth: 'session', feature: 'sso',
    summary: 'Create or update the SSO connection',
    description: 'Owner or admin of the active team workspace. Runs OpenID Connect discovery on `issuer`; a failure is `validation_failed` on `issuer`. `clientSecret` is required on creation; omit it later to keep the stored one. Other omitted optional fields keep their value (on creation: enabled, not enforced, just-in-time provisioning on, default role member). `openid` is always added to the scopes. `invalid_state` on a personal workspace, or when the server has no SSO secret key configured.',
    body: { json: 'SsoConnectionRequest' },
    responses: { 200: { json: 'SsoConnectionResponse', description: 'The saved connection.' } },
    errors: ['invalid_state'],
  },
  {
    method: 'delete', path: '/api/ee/sso/connection', tag: 'Single sign-on', auth: 'session',
    summary: 'Delete the SSO connection',
    description: 'Owner or admin of the active workspace. Allowed without the entitlement.',
    responses: { 204: { empty: 'Deleted.' } },
    errors: ['not_found'],
  },
  {
    method: 'post', path: '/api/ee/sso/connection/domains', tag: 'Single sign-on', auth: 'session', feature: 'sso',
    summary: 'Add an email domain',
    description: 'The domain has no effect until verified: publish the returned `txtRecord` in DNS, then call verify. At most 20 domains per connection. `not_found` if no connection is set up.',
    body: { json: 'SsoAddDomainRequest' },
    responses: { 201: { json: 'SsoConnectionResponse', description: 'The connection with the new domain and its TXT record.' } },
    errors: ['not_found', 'conflict'],
  },
  {
    method: 'post', path: '/api/ee/sso/connection/domains/:domain/verify', tag: 'Single sign-on', auth: 'session', feature: 'sso',
    summary: 'Verify an email domain',
    description: 'Checks the DNS TXT record (`method` defaults to `dns`; `invalid_state` if it is not found yet). `instance_admin` skips DNS and is allowed only to the instance administrator of a self-hosted server. `conflict` if another workspace already verified the domain.',
    params: domainParam,
    body: { json: 'SsoVerifyDomainRequest' },
    responses: { 200: { json: 'SsoConnectionResponse', description: 'The connection with the domain verified.' } },
    errors: ['invalid_state', 'conflict', 'rate_limited'],
  },
  {
    method: 'delete', path: '/api/ee/sso/connection/domains/:domain', tag: 'Single sign-on', auth: 'session',
    summary: 'Remove an email domain',
    description: 'Allowed without the entitlement.',
    params: domainParam,
    responses: { 200: { json: 'SsoConnectionResponse', description: 'The connection without the domain.' } },
    errors: ['validation_failed'],
  },
  {
    method: 'post', path: '/api/ee/sso/discover', tag: 'Single sign-on', auth: 'public',
    summary: 'Find SSO for an email address',
    description: 'Used by the login page. Browser calls from the Quillsign web app only: the request\'s Origin must be the app\'s own (`csrf_failed` otherwise).',
    body: { json: 'SsoDiscoverRequest' },
    responses: { 200: { json: 'SsoDiscoverResponse', description: 'Whether SSO is offered or required.' } },
    errors: ['csrf_failed', 'rate_limited'],
  },
  {
    method: 'get', path: '/api/ee/sso/start', tag: 'Single sign-on', auth: 'public',
    summary: 'Start SSO sign-in',
    description: 'A full-page browser navigation, not an API call. Identify the connection with `connection` or `email`. Sets a short-lived browser-binding cookie; the sign-in must finish in the same browser within 10 minutes.',
    hidden: 'Browser-only login navigation (redirects); not for integrations.',
    responses: { 302: { redirect: 'To the identity provider, or to /login?sso_error=<code> if SSO cannot start.' } },
    errors: ['rate_limited'],
  },
  {
    method: 'get', path: '/api/ee/sso/callback', tag: 'Single sign-on', auth: 'provider',
    summary: 'OpenID Connect callback',
    description: 'The redirect URI registered at the identity provider. Verifies the single-use `state` and the browser cookie, then signs the user in (provisioning them if enabled).',
    hidden: 'Called by the identity provider through the browser; not for integrations.',
    responses: { 302: { redirect: 'To `returnTo` with a session cookie, or to /login?sso_error=<code> on failure.' } },
    errors: ['rate_limited'],
  },
]

// ---- schemas ----
const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })

const SsoDomainSchema = z.object({
  domain: z.string(),
  verified: z.boolean(),
  verifiedAt: dateTime.nullable(),
  txtRecord: z.object({ name: z.string(), value: z.string() }).meta({ description: 'DNS TXT record that proves control of the domain.' }),
}) satisfies z.ZodType<SsoDomainView>

const SsoConnectionSchema = z.object({
  id: z.string().meta({ description: 'Connection id (ssc_…).' }),
  protocol: z.enum(['oidc']),
  displayName: z.string(),
  enabled: z.boolean(),
  enforce: z.boolean().meta({ description: 'Require SSO for addresses on verified domains. Workspace owners keep password sign-in.' }),
  jitProvisioning: z.boolean().meta({ description: 'Create accounts and memberships on first SSO sign-in.' }),
  defaultRole: z.enum(SSO_DEFAULT_ROLES),
  issuer: z.string(),
  clientId: z.string(),
  scopes: z.array(z.string()),
  hasClientSecret: z.boolean(),
  domains: z.array(SsoDomainSchema),
  startPath: z.string().meta({ description: 'Path that starts SSO for this connection.' }),
  discoveredAt: dateTime,
  createdAt: dateTime,
  updatedAt: dateTime,
}) satisfies z.ZodType<SsoConnectionView>

const SsoConnectionResponseSchema = z.object({
  connection: SsoConnectionSchema.nullable(),
  redirectUri: z.string().meta({ description: 'Register this as the redirect URI at the identity provider.' }),
  secretKeyConfigured: z.boolean().meta({ description: 'False when the server cannot store client secrets yet (operator setting).' }),
}) satisfies z.ZodType<SsoConnectionResponse>

const SsoDiscoverResponseSchema = z.object({
  sso: z.boolean(),
  enforced: z.boolean(),
  displayName: z.string().nullable(),
  startPath: z.string().nullable().meta({ description: 'Navigate here to start SSO; `returnTo` may be appended.' }),
}) satisfies z.ZodType<SsoDiscoverResponse>

export const ssoFragment: ApiFragment = {
  operations,
  requestSchemas: {
    SsoConnectionRequest: connectionSchema,
    SsoAddDomainRequest: domainSchema,
    SsoVerifyDomainRequest: verifySchema,
    SsoDiscoverRequest: discoverSchema,
  },
  responseSchemas: {
    SsoDomain: SsoDomainSchema,
    SsoConnection: SsoConnectionSchema,
    SsoConnectionResponse: SsoConnectionResponseSchema,
    SsoDiscoverResponse: SsoDiscoverResponseSchema,
  },
}
