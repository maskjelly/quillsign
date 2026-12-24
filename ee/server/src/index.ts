import type { QuillsignPlugin } from '@quillsign/server/plugin-api'
import { analyticsRoutes } from './analytics/routes'
import { withRenewalGrace } from './billing/entitlements'
import { billingRoutes } from './billing/routes'
import { billingEvents, billingSubscriptions } from './billing/schema'
import { createStripeProvider, loadStripeConfig } from './billing/stripe'
import { brandingRoutes, publicLogoRoutes } from './branding/routes'
import { branding } from './branding/schema'
import { createBrandingHook } from './branding/service'
import { bulkSendSchema, prepareBulkSend, registerBulkSend } from './bulk-send/index'
import { embeddedSchema, registerEmbedded } from './embedded/index'
import { createEeEntitlementProvider } from './licensing/provider'
import { orgAuditSchema, registerOrgAudit, type OrgAuditOptions } from './org-audit/index'
import { migrateSinkSecrets } from './org-audit/sinks/secrets'
import { prepareTeamRemovalBackfill } from './teams/backfill'
import { eeOpenApi } from './openapi/index'
import { adminPlanRoutes } from './plans/routes'
import { registerRetention, retentionSchema } from './retention/index'
import { registerSms, smsSchema, type SmsOptions } from './sms/index'
import { registerSso, ssoSchema, type SsoOptions } from './sso/index'
import { registerTeams, teamsSchema } from './teams/index'

/**
 * Quillsign commercial plugin (ee/, Quillsign Commercial License — see ee/LICENSE).
 * Loaded by the community server with a dynamic import when this package is present
 * (apps/server/src/platform/plugins.ts). Mounts routes under /api/ee/* and replaces deps.hooks.
 *
 * Feature folders: ee/server/src/<feature>/{schema,routes,service}.ts. Add a feature's tables to `schema`
 * and its routes inside register(). Gate every commercial route with requireFeature().
 */
export function createEePlugin(
  opts: { env?: Record<string, string | undefined>; fetch?: typeof fetch; orgAudit?: Omit<OrgAuditOptions, 'env'>; sms?: Pick<SmsOptions, 'sender'>; sso?: Pick<SsoOptions, 'resolveTxt' | 'resolver' | 'connect'> } = {},
): QuillsignPlugin {
  return {
    name: 'quillsign-ee',
    openapi: eeOpenApi, // API description of every route below (decision platform:openapi)
    schema: { branding, billingEvents, billingSubscriptions, ...orgAuditSchema, ...teamsSchema, ...embeddedSchema, ...smsSchema, ...bulkSendSchema, ...ssoSchema, ...retentionSchema },
    async register(app, deps) {
      // Licensing (self-host) / subscriptions (cloud) decide the plan of every workspace.
      // Cloud: past_due subscriptions keep their plan only inside the renewal grace window.
      deps.hooks.entitlementProvider = withRenewalGrace(deps, createEeEntitlementProvider(deps, deps.hooks.entitlementProvider))
      // Branding for signer pages and emails, only while the workspace holds the `branding` entitlement.
      deps.hooks.branding = createBrandingHook(deps)

      app.route('/api/ee/branding', brandingRoutes(deps))
      app.route('/api/branding', publicLogoRoutes(deps))
      app.route('/api/ee/admin', adminPlanRoutes(deps))
      app.route('/api/ee/analytics', analyticsRoutes(deps))
      // Teams: members, roles, invitations, seats; sets deps.hooks.envelopeAccess.
      // Removals made before #209 are rebuilt from the team audit log first (#226; idempotent). Fails closed (#240):
      // after one retry SSO JIT provisioning is held (JIT logins refused) until a later run succeeds; startup continues.
      await prepareTeamRemovalBackfill(deps)
      registerTeams(app, deps)
      // Bulk send: CSV -> one envelope per row from a template, sent by a background job.
      // Plaintext signer access codes stored before task #218 are hashed or cleared first (idempotent). Fails closed
      // (task #231): after one retry bulk send is held (routes 503, no rows sent); the rest of startup continues.
      await prepareBulkSend(deps)
      registerBulkSend(app, deps)
      // Embedded signing: API-key sessions + per-workspace framing origins; sets deps.hooks.embeddedFrameOrigins.
      registerEmbedded(app, deps)
      // Organization audit log + SIEM streaming; replaces deps.hooks.orgAudit (decision commercial:org-audit).
      // Sink secrets stored before task #188 are encrypted first (idempotent; logged, never blocks startup).
      await migrateSinkSecrets(deps).catch((err) => deps.log.error('audit sink secret migration failed', { err: String(err) }))
      registerOrgAudit(app, deps, { env: opts.env ?? process.env, ...opts.orgAudit })
      // SMS one-time codes for signers; sets deps.hooks.signerVerification.
      registerSms(app, deps, { env: opts.env ?? process.env, fetch: opts.fetch, ...opts.sms })
      // SSO (OIDC): connections, verified domains, login flow; sets deps.hooks.passwordAuthPolicy (enforce SSO).
      registerSso(app, deps, { env: opts.env ?? process.env, fetch: opts.fetch, ...opts.sso })
      // Document retention policies + legal hold; sets deps.hooks.retention (task #100).
      registerRetention(app, deps)

      const stripe = deps.config.mode === 'cloud' ? loadStripeConfig(opts.env ?? process.env) : null
      if (stripe) app.route('/api/ee/billing', billingRoutes(deps, createStripeProvider(stripe, opts.fetch ?? fetch, deps.clock)))
      deps.log.info('commercial features enabled', { billing: stripe ? 'stripe' : 'off (manual plan assignment)' })
    },
  }
}

const plugin: QuillsignPlugin = createEePlugin()
export default plugin
