import type { Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import type { AppEnv } from '@quillsign/server/plugin-api'
import type { Resolver } from '@quillsign/server/plugin-api'
import { defaultResolveTxt, type ResolveTxt } from './domains'
import { createIdpFetch } from './egress'
import { createOidcHandler } from './oidc'
import { ssoRoutes } from './routes'
import { ssoSchema } from './schema'
import { loadSecretBox } from './secrets'
import { createPasswordAuthPolicy, type SsoRuntime } from './service'

// SSO feature wiring (task #99): routes under /api/ee/sso and hooks.passwordAuthPolicy (enforce SSO).

export { ssoSchema }

export interface SsoOptions {
  env: Record<string, string | undefined>
  /** Tests: an in-process IdP. Production leaves it out so cloud requests use the pinned transport (egress.ts). */
  fetch?: typeof fetch
  resolveTxt?: ResolveTxt
  /** Tests: DNS answers for the cloud egress check. */
  resolver?: Resolver
}

export function registerSso(app: Hono<AppEnv>, deps: Deps, opts: SsoOptions): void {
  const production = deps.config.nodeEnv === 'production'
  const box = loadSecretBox(opts.env, production)
  const blockPrivateHosts = deps.config.mode === 'cloud' && production
  // Every server-side IdP request (discovery, JWKS, token, userinfo) goes through the egress policy (task #212).
  const idpFetch = createIdpFetch({ allowPrivate: !blockPrivateHosts, fetch: opts.fetch, resolver: opts.resolver })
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
