import { newId, type CreateWebhookRequest, type UpdateWebhookRequest, type WebhookDelivery, type WebhookDeliveryDetail, type WebhookEndpoint } from '@quillsign/core'
import { WEBHOOK_LIMITS } from '@quillsign/core/api/webhooks'
import { and, count, desc, eq, lt, or } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { AppError, notFound, validationFailed } from '../../platform/errors'
import { webhookDeliveries, webhookEndpoints, webhookEvents } from './schema'
import { sealWebhookSecret } from './secrets'
import { newWebhookSecret, secretPrefixOf } from './signature'
import { checkUrlPolicy, hostOf, isBlockedAddress, SsrfError } from './ssrf'
import { isIP } from 'node:net'

// Webhook endpoint management (task #105). Every function is scoped by workspace id: a foreign id is 404.

type EndpointRow = typeof webhookEndpoints.$inferSelect
type DeliveryRow = typeof webhookDeliveries.$inferSelect

export function toEndpoint(row: EndpointRow): WebhookEndpoint {
  return {
    id: row.id,
    url: row.url,
    description: row.description,
    events: row.events,
    enabled: row.enabled,
    secretPrefix: row.secretPrefix,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function toDelivery(row: DeliveryRow): WebhookDelivery {
  return {
    id: row.id,
    endpointId: row.endpointId,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.status === 'pending' ? (row.nextAttemptAt?.toISOString() ?? null) : null,
    lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
    responseStatus: row.responseStatus,
    error: row.error,
    durationMs: row.durationMs,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * URL rules at save time: http(s) without credentials, https only in cloud mode, and no obviously local
 * target (localhost names, blocked IP literals) unless the self-host opt-in is set. Delivery re-checks the
 * resolved addresses, which is the real guard.
 */
export function assertAcceptableUrl(deps: Pick<Deps, 'config'>, raw: string): string {
  const reject = (message: string) => validationFailed([{ path: 'url', message }], message)
  let url: URL
  try {
    url = checkUrlPolicy(raw, { requireHttps: deps.config.mode === 'cloud' })
  } catch (err) {
    if (err instanceof SsrfError) throw reject(err.message)
    throw err
  }
  if (!deps.config.webhooksAllowPrivate) {
    const host = hostOf(url).toLowerCase()
    if (host === 'localhost' || host.endsWith('.localhost') || (isIP(host) && isBlockedAddress(host))) {
      throw reject('The URL points to a private, loopback or reserved network address.')
    }
  }
  return url.toString()
}

export async function listEndpoints(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<WebhookEndpoint[]> {
  const rows = await deps.db.select().from(webhookEndpoints).where(eq(webhookEndpoints.workspaceId, workspaceId)).orderBy(webhookEndpoints.createdAt, webhookEndpoints.id)
  return rows.map(toEndpoint)
}

export async function loadEndpoint(deps: Pick<Deps, 'db'>, workspaceId: string, id: string): Promise<EndpointRow> {
  const [row] = await deps.db
    .select()
    .from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.id, id), eq(webhookEndpoints.workspaceId, workspaceId)))
    .limit(1)
  if (!row) throw notFound('No such webhook endpoint.')
  return row
}

export async function createEndpoint(
  deps: Pick<Deps, 'db' | 'clock' | 'config' | 'secrets'>,
  input: { workspaceId: string; userId: string; body: CreateWebhookRequest },
): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  const url = assertAcceptableUrl(deps, input.body.url)
  const [existing] = await deps.db.select({ n: count() }).from(webhookEndpoints).where(eq(webhookEndpoints.workspaceId, input.workspaceId))
  if ((existing?.n ?? 0) >= WEBHOOK_LIMITS.endpointsPerWorkspace) {
    throw new AppError('conflict', `A workspace can have at most ${WEBHOOK_LIMITS.endpointsPerWorkspace} webhook endpoints.`)
  }
  const now = deps.clock()
  const secret = newWebhookSecret()
  const id = newId('whk')
  const row: EndpointRow = {
    id,
    workspaceId: input.workspaceId,
    createdBy: input.userId,
    url,
    description: input.body.description?.trim() || null,
    events: input.body.events,
    enabled: input.body.enabled ?? true,
    secret: sealWebhookSecret(deps, id, secret),
    secretPrefix: secretPrefixOf(secret),
    createdAt: now,
    updatedAt: now,
  }
  await deps.db.insert(webhookEndpoints).values(row)
  return { endpoint: toEndpoint(row), secret }
}

export async function updateEndpoint(
  deps: Pick<Deps, 'db' | 'clock' | 'config'>,
  workspaceId: string,
  id: string,
  body: UpdateWebhookRequest,
): Promise<WebhookEndpoint> {
  const row = await loadEndpoint(deps, workspaceId, id)
  const patch: Partial<EndpointRow> = { updatedAt: deps.clock() }
  if (body.url !== undefined) patch.url = assertAcceptableUrl(deps, body.url)
  if (body.description !== undefined) patch.description = body.description?.trim() || null
  if (body.events !== undefined) patch.events = body.events
  if (body.enabled !== undefined) patch.enabled = body.enabled
  await deps.db.update(webhookEndpoints).set(patch).where(eq(webhookEndpoints.id, row.id))
  return toEndpoint({ ...row, ...patch })
}

export async function deleteEndpoint(deps: Pick<Deps, 'db'>, workspaceId: string, id: string): Promise<void> {
  const row = await loadEndpoint(deps, workspaceId, id)
  // Deliveries cascade with the endpoint; delete explicitly too so it holds even without FK enforcement.
  await deps.db.delete(webhookDeliveries).where(eq(webhookDeliveries.endpointId, row.id))
  await deps.db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, row.id))
}

