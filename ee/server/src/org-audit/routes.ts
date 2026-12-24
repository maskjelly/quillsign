import type {
  OrgAuditChainStatus,
  OrgAuditRetention,
  OrgAuditEventTypes,
  OrgAuditList,
  OrgAuditSinkList,
  OrgAuditSinkTestResult,
  OrgAuditSinkWithSecret,
} from '@quillsign/core'
import {
  AppError,
  ORG_EVENT_TYPES,
  createRouter,
  parseJson,
  recordOrgEventFor,
  requireAuth,
  requireFeature,
  requireSessionAuth,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { exportStream, filterSchema, listOrgEvents, listSchema, parseQuery } from './query'
import { getOrgAuditRetention, setOrgAuditRetention, updateOrgAuditRetentionSchema } from './retention'
import { verifyOrgChain } from './service'
import { toSiemEvent, type Deliverer, type SinkRow } from './sinks/deliver'
import type { Dispatcher } from './sinks/dispatcher'
import {
  createSink,
  createSinkSchema,
  deleteSink,
  getSink,
  listSinks,
  rotateSinkSecret,
  toSinkView,
  updateSink,
  updateSinkSchema,
} from './sinks/service'

// Organization audit log API (task #101, decision commercial:org-audit). Every route needs the
// `org_audit_log` entitlement and an owner/admin of the active workspace.
//   GET  /api/ee/audit-log                       list (filters, cursor)      API keys allowed (SIEM pull)
//   GET  /api/ee/audit-log/export?format=csv|jsonl  streamed download        API keys allowed
//   GET  /api/ee/audit-log/event-types           known types for filters
//   GET  /api/ee/audit-log/verify                hash chain check (from the retention anchor after a purge)
//   GET  /api/ee/audit-log/retention             retention window + what was trimmed
//   PUT  /api/ee/audit-log/retention             {mode:'default'|'days'|'forever', days?}   session only
//   /api/ee/audit-log/sinks …                    SIEM destinations           session only

function assertAdmin(auth: AuthContext) {
  if (auth.role !== 'owner' && auth.role !== 'admin') {
    throw new AppError('forbidden', 'Only workspace owners and admins can see the audit log.')
  }
}

export const exportSchema = filterSchema.extend({ format: z.enum(['csv', 'jsonl']).default('csv') })

function sinkTarget(row: SinkRow) {
  return { type: 'audit_sink', id: row.id, label: row.name }
}

export function orgAuditRoutes(deps: Deps, sinks: { deliverer: Deliverer; dispatcher: Dispatcher; retentionDefaultDays: number | null }) {
  const r = createRouter()
  r.use('*', requireFeature('org_audit_log'))
  r.use('*', async (c, next) => {
    assertAdmin(requireAuth(c))
    c.header('Cache-Control', 'private, no-store')
    await next()
  })

  r.get('/', async (c) => {
    const auth = requireAuth(c)
    const q = parseQuery(listSchema, c.req.query())
    return c.json<OrgAuditList>(await listOrgEvents(deps, auth.workspaceId, q))
  })

  r.get('/event-types', (c) => c.json<OrgAuditEventTypes>({ types: [...ORG_EVENT_TYPES] }))

  r.get('/verify', async (c) => {
    const auth = requireAuth(c)
    return c.json<OrgAuditChainStatus>(await verifyOrgChain(deps, auth.workspaceId))
  })

  r.get('/retention', async (c) => {
    const auth = requireAuth(c)
    return c.json<OrgAuditRetention>(await getOrgAuditRetention(deps, auth.workspaceId, sinks.retentionDefaultDays))
  })

  // Session only: an API key must not be able to shorten how long the trail of its own actions is kept.
  r.put('/retention', async (c) => {
    const auth = requireSessionAuth(c)
    const input = await parseJson(c, updateOrgAuditRetentionSchema)
    const before = await getOrgAuditRetention(deps, auth.workspaceId, sinks.retentionDefaultDays)
    await setOrgAuditRetention(deps, auth.workspaceId, { id: auth.userId, label: `${auth.name} <${auth.email}>` }, input)
    const after = await getOrgAuditRetention(deps, auth.workspaceId, sinks.retentionDefaultDays)
    await recordOrgEventFor(c, {
      type: 'audit_log.retention_updated',
      data: { from: { mode: before.mode, retentionDays: before.retentionDays }, to: { mode: after.mode, retentionDays: after.retentionDays } },
    })
    return c.json<OrgAuditRetention>(after)
  })

  r.get('/export', async (c) => {
    const auth = requireAuth(c)
    const { format, ...filter } = parseQuery(exportSchema, c.req.query())
    // Recorded before streaming so the export itself is part of the log it may contain.
    await recordOrgEventFor(c, {
      type: 'audit_log.exported',
      data: {
        format,
        filter: {
          ...filter,
          from: filter.from?.toISOString(),
          to: filter.to?.toISOString(),
        },
      },
    })
    const stamp = deps.clock().toISOString().replace(/[:.]/g, '-')
    const ext = format === 'csv' ? 'csv' : 'jsonl'
    return new Response(exportStream(deps, auth.workspaceId, filter, format), {
      headers: {
        'content-type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
        'content-disposition': `attachment; filename="quillsign-audit-log-${stamp}.${ext}"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    })
  })

  // ---------------------------------------------------------------- sinks (session only: they hold secrets)

  r.get('/sinks', async (c) => {
    const auth = requireSessionAuth(c)
    const rows = await listSinks(deps, auth.workspaceId)
    return c.json<OrgAuditSinkList>({ items: await Promise.all(rows.map((row) => toSinkView(deps, row))) })
  })

  r.post('/sinks', async (c) => {
    const auth = requireSessionAuth(c)
    const body = await parseJson(c, createSinkSchema)
    const { row, secret } = await createSink(deps, { workspaceId: auth.workspaceId, userId: auth.userId, body })
    await recordOrgEventFor(c, {
      type: 'audit_log.sink_created',
      target: sinkTarget(row),
      data: { kind: row.kind, destination: row.url ?? `${row.host}:${row.port}`, startFrom: body.startFrom ?? 'now' },
    })
    sinks.dispatcher.kick(auth.workspaceId)
    return c.json<OrgAuditSinkWithSecret>({ sink: await toSinkView(deps, row), secret }, 201)
  })

  r.patch('/sinks/:id', async (c) => {
    const auth = requireSessionAuth(c)
    const row = await getSink(deps, auth.workspaceId, c.req.param('id'))
    const patch = await parseJson(c, updateSinkSchema)
    const updated = await updateSink(deps, row, patch)
    await recordOrgEventFor(c, {
      type: 'audit_log.sink_updated',
      target: sinkTarget(updated),
      // Field names only: values may be secrets (auth header, CA).
      data: { changed: Object.keys(patch).sort(), enabled: updated.enabled },
    })
    sinks.dispatcher.kick(auth.workspaceId)
    return c.json(await toSinkView(deps, updated))
  })

  r.delete('/sinks/:id', async (c) => {
    const auth = requireSessionAuth(c)
    const row = await getSink(deps, auth.workspaceId, c.req.param('id'))
    await deleteSink(deps, row)
    await recordOrgEventFor(c, { type: 'audit_log.sink_deleted', target: sinkTarget(row), data: { kind: row.kind } })
    return c.body(null, 204)
  })

  r.post('/sinks/:id/rotate-secret', async (c) => {
    const auth = requireSessionAuth(c)
    const row = await getSink(deps, auth.workspaceId, c.req.param('id'))
    const rotated = await rotateSinkSecret(deps, row)
    await recordOrgEventFor(c, { type: 'audit_log.sink_updated', target: sinkTarget(row), data: { changed: ['secret'] } })
    return c.json<OrgAuditSinkWithSecret>({ sink: await toSinkView(deps, rotated.row), secret: rotated.secret })
  })

  r.post('/sinks/:id/test', async (c) => {
    const auth = requireSessionAuth(c)
    const row = await getSink(deps, auth.workspaceId, c.req.param('id'))
    const now = deps.clock()
    const result = await sinks.deliverer.deliver(row, [
      toSiemEvent(auth.workspaceId, {
        id: 'oae_test',
        seq: 0,
        type: 'audit_log.sink_test',
        outcome: 'success',
        actor: { type: 'user', userId: auth.userId, apiKeyId: null, label: `${auth.name} <${auth.email}>` },
        target: sinkTarget(row),
        data: { test: true },
        ip: null,
        userAgent: null,
        occurredAt: now.toISOString(),
        prevHash: '0'.repeat(64),
        hash: '0'.repeat(64),
      }),
    ])
    return c.json<OrgAuditSinkTestResult>(result)
  })

  return r
}
