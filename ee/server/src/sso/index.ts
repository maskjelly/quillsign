import type { Deps } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import type { AppEnv } from '@quillsign/server/plugin-api'
import { defaultResolveTxt, type ResolveTxt } from './domains'
import { createOidcHandler } from './oidc'
import { ssoRoutes } from './routes'
import { ssoSchema } from './schema'
import { loadSecretBox } from './secrets'
import { createPasswordAuthPolicy, type SsoRuntime } from './service'

// SSO feature wiring (task #99): routes under /api/ee/sso and hooks.passwordAuthPolicy (enforce SSO).

export { ssoSchema }

export interface SsoOptions {
  env: Record<string, string | undefined>
  fetch: typeof fetch
  resolveTxt?: ResolveTxt
}

export function registerSso(app: Hono<AppEnv>, deps: Deps, opts: SsoOptions): void {
  const production = deps.config.nodeEnv === 'production'
  const box = loadSecretBox(opts.env, production)
  if (box.devKey) deps.log.warn('SSO secrets use the built-in development key; set QUILLSIGN_SSO_SECRET_KEY before production')
  const rt: SsoRuntime = {
    deps,
    box,
    handlers: { oidc: createOidcHandler({ fetch: opts.fetch, clock: deps.clock }) },
    fetch: opts.fetch,
    resolveTxt: opts.resolveTxt ?? defaultResolveTxt,
    urlPolicy: { allowInsecureLocalhost: !production, blockPrivateHosts: deps.config.mode === 'cloud' && production },
  }
  deps.hooks.passwordAuthPolicy = createPasswordAuthPolicy(rt)
  app.route('/api/ee/sso', ssoRoutes(rt))
}
