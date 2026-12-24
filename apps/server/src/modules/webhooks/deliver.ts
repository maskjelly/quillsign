import { WEBHOOK_LIMITS, WEBHOOK_SIGNATURE_HEADER } from '@quillsign/core/api/webhooks'
import { and, asc, eq, isNull, lt, lte, or } from 'drizzle-orm'
import { performance } from 'node:perf_hooks'
import type { Deps } from '../../platform/context'
import { entitlementsFor } from '../entitlements/index'
import { webhookDeliveries, webhookEndpoints, webhookEvents } from './schema'
import { openWebhookSecret } from './secrets'
import { signatureHeader } from './signature'
import { createHttpTransport, TransportError, type TransportErrorCode, type WebhookTransport } from './transport'

// Delivery worker (task #105). At-least-once: a delivery row is leased (locked_until), sent, then settled.
// Retries back off from 1 minute to 24 hours (8 attempts over ~1.7 days, ±10 % jitter). Any 2xx is success;
// redirects are not followed. Address-policy failures are permanent (no retry).

/** Delay before attempt n+1, indexed by attempts already made (attempt 1 is immediate). */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 5 * 3600_000, 10 * 3600_000, 24 * 3600_000] as const
const LEASE_MS = WEBHOOK_LIMITS.timeoutMs + 30_000
const PERMANENT: ReadonlySet<TransportErrorCode> = new Set(['invalid_url', 'https_required', 'blocked_address'])
const USER_AGENT = 'Quillsign-Webhooks/1'

// Transport per Deps (tests may inject one); the default enforces the SSRF policy from config.
const transports = new WeakMap<object, WebhookTransport>()

export function setWebhookTransport(deps: Deps, transport: WebhookTransport | null): void {
  if (transport) transports.set(deps, transport)
  else transports.delete(deps)
}

function transportFor(deps: Deps): WebhookTransport {
  let t = transports.get(deps)
  if (!t) {
    t = createHttpTransport({ requireHttps: deps.config.mode === 'cloud', allowPrivate: deps.config.webhooksAllowPrivate })
    transports.set(deps, t)
  }
  return t
}

function retryDelay(attemptsMade: number): number {
  const base = RETRY_DELAYS_MS[Math.min(attemptsMade - 1, RETRY_DELAYS_MS.length - 1)]!
  return Math.round(base * (0.9 + Math.random() * 0.2))
}

/** Lease a delivery for one attempt (returns the lease's lockedUntil); null when another worker holds it or it is settled. */
async function lease(deps: Deps, id: string, now: Date, opts: { requireDue: boolean }): Promise<Date | null> {
  const lockedUntil = new Date(now.getTime() + LEASE_MS)
  const claimed = await deps.db
    .update(webhookDeliveries)
    .set({ lockedUntil })
    .where(
      and(
        eq(webhookDeliveries.id, id),
        eq(webhookDeliveries.status, 'pending'),
        or(isNull(webhookDeliveries.lockedUntil), lt(webhookDeliveries.lockedUntil, now)),
        opts.requireDue ? lte(webhookDeliveries.nextAttemptAt, now) : undefined,
      ),
    )
    .returning({ id: webhookDeliveries.id })
  return claimed.length === 1 ? lockedUntil : null
}

/**
 * Lease and send one attempt of a pending delivery, then record the outcome. Returns false when the
 * delivery was not attempted (not pending, or leased by someone else).
 */
