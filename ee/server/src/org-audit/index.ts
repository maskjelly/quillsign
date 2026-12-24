import type { AppEnv, Deps, Resolver, WebhookTransport } from '@quillsign/server/plugin-api'
import type { Hono } from 'hono'
import { orgAuditDefaultDays, purgeExpiredOrgEvents } from './retention'
import { orgAuditRoutes } from './routes'
import { createOrgAuditHook } from './service'
import { createDeliverer, type SyslogConnect } from './sinks/deliver'
import { createDispatcher, type Dispatcher } from './sinks/dispatcher'

export { orgAuditSchema } from './schema'

// Organization audit log + SIEM export (task #101). Wiring for ee/server/src/index.ts.

export interface OrgAuditOptions {
  /** Reads AUDIT_SINKS_ALLOW_PRIVATE and ORG_AUDIT_RETENTION_DAYS (days or 'forever'). */
  env: Record<string, string | undefined>
  /** Test seams. */
  httpTransport?: WebhookTransport
  syslogConnect?: SyslogConnect
  resolver?: Resolver
  /** Deliver to sinks in the background (default: on unless NODE_ENV=test). */
  autoDeliver?: boolean
}

const dispatchers = new WeakMap<Deps, Dispatcher>()

/** The SIEM dispatcher of an app (tests call runOnce() to deliver deterministically). */
export function orgAuditDispatcherFor(deps: Deps): Dispatcher | undefined {
  return dispatchers.get(deps)
}

export function registerOrgAudit(app: Hono<AppEnv>, deps: Deps, opts: OrgAuditOptions): Dispatcher {
  // Self-host only: let sinks reach SIEM collectors on private networks. Cloud always keeps the SSRF guard.
  const allowPrivate = deps.config.mode !== 'cloud' && (opts.env.AUDIT_SINKS_ALLOW_PRIVATE === '1' || deps.config.webhooksAllowPrivate)
  const deliverer = createDeliverer({
    clock: deps.clock,
    appHost: new URL(deps.config.appUrl).hostname,
    allowPrivate,
    httpTransport: opts.httpTransport,
    syslogConnect: opts.syslogConnect,
    resolver: opts.resolver,
    secrets: deps.secrets,
  })
  const dispatcher = createDispatcher(deps, deliverer, { auto: opts.autoDeliver ?? !deps.config.nodeEnv.startsWith('test') })
  dispatchers.set(deps, dispatcher)

  const kick = (workspaceId: string) => dispatcher.kick(workspaceId)
  const retentionDefaultDays = orgAuditDefaultDays(deps, opts.env)
  deps.hooks.orgAudit = {
    ...createOrgAuditHook(deps, kick),
    // Runs with the community retention job (task #189).
    purgeExpired: ({ dryRun }) => purgeExpiredOrgEvents(deps, retentionDefaultDays, { dryRun, onAppended: kick }),
  }
  app.route('/api/ee/audit-log', orgAuditRoutes(deps, { deliverer, dispatcher, retentionDefaultDays }))
  dispatcher.start()
  return dispatcher
}
