import { X509Certificate, randomBytes } from 'node:crypto'
import { newId, type OrgAuditSink } from '@quillsign/core'
import { AppError, SsrfError, checkUrlPolicy, notFound, validationFailed, type Deps } from '@quillsign/server/plugin-api'
import { and, count, eq, gt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { orgAuditEvents, orgAuditHeads, orgAuditSinks } from '../schema'
import type { SinkRow } from './deliver'
import { openSinkSecret, sealSinkSecret } from './secrets'

// SIEM sink configuration (task #101). Secrets (signing secret, auth header value, CA) are write-only in the API;
// the signing secret and auth header value are sealed at rest with the instance key (task #188, ./secrets.ts).

export const MAX_SINKS_PER_WORKSPACE = 5
const SECRET_PREFIX = 'qsaudit_'
/** Hop-by-hop or transport headers a sink must not override. */
const FORBIDDEN_HEADERS = new Set([
  'host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'user-agent', 'cookie',
  'quillsign-signature', 'quillsign-delivery', 'quillsign-sink', 'expect', 'te', 'upgrade', 'keep-alive', 'proxy-authorization',
])
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/
const HOSTNAME_RE = /^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$|^\[?[0-9A-Fa-f:.]+\]?$/

export function newSinkSecret(): string {
  return SECRET_PREFIX + randomBytes(32).toString('base64url')
}

const name = z.string().trim().min(1, 'Give the destination a name.').max(80)
const headerValue = z.string().max(4096).refine((v) => !/[\r\n\0]/.test(v), 'Header values cannot contain line breaks.')

const base = {
  name,
  enabled: z.boolean().optional(),
  url: z.string().trim().max(2048).optional(),
  format: z.enum(['json', 'ndjson']).optional(),
  authHeaderName: z.string().trim().max(64).nullable().optional(),
  authHeaderValue: headerValue.nullable().optional(),
  host: z.string().trim().max(253).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  caCert: z.string().max(64 * 1024).nullable().optional(),
}

export const createSinkSchema = z
  .object({ ...base, kind: z.enum(['https', 'syslog']), startFrom: z.enum(['now', 'beginning']).optional() })
  .strict()
export const updateSinkSchema = z.object({ ...base, name: name.optional() }).strict()

type SinkPatch = z.output<typeof updateSinkSchema>

function fieldError(path: string, message: string): never {
  throw validationFailed([{ path, message }], message)
}

/** Validate and normalise the kind-specific fields of a sink (after merging a patch onto the row). */
function checkSinkFields(kind: 'https' | 'syslog', f: SinkPatch) {
  if (kind === 'https') {
    if (!f.url) fieldError('url', 'Enter the https URL of your collector.')
    try {
      checkUrlPolicy(f.url, { requireHttps: true })
    } catch (err) {
      if (err instanceof SsrfError) fieldError('url', err.message.replace('Webhook URLs', 'Collector URLs'))
      throw err
    }
    const hn = f.authHeaderName ?? null
    if (hn !== null) {
      if (!HEADER_NAME_RE.test(hn)) fieldError('authHeaderName', 'Enter a valid header name, e.g. Authorization.')
      if (FORBIDDEN_HEADERS.has(hn.toLowerCase())) fieldError('authHeaderName', `The ${hn} header is set by Quillsign.`)
    }
    if ((f.authHeaderValue ?? null) !== null && hn === null) fieldError('authHeaderName', 'Name the header the value belongs to.')
  } else {
    if (!f.host || !HOSTNAME_RE.test(f.host)) fieldError('host', 'Enter the host name of your syslog collector.')
    if (f.caCert) {
      try {
        new X509Certificate(f.caCert)
      } catch {
        fieldError('caCert', 'The CA certificate must be PEM (-----BEGIN CERTIFICATE-----).')
      }
    }
  }
}

async function headSeq(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<number> {
  const [head] = await deps.db.select({ seq: orgAuditHeads.seq }).from(orgAuditHeads).where(eq(orgAuditHeads.workspaceId, workspaceId)).limit(1)
  return head?.seq ?? 0
}

/** First characters of the signing secret, to tell secrets apart (null when it cannot be opened). */
function secretPrefixOf(deps: Pick<Deps, 'secrets'>, row: SinkRow): string | null {
  if (!row.secret) return null
  try {
    return openSinkSecret(deps.secrets, row, 'secret')!.slice(0, SECRET_PREFIX.length + 4)
  } catch {
    return null
  }
}

export async function toSinkView(deps: Pick<Deps, 'db' | 'secrets'>, row: SinkRow): Promise<OrgAuditSink> {
  const [pending] = await deps.db
    .select({ n: count() })
    .from(orgAuditEvents)
    .where(and(eq(orgAuditEvents.workspaceId, row.workspaceId), gt(orgAuditEvents.seq, row.cursorSeq)))
  const https = row.kind === 'https'
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    enabled: row.enabled,
    url: https ? row.url : null,
    format: https ? (row.format ?? 'json') : null,
    authHeaderName: https ? row.authHeaderName : null,
    hasAuthHeaderValue: https && !!row.authHeaderValue,
    secretPrefix: https ? secretPrefixOf(deps, row) : null,
    host: https ? null : row.host,
    port: https ? null : row.port,
    hasCaCert: !https && !!row.caCert,
    cursorSeq: row.cursorSeq,
    pendingCount: pending?.n ?? 0,
    lastDeliveredAt: row.lastDeliveredAt?.toISOString() ?? null,
    lastError: row.lastError,
    lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
    consecutiveFailures: row.consecutiveFailures,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function listSinks(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<SinkRow[]> {
  return deps.db.select().from(orgAuditSinks).where(eq(orgAuditSinks.workspaceId, workspaceId)).orderBy(orgAuditSinks.createdAt)
}

export async function getSink(deps: Pick<Deps, 'db'>, workspaceId: string, id: string): Promise<SinkRow> {
  const [row] = await deps.db
    .select()
    .from(orgAuditSinks)
    .where(and(eq(orgAuditSinks.id, id), eq(orgAuditSinks.workspaceId, workspaceId)))
    .limit(1)
  if (!row) throw notFound('Destination not found.')
  return row
}

export async function createSink(
  deps: Pick<Deps, 'db' | 'clock' | 'secrets'>,
  input: { workspaceId: string; userId: string; body: z.output<typeof createSinkSchema> },
): Promise<{ row: SinkRow; secret: string | null }> {
  const { body } = input
  const [n] = await deps.db.select({ n: count() }).from(orgAuditSinks).where(eq(orgAuditSinks.workspaceId, input.workspaceId))
  if ((n?.n ?? 0) >= MAX_SINKS_PER_WORKSPACE) {
    throw new AppError('conflict', `A workspace can stream to at most ${MAX_SINKS_PER_WORKSPACE} destinations. Delete one first.`)
  }
  checkSinkFields(body.kind, body)
  const https = body.kind === 'https'
  const secret = https ? newSinkSecret() : null
  const now = deps.clock()
  const id = newId('oas')
  const row: SinkRow = {
    id,
    workspaceId: input.workspaceId,
    name: body.name,
    kind: body.kind,
    enabled: body.enabled ?? true,
    url: https ? body.url! : null,
    format: https ? (body.format ?? 'json') : null,
    secret: sealSinkSecret(deps.secrets, id, 'secret', secret),
    authHeaderName: https ? (body.authHeaderName ?? null) : null,
    authHeaderValue: sealSinkSecret(deps.secrets, id, 'authHeaderValue', https ? (body.authHeaderValue ?? null) : null),
    host: https ? null : body.host!.replace(/^\[(.*)\]$/, '$1'),
    port: https ? null : (body.port ?? 6514),
    caCert: https ? null : (body.caCert ?? null),
    cursorSeq: body.startFrom === 'beginning' ? 0 : await headSeq(deps, input.workspaceId),
    consecutiveFailures: 0,
    nextAttemptAt: null,
    leaseUntil: null,
    lastDeliveredAt: null,
    lastError: null,
    lastErrorAt: null,
    createdBy: input.userId,
    createdAt: now,
    updatedAt: now,
  }
  await deps.db.insert(orgAuditSinks).values(row)
  return { row, secret }
}

export async function updateSink(deps: Pick<Deps, 'db' | 'clock' | 'secrets'>, row: SinkRow, patch: SinkPatch): Promise<SinkRow> {
  if (patch.url !== undefined && row.kind !== 'https') fieldError('url', 'Only https destinations have a URL.')
  if (patch.host !== undefined && row.kind !== 'syslog') fieldError('host', 'Only syslog destinations have a host.')
  const merged: SinkPatch = {
    url: patch.url ?? row.url ?? undefined,
    authHeaderName: patch.authHeaderName === undefined ? row.authHeaderName : patch.authHeaderName,
    // Renaming the header without a new value keeps the stored value; clearing the name clears both.
    authHeaderValue: patch.authHeaderValue === undefined ? row.authHeaderValue : patch.authHeaderValue,
    host: patch.host ?? row.host ?? undefined,
    caCert: patch.caCert === undefined ? row.caCert : patch.caCert,
  }
  if (merged.authHeaderName === null) merged.authHeaderValue = null
  // A stored credential belongs to the collector it was entered for (task #214): pointing the destination elsewhere
  // drops it unless a new value comes with the same request, so it can never be forwarded to a new host unseen.
  // (The signing secret is only ever sent as an HMAC, never itself, so it is kept.)
  const destinationChanged = row.kind === 'https' && patch.url !== undefined && patch.url !== row.url
  if (destinationChanged && patch.authHeaderValue === undefined) merged.authHeaderValue = null
  checkSinkFields(row.kind, merged)
  const set: Partial<SinkRow> = {
    name: patch.name ?? row.name,
    enabled: patch.enabled ?? row.enabled,
    updatedAt: deps.clock(),
  }
  if (row.kind === 'https') {
    set.url = merged.url!
    set.format = patch.format ?? row.format
    set.authHeaderName = merged.authHeaderName ?? null
    // Only a new value is sealed; an unchanged one is already stored as it should be (sealed, or legacy plaintext until migrated).
    set.authHeaderValue =
      patch.authHeaderValue === undefined || merged.authHeaderValue === null
        ? (merged.authHeaderValue ?? null)
        : sealSinkSecret(deps.secrets, row.id, 'authHeaderValue', merged.authHeaderValue ?? null)
  } else {
    set.host = merged.host!.replace(/^\[(.*)\]$/, '$1')
    set.port = patch.port ?? row.port
    set.caCert = merged.caCert ?? null
  }
  // Changing where events go (or re-enabling) retries right away.
  if (patch.url !== undefined || patch.host !== undefined || patch.port !== undefined || (patch.enabled && !row.enabled)) {
    set.nextAttemptAt = null
    set.consecutiveFailures = 0
  }
  const [updated] = await deps.db.update(orgAuditSinks).set(set).where(eq(orgAuditSinks.id, row.id)).returning()
  return updated!
}

export async function rotateSinkSecret(deps: Pick<Deps, 'db' | 'clock' | 'secrets'>, row: SinkRow): Promise<{ row: SinkRow; secret: string }> {
  if (row.kind !== 'https') throw new AppError('invalid_state', 'Only https destinations have a signing secret.')
  const secret = newSinkSecret()
  const [updated] = await deps.db
    .update(orgAuditSinks)
    .set({ secret: sealSinkSecret(deps.secrets, row.id, 'secret', secret), updatedAt: deps.clock() })
    .where(eq(orgAuditSinks.id, row.id))
    .returning()
  return { row: updated!, secret }
}

export async function deleteSink(deps: Pick<Deps, 'db'>, row: SinkRow): Promise<void> {
  await deps.db.delete(orgAuditSinks).where(eq(orgAuditSinks.id, row.id))
}

/** Sink delivery bookkeeping used by the dispatcher. */
export const sinkState = {
  /** Claim a sink for delivery until `until`; false when another worker holds it. */
  async claim(deps: Pick<Deps, 'db'>, id: string, now: Date, until: Date): Promise<SinkRow | null> {
    const [row] = await deps.db
      .update(orgAuditSinks)
      .set({ leaseUntil: until })
      .where(and(eq(orgAuditSinks.id, id), sql`(${orgAuditSinks.leaseUntil} IS NULL OR ${orgAuditSinks.leaseUntil} <= ${now.getTime()})`))
      .returning()
    return row ?? null
  },
  async release(deps: Pick<Deps, 'db'>, id: string): Promise<void> {
    await deps.db.update(orgAuditSinks).set({ leaseUntil: null }).where(eq(orgAuditSinks.id, id))
  },
}
