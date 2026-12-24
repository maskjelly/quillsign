import type { HealthResponse } from '@quillsign/core'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { apiKeyMiddleware } from './modules/apikeys/middleware'
import { apikeysRoutes } from './modules/apikeys/routes'
import { auditRoutes } from './modules/audit/routes'
import { sessionMiddleware } from './modules/auth/middleware'
import { authRoutes } from './modules/auth/routes'
import { entitlementsRoutes } from './modules/entitlements/routes'
import { envelopesRoutes } from './modules/envelopes/routes'
import { signingRoutes } from './modules/signing/routes'
import { workspacesRoutes } from './modules/workspaces/routes'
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
  { name: 'entitlements', mount: '/api', routes: entitlementsRoutes }, // /api/entitlements, /api/plans
  { name: 'apikeys', mount: '/api/api-keys', routes: apikeysRoutes },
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
  const maxBody = deps.config.maxUploadBytes + 1024 * 1024
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: maxBody,
      onError: () => {
        throw new AppError('payload_too_large', `Files can be at most ${Math.round(deps.config.maxUploadBytes / 1024 / 1024)} MB.`)
      },
    }),
  )
  app.use('/api/*', sessionMiddleware)
  app.use('/api/*', apiKeyMiddleware) // Authorization: Bearer qs_… (modules/apikeys)

  app.get('/api/health', (c) => c.json<HealthResponse>({ ok: true, version: deps.config.version, mode: deps.config.mode }))

  for (const m of MODULES) app.route(m.mount, m.routes())
  for (const plugin of opts.plugins ?? []) {
    await plugin.register(app, deps)
    deps.log.info('plugin registered', { plugin: plugin.name })
  }

  app.all('/api/*', handleNotFound)
  if (opts.serveWeb) mountWebApp(app, deps.config.webDistDir)
  app.notFound((c) => (c.req.path.startsWith('/api/') ? handleNotFound(c) : c.text('Not found', 404)))
  return app
}