/** New secret, effective immediately for every later attempt (including pending retries). */
export async function rotateSecret(deps: Pick<Deps, 'db' | 'clock' | 'secrets'>, workspaceId: string, id: string): Promise<{ endpoint: WebhookEndpoint; secret: string }> {
  const row = await loadEndpoint(deps, workspaceId, id)
  const secret = newWebhookSecret()
  const patch = { secret: sealWebhookSecret(deps, row.id, secret), secretPrefix: secretPrefixOf(secret), updatedAt: deps.clock() }
  await deps.db.update(webhookEndpoints).set(patch).where(eq(webhookEndpoints.id, row.id))
  return { endpoint: toEndpoint({ ...row, ...patch }), secret }
}

// ---- delivery log ----

function encodeCursor(row: Pick<DeliveryRow, 'createdAt' | 'id'>): string {
  return Buffer.from(`${row.createdAt.getTime()}:${row.id}`).toString('base64url')
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  const [ms, id] = Buffer.from(cursor, 'base64url').toString('utf8').split(':')
  const at = Number(ms)
  if (!id || !Number.isFinite(at)) throw new AppError('bad_request', 'Invalid cursor.')
  return { at: new Date(at), id }
}

export async function listDeliveries(
  deps: Pick<Deps, 'db'>,
  workspaceId: string,
  endpointId: string,
  opts: { limit: number; cursor?: string; status?: DeliveryRow['status'] },
): Promise<{ items: WebhookDelivery[]; nextCursor: string | null }> {
  const endpoint = await loadEndpoint(deps, workspaceId, endpointId)
  const after = opts.cursor ? decodeCursor(opts.cursor) : null
  const rows = await deps.db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.endpointId, endpoint.id),
        opts.status ? eq(webhookDeliveries.status, opts.status) : undefined,
        after
          ? or(lt(webhookDeliveries.createdAt, after.at), and(eq(webhookDeliveries.createdAt, after.at), lt(webhookDeliveries.id, after.id)))
          : undefined,
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
    .limit(opts.limit + 1)
  const page = rows.slice(0, opts.limit)
  return { items: page.map(toDelivery), nextCursor: rows.length > opts.limit ? encodeCursor(page.at(-1)!) : null }
}

export async function loadDelivery(deps: Pick<Deps, 'db'>, workspaceId: string, endpointId: string, deliveryId: string): Promise<DeliveryRow> {
  const endpoint = await loadEndpoint(deps, workspaceId, endpointId)
  const [row] = await deps.db
    .select()
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.endpointId, endpoint.id)))
    .limit(1)
  if (!row) throw notFound('No such delivery.')
  return row
}

export async function deliveryDetail(deps: Pick<Deps, 'db'>, row: DeliveryRow): Promise<WebhookDeliveryDetail> {
  const [event] = await deps.db.select({ body: webhookEvents.body }).from(webhookEvents).where(eq(webhookEvents.id, row.eventId)).limit(1)
  return { ...toDelivery(row), requestBody: event?.body ?? '', responseBody: row.responseBody }
}

/** Queue a settled delivery again (manual "resend"): one more attempt now, then the normal retry schedule. */
export async function requeueDelivery(deps: Pick<Deps, 'db' | 'clock'>, row: DeliveryRow): Promise<DeliveryRow> {
  if (row.status === 'pending') return row
  const now = deps.clock()
  const patch = { status: 'pending' as const, attempts: 0, nextAttemptAt: now, lockedUntil: null, updatedAt: now }
  await deps.db.update(webhookDeliveries).set(patch).where(eq(webhookDeliveries.id, row.id))
  return { ...row, ...patch }
}
