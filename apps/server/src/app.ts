import type { HealthResponse } from '@quillsign/core'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { apiKeyMiddleware } from './modules/apikeys/middleware'
import { accountRoutes } from './modules/account/routes'
import { apikeysRoutes } from './modules/apikeys/routes'
import { auditRoutes } from './modules/audit/routes'
import { hasInstanceAdmin } from './modules/auth/bootstrap'
import { sessionMiddleware } from './modules/auth/middleware'
import { authRoutes } from './modules/auth/routes'
import { entitlementsRoutes } from './modules/entitlements/routes'
import { openapiRoutes } from './modules/openapi/routes'
import { opsRoutes } from './modules/ops/routes'
import { opsState } from './modules/ops/state'
import { envelopesRoutes } from './modules/envelopes/routes'
import { retentionRoutes } from './modules/retention/routes'
import { sealRoutes } from './modules/seal/routes'
import { remindersRoutes } from './modules/reminders/routes'
import { signerFramePolicy } from './modules/signing/frame-policy'
import { signingRoutes } from './modules/signing/routes'
import { signRelayRoutes } from './modules/sign-relay/routes'
import { templatesRoutes } from './modules/templates/routes'
import { workspacesRoutes } from './modules/workspaces/routes'
import { webhooksRoutes } from './modules/webhooks/routes'
import type { AppEnv, Deps } from './platform/context'
import { AppError, handleError, handleNotFound } from './platform/errors'
import { accessLog, injectDeps, securityHeaders } from './platform/http'
import type { QuillsignPlugin } from './platform/plugin-api'
import { mountWebApp } from './platform/static'

/**
 * Module registry: every server module and where it mounts (docs/ARCHITECTURE.md §2).
 * All planned modules are already registered; module owners only edit their own folder.
 * Modules without routes (files, completion, notifications) are internal services.
 */
const MODULES: { name: string; mount: string; routes: () => Hono<AppEnv> }[] = [
  { name: 'auth', mount: '/api/auth', routes: authRoutes },
  { name: 'workspaces', mount: '/api/workspaces', routes: workspacesRoutes },
  { name: 'envelopes', mount: '/api/envelopes', routes: envelopesRoutes },
  { name: 'signing', mount: '/api/sign', routes: signingRoutes },
  { name: 'audit', mount: '/api', routes: auditRoutes }, // /api/envelopes/:id/audit, /api/verify
  { name: 'seal', mount: '/api', routes: sealRoutes }, // /api/verify/seal (PAdES document seal)
  { name: 'entitlements', mount: '/api', routes: entitlementsRoutes }, // /api/entitlements, /api/plans
  { name: 'apikeys', mount: '/api/api-keys', routes: apikeysRoutes },
  { name: 'webhooks', mount: '/api/webhooks', routes: webhooksRoutes }, // task #105
  { name: 'templates', mount: '/api/templates', routes: templatesRoutes },
  { name: 'reminders', mount: '/api', routes: remindersRoutes }, // /api/envelopes/:id/reminders
  { name: 'retention', mount: '/api', routes: retentionRoutes }, // /api/retention, /api/envelopes/:id/retention (task #100)
  { name: 'account', mount: '/api/account', routes: accountRoutes }, // export + deletion (task #113)
  { name: 'ops', mount: '/api/admin', routes: opsRoutes }, // instance-admin health + orphan sweep (task #194)
  { name: 'sign-relay', mount: '/api/sign-relay', routes: signRelayRoutes }, // "Sign on your phone" E2E relay (task #236)
]

export interface CreateAppOptions {
  plugins?: QuillsignPlugin[]
  /** Serve apps/web/dist (production). */
  serveWeb?: boolean
}

export async function createApp(deps: Deps, opts: CreateAppOptions = {}): Promise<Hono<AppEnv>> {
  const app = new Hono<AppEnv>()
  app.onError(handleError)

  app.use('*', injectDeps(deps))
  app.use('*', securityHeaders)
  if (!deps.config.nodeEnv.startsWith('test')) app.use('*', accessLog)

  // API-wide: upload-sized body limit (routes may set tighter ones), session resolution.
  // The sign-on-phone relay is left out: its PUT admits the request first and applies its own 256 KB limit, so a
  // chunked body is never buffered up to the upload size here (task #242).
  const maxBody = deps.config.maxUploadBytes + 1024 * 1024
  const apiBodyLimit = bodyLimit({
    maxSize: maxBody,
    onError: () => {
      throw new AppError('payload_too_large', `Files can be at most ${Math.round(deps.config.maxUploadBytes / 1024 / 1024)} MB.`)
    },
  })
  app.use('/api/*', (c, next) => (c.req.path === '/api/sign-relay' || c.req.path.startsWith('/api/sign-relay/') ? next() : apiBodyLimit(c, next)))
  app.use('/api/*', sessionMiddleware)
  app.use('/api/*', apiKeyMiddleware) // Authorization: Bearer qs_… (modules/apikeys)

  // adminSetupRequired: self-host sign-up offers the setup token field only while there is no administrator
  // (modules/auth/bootstrap.ts). Once an admin exists it stays false, so the lookup stops after the first hit.
  let adminExists = false
  app.get('/api/health', async (c) => {
    const body: HealthResponse = { ok: true, version: deps.config.version, mode: deps.config.mode }
    // Only a boolean from the last scheduled check (no query, no counts); details are on GET /api/admin/health.
    const stuck = opsState(deps).stuckEnvelopes
    if (stuck !== null) body.stuckEnvelopes = stuck
    if (deps.config.mode === 'selfhost') {
      try {
        if (!adminExists) adminExists = await hasInstanceAdmin(deps.db)
        body.adminSetupRequired = !adminExists
      } catch {
        // Liveness must not depend on this hint: leave it out.
      }
    }
    return c.json(body)
  })

  for (const m of MODULES) app.route(m.mount, m.routes())
  for (const plugin of opts.plugins ?? []) {
    await plugin.register(app, deps)
    deps.log.info('plugin registered', { plugin: plugin.name })
  }
  // /api/openapi.json + /api/docs: reads app.routes lazily, so it sees every module and plugin above.
  app.route('/api', openapiRoutes(() => app.routes, opts.plugins))

  app.all('/api/*', handleNotFound)
  app.use('/sign/:token', signerFramePolicy()) // CSP frame-ancestors for ee embedded signer pages only
  if (opts.serveWeb) mountWebApp(app, deps.config.webDistDir)
  app.notFound((c) => (c.req.path.startsWith('/api/') ? handleNotFound(c) : c.text('Not found', 404)))
  return app
}
