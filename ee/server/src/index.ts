import type { QuillsignPlugin } from '@quillsign/server/plugin-api'
import { billingRoutes } from './billing/routes'
import { createStripeProvider, loadStripeConfig } from './billing/stripe'
import { brandingRoutes, publicLogoRoutes } from './branding/routes'
import { branding } from './branding/schema'
import { createBrandingHook } from './branding/service'
import { createEeEntitlementProvider } from './licensing/provider'
import { adminPlanRoutes } from './plans/routes'

/**
 * Quillsign commercial plugin (ee/, Quillsign Commercial License — see ee/LICENSE).
 * Loaded by the community server with a dynamic import when this package is present
 * (apps/server/src/platform/plugins.ts). Mounts routes under /api/ee/* and replaces deps.hooks.
 *
 * Feature folders: ee/server/src/<feature>/{schema,routes,service}.ts. Add a feature's tables to `schema`
 * and its routes inside register(). Gate every commercial route with requireFeature().
 */
export function createEePlugin(opts: { env?: Record<string, string | undefined>; fetch?: typeof fetch } = {}): QuillsignPlugin {
  return {
    name: 'quillsign-ee',
    schema: { branding },
    register(app, deps) {
      // Licensing (self-host) / subscriptions (cloud) decide the plan of every workspace.
      deps.hooks.entitlementProvider = createEeEntitlementProvider(deps, deps.hooks.entitlementProvider)
      // Branding for signer pages and emails, only while the workspace holds the `branding` entitlement.
      deps.hooks.branding = createBrandingHook(deps)

      app.route('/api/ee/branding', brandingRoutes(deps))
      app.route('/api/branding', publicLogoRoutes(deps))
      app.route('/api/ee/admin', adminPlanRoutes(deps))

      const stripe = deps.config.mode === 'cloud' ? loadStripeConfig(opts.env ?? process.env) : null
      if (stripe) app.route('/api/ee/billing', billingRoutes(deps, createStripeProvider(stripe, opts.fetch ?? fetch, deps.clock)))
      deps.log.info('commercial features enabled', { billing: stripe ? 'stripe' : 'off (manual plan assignment)' })
    },
  }
}

const plugin: QuillsignPlugin = createEePlugin()
export default plugin
