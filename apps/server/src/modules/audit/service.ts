import { GENESIS_HASH, hashAuditEvent, newId, verifyChain, type AuditEvent, type AuditEventType, type AuditTrail, type ActorType, type JsonValue } from '@quillsign/core'
import { asc, desc, eq } from 'drizzle-orm'
import type { Context } from 'hono'
import type { AppEnv, AuthContext, Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { auditEvents } from './schema'

// Audit trail service (docs/ARCHITECTURE.md §7, decisions arch:audit-hash, product:audit-events).
// Append-only, hash-chained per envelope. recordEvent must run inside the transaction of the state change
// it describes; runInTx retries the whole transaction when a concurrent writer took the same seq.

export interface Actor { type: ActorType; id: string | null; label: string }

/** Who did it and from where. Request-bound events carry ip + user agent; jobs pass nulls. */
export interface RequestMeta { ip: string | null; userAgent: string | null }

export const NO_REQUEST: RequestMeta = { ip: null, userAgent: null }
export const SYSTEM_ACTOR: Actor = { type: 'system', id: null, label: 'Quillsign' }

export function requestMeta(c: Context<AppEnv>): RequestMeta {
  const ua = c.req.header('user-agent')
  return { ip: c.get('clientIp') ?? null, userAgent: ua ? ua.slice(0, 512) : null }
}

export function userActor(auth: Pick<AuthContext, 'userId' | 'name' | 'email' | 'apiKeyId'>): Actor {
  return auth.apiKeyId
    ? { type: 'api_key', id: auth.apiKeyId, label: `${auth.name} <${auth.email}> (API key)` }
    : { type: 'user', id: auth.userId, label: `${auth.name} <${auth.email}>` }
}

export function recipientActor(r: { id: string; name: string; email: string }): Actor {
  return { type: 'recipient', id: r.id, label: `${r.name} <${r.email}>` }
}

export interface RecordEventInput {
  envelopeId: string
  type: AuditEventType
  actor: Actor
  meta: RequestMeta
  data?: Record<string, JsonValue>
}

export type AuditRow = typeof auditEvents.$inferSelect

/**
 * Append one event to the envelope's chain: reads the head (seq, hash), writes seq+1.
 * The unique (envelope_id, seq) index makes a racing writer fail instead of forking the chain.
 */
export async function recordEvent(deps: Pick<Deps, 'clock'>, tx: Db | Tx, input: RecordEventInput): Promise<AuditRow> {
  const [head] = await tx
    .select({ seq: auditEvents.seq, hash: auditEvents.hash })
    .from(auditEvents)
    .where(eq(auditEvents.envelopeId, input.envelopeId))
    .orderBy(desc(auditEvents.seq))
    .limit(1)
  const seq = (head?.seq ?? 0) + 1
  const prevHash = head?.hash ?? GENESIS_HASH
  const createdAt = deps.clock()
  const data = input.data ?? {}
  const hash = await hashAuditEvent(prevHash, {
    envelopeId: input.envelopeId,
    seq,
    type: input.type,
    actorType: input.actor.type,
    actorId: input.actor.id,
    actorLabel: input.actor.label,
    ip: input.meta.ip,
    userAgent: input.meta.userAgent,
    data,
    createdAt: createdAt.toISOString(),
  })
  const row: AuditRow = {
    id: newId('evt'),
    envelopeId: input.envelopeId,
    seq,
    type: input.type,
    actorType: input.actor.type,
    actorId: input.actor.id,
    actorLabel: input.actor.label,
    ip: input.meta.ip,
    userAgent: input.meta.userAgent,
    data,
    createdAt,
    prevHash,
    hash,
  }
  await tx.insert(auditEvents).values(row)
  return row
}

type Retry = 'seq_clash' | 'busy' | null

function retryKind(err: unknown): Retry {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const msg = e instanceof Error ? e.message : String(e)
    const code = String((e as { code?: unknown }).code ?? '')
    if (/UNIQUE constraint failed: audit_events/i.test(msg)) return 'seq_clash'
    if (/SQLITE_BUSY|database is locked/i.test(`${code} ${msg}`)) return 'busy'
  }
  return null
}

// One write transaction at a time per database handle in this process. SQLite allows a single writer anyway,
// and libsql's pooled connections do not inherit PRAGMA busy_timeout, so concurrent BEGINs would fail fast
// with SQLITE_BUSY instead of waiting. Never call runInTx from inside a runInTx callback (it would deadlock).
const writeQueues = new WeakMap<object, Promise<unknown>>()

function serialized<T>(key: object, fn: () => Promise<T>): Promise<T> {
  const run = (writeQueues.get(key) ?? Promise.resolve()).then(fn, fn)
  writeQueues.set(key, run.catch(() => undefined))
  return run
}

/**
 * db.transaction, serialized per process, retried when the audit chain head moved underneath us (unique seq
 * clash, up to 3 attempts) or SQLite reported a lock held by another process/module (busy, with backoff).
 * The callback must be safe to re-run: do side effects such as mail after it returns.
 */
export async function runInTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let clashes = 0
  for (let attempt = 1; ; attempt++) {
    try {
      return await serialized(db, () => db.transaction(fn))
    } catch (err) {
      const kind = retryKind(err)
      if (kind === 'seq_clash' && ++clashes < 3) continue
      if (kind === 'busy' && attempt < 25) {
        await new Promise((r) => setTimeout(r, Math.min(200, 5 * attempt) + Math.random() * 10))
        continue
      }
      throw err
    }
  }
}

export function toAuditEvent(row: AuditRow): AuditEvent {
  return {
    id: row.id,
    seq: row.seq,
    type: row.type,
    actor: { type: row.actorType, id: row.actorId, label: row.actorLabel },
    ip: row.ip,
    userAgent: row.userAgent,
    data: row.data,
    createdAt: row.createdAt.toISOString(),
    prevHash: row.prevHash,
    hash: row.hash,
  }
}

export async function listEvents(db: Db | Tx, envelopeId: string): Promise<AuditEvent[]> {
  const rows = await db.select().from(auditEvents).where(eq(auditEvents.envelopeId, envelopeId)).orderBy(asc(auditEvents.seq))
  return rows.map(toAuditEvent)
}

/** The full trail with a fresh chain verification (AuditTrail, §11). */
export async function auditTrail(db: Db | Tx, envelopeId: string): Promise<AuditTrail> {
  const events = await listEvents(db, envelopeId)
  const chain = await verifyChain(envelopeId, events)
  return { envelopeId, events, chain }
}