export async function attemptDelivery(deps: Deps, deliveryId: string, opts: { requireDue?: boolean } = {}): Promise<boolean> {
  const now = deps.clock()
  const leasedUntil = await lease(deps, deliveryId, now, { requireDue: opts.requireDue ?? false })
  if (!leasedUntil) return false

  const [row] = await deps.db
    .select({ delivery: webhookDeliveries, endpoint: webhookEndpoints, event: webhookEvents })
    .from(webhookDeliveries)
    .innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookDeliveries.endpointId))
    .innerJoin(webhookEvents, eq(webhookEvents.id, webhookDeliveries.eventId))
    .where(eq(webhookDeliveries.id, deliveryId))
    .limit(1)
  if (!row) return false
  const { delivery, endpoint, event } = row
  const isTest = event.type === 'webhook.test'
  const attempts = delivery.attempts + 1

  const settle = async (patch: Partial<typeof webhookDeliveries.$inferSelect>) => {
    await deps.db
      .update(webhookDeliveries)
      .set({ lockedUntil: null, updatedAt: deps.clock(), ...patch })
      // Only while our lease holds: a worker whose lease expired must not overwrite the next worker's outcome.
      .where(and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.lockedUntil, leasedUntil)))
  }

  // Preconditions that make sending pointless: settle without contacting the endpoint.
  if (!endpoint.enabled && !isTest) {
    await settle({ status: 'failed', nextAttemptAt: null, error: 'endpoint_disabled' })
    return true
  }
  const ent = await entitlementsFor(deps, endpoint.workspaceId)
  if (!ent.has('webhooks')) {
    await settle({ status: 'failed', nextAttemptAt: null, error: 'feature_locked' })
    return true
  }

  let secret: string
  try {
    secret = openWebhookSecret(deps, endpoint)
  } catch {
    // Sealed with a key this server no longer has: retrying cannot help until the secret is rotated.
    deps.log.warn('webhook secret cannot be opened with the configured keys; rotate it', { endpointId: endpoint.id })
    await settle({ attempts, lastAttemptAt: deps.clock(), status: 'failed', nextAttemptAt: null, error: 'secret_unreadable' })
    return true
  }

  const started = performance.now()
  let status: number | null = null
  let body: string | null = null
  let error: string | null = null
  let permanent = false
  try {
    const res = await transportFor(deps)({
      url: endpoint.url,
      body: event.body,
      timeoutMs: WEBHOOK_LIMITS.timeoutMs,
      headers: {
        'content-type': 'application/json',
        'user-agent': USER_AGENT,
        [WEBHOOK_SIGNATURE_HEADER.toLowerCase()]: signatureHeader(secret, event.body, deps.clock()),
        'quillsign-event-id': event.id,
        'quillsign-event-type': event.type,
        'quillsign-delivery-id': delivery.id,
        'quillsign-delivery-attempt': String(attempts),
      },
    })
    status = res.status
    body = res.body
    if (status < 200 || status > 299) error = `HTTP ${status}`
  } catch (err) {
    if (err instanceof TransportError) {
      error = err.code
      body = err.message
      permanent = PERMANENT.has(err.code)
    } else {
      deps.log.error('webhook transport failed', { deliveryId, err })
      error = 'internal_error'
    }
  }
  const durationMs = Math.round(performance.now() - started)
  const finished = deps.clock()
  const base = { attempts, lastAttemptAt: finished, responseStatus: status, responseBody: body?.slice(0, 2048) ?? null, durationMs }

  if (!error) {
    await settle({ ...base, status: 'succeeded', error: null, nextAttemptAt: null })
  } else if (permanent || isTest || attempts >= WEBHOOK_LIMITS.maxAttempts) {
    await settle({ ...base, status: 'failed', error, nextAttemptAt: null })
  } else {
    await settle({ ...base, status: 'pending', error, nextAttemptAt: new Date(finished.getTime() + retryDelay(attempts)) })
  }
  return true
}

/**
 * Send every due delivery (bounded batch). Endpoints are served in parallel (bounded), but each endpoint's
 * deliveries go one at a time in event order, so a receiver sees events in order unless a retry intervenes.
 * Returns how many attempts were made.
 */
export async function runDueDeliveries(deps: Deps, opts: { limit?: number; concurrency?: number } = {}): Promise<number> {
  const now = deps.clock()
  const due = await deps.db
    .select({ id: webhookDeliveries.id, endpointId: webhookDeliveries.endpointId })
    .from(webhookDeliveries)
    .innerJoin(webhookEvents, eq(webhookEvents.id, webhookDeliveries.eventId))
    .where(
      and(
        eq(webhookDeliveries.status, 'pending'),
        lte(webhookDeliveries.nextAttemptAt, now),
        or(isNull(webhookDeliveries.lockedUntil), lt(webhookDeliveries.lockedUntil, now)),
      ),
    )
    .orderBy(asc(webhookDeliveries.nextAttemptAt), asc(webhookEvents.occurredAt), asc(webhookEvents.auditSeq), asc(webhookDeliveries.createdAt))
    .limit(opts.limit ?? 100)
  const perEndpoint = new Map<string, string[]>()
  for (const d of due) perEndpoint.set(d.endpointId, [...(perEndpoint.get(d.endpointId) ?? []), d.id])
  const queues = [...perEndpoint.values()]
  let made = 0
  const worker = async () => {
    for (let q = queues.shift(); q; q = queues.shift()) {
      for (const id of q) {
        try {
          if (await attemptDelivery(deps, id, { requireDue: true })) made++
        } catch (err) {
          deps.log.error('webhook delivery failed', { deliveryId: id, err })
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 8, queues.length) }, worker))
  return made
}
