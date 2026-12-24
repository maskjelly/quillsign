import type { Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import type { AppEnv } from '@quillsign/server/plugin-api'
import type { Resolver } from '@quillsign/server/plugin-api'
import { defaultResolveTxt, type ResolveTxt } from './domains'
import { createIdpFetch, type IdpConnect } from './egress'
import { createOidcHandler } from './oidc'
import { ssoRoutes } from './routes'
import { ssoSchema } from './schema'
import { loadSecretBox } from './secrets'
import { createPasswordAuthPolicy, type SsoRuntime } from './service'

// SSO feature wiring (task #99): routes under /api/ee/sso and hooks.passwordAuthPolicy (enforce SSO).

export { ssoSchema }

export interface SsoOptions {
  env: Record<string, string | undefined>
  /** Self-host without the guard only. Ignored whenever the IdP egress guard is on (cloud mode always). */
  fetch?: typeof fetch
  /** Tests only (refused when NODE_ENV=production): replaces the pinned transport; still receives only vetted addresses. */
  connect?: IdpConnect
  resolveTxt?: ResolveTxt
  /** Tests: DNS answers for the cloud egress check. */
  resolver?: Resolver
}

/** Fail closed (task #228): cloud (multi-tenant) always guards IdP egress, whatever NODE_ENV says. Self-host may opt in. */
export function idpEgressGuarded(mode: Deps['config']['mode'], env: Record<string, string | undefined>): boolean {
  return mode === 'cloud' || env.SSO_BLOCK_PRIVATE_IDP === '1'
}

export function registerSso(app: Hono<AppEnv>, deps: Deps, opts: SsoOptions): void {
  const production = deps.config.nodeEnv === 'production'
  const box = loadSecretBox(opts.env, production)
  const blockPrivateHosts = idpEgressGuarded(deps.config.mode, opts.env)
  if (opts.connect && production) throw new Error('SsoOptions.connect is a test seam and is not allowed in production')
  // Every server-side IdP request (discovery, JWKS, token, userinfo) goes through the egress policy (task #212).
  const idpFetch = createIdpFetch({ allowPrivate: !blockPrivateHosts, fetch: opts.fetch, connect: opts.connect, resolver: opts.resolver })
  const rt: SsoRuntime = {
    deps,
    box,
    handlers: { oidc: createOidcHandler({ fetch: idpFetch, clock: deps.clock }) },
    fetch: idpFetch,
    resolveTxt: opts.resolveTxt ?? defaultResolveTxt,
    urlPolicy: { allowInsecureLocalhost: !production, blockPrivateHosts },
  }
  deps.hooks.passwordAuthPolicy = createPasswordAuthPolicy(rt)
  app.route('/api/ee/sso', ssoRoutes(rt))
}
