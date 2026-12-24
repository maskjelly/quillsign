import { GENESIS_HASH, hashAuditEvent, newId, verifyChain, type AuditEvent, type AuditEventType, type AuditTrail, type ActorType, type ChainCheck, type JsonValue } from '@quillsign/core'
import { and, asc, desc, eq, lte } from 'drizzle-orm'
import type { Context } from 'hono'
import type { AppEnv, AuthContext, Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { auditEvents, auditHeads } from './schema'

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

/** A chain head: seq = number of events (= last seq), hash = last event hash. */
export interface ChainHead { seq: number; hash: string }

/** The recorded head moved between our read and our write: a concurrent writer won. runInTx retries. */
class AuditHeadMoved extends Error {
  override name = 'AuditHeadMoved'
}

/**
 * Append one event to the envelope's chain and advance the recorded head (audit_heads) in the same transaction.
 * The next seq comes from the recorded head, never from the surviving rows, so a lost tail stays a visible gap
 * instead of being silently re-filled. The unique (envelope_id, seq) index, the head's primary key and the
 * compare-and-set on the head make a racing writer fail (and retry) instead of forking the chain.
 */
export async function recordEvent(deps: Pick<Deps, 'clock'>, tx: Db | Tx, input: RecordEventInput): Promise<AuditRow> {
  const [recorded] = await tx
    .select({ seq: auditHeads.seq, hash: auditHeads.hash })
    .from(auditHeads)
    .where(eq(auditHeads.envelopeId, input.envelopeId))
    .limit(1)
  // Data written before audit_heads existed (build phase, no migrations) is anchored at its current tail once.
  const head = recorded ?? (await storedTail(tx, input.envelopeId))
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
  if (recorded) {
    const moved = await tx
      .update(auditHeads)
      .set({ seq, hash, updatedAt: createdAt })
      .where(and(eq(auditHeads.envelopeId, input.envelopeId), eq(auditHeads.seq, recorded.seq), eq(auditHeads.hash, recorded.hash)))
      .returning({ seq: auditHeads.seq })
    if (moved.length === 0) throw new AuditHeadMoved(`audit head of ${input.envelopeId} moved during append`)
  } else {
    await tx.insert(auditHeads).values({ envelopeId: input.envelopeId, seq, hash, updatedAt: createdAt })
  }
  return row
}

async function storedTail(tx: Db | Tx, envelopeId: string): Promise<ChainHead | undefined> {
  const [tail] = await tx
    .select({ seq: auditEvents.seq, hash: auditEvents.hash })
    .from(auditEvents)
    .where(eq(auditEvents.envelopeId, envelopeId))
    .orderBy(desc(auditEvents.seq))
    .limit(1)
  return tail
}

type Retry = 'seq_clash' | 'busy' | null

function retryKind(err: unknown): Retry {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const msg = e instanceof Error ? e.message : String(e)
    const code = String((e as { code?: unknown }).code ?? '')
    if (e instanceof AuditHeadMoved || /UNIQUE constraint failed: audit_(events|heads)/i.test(msg)) return 'seq_clash'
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

/**
 * Chain verification against the recorded head (task #87). `consistent`: the stored rows hash-chain 1..n
 * (catches edits, deleted or reordered middle events). `complete`: they end exactly at the independently
 * recorded head (catches a lost tail, which a consistent prefix cannot reveal). `valid` = both.
 * brokenAtSeq: first bad seq; for an incomplete history, the first missing seq (or the unmatched tail).
 */
export interface VerifiedChain extends ChainCheck {
  consistent: boolean
  complete: boolean
  /** The recorded head, or null when none exists (only an empty history is then provably complete). */
  recordedHead: ChainHead | null
}

export type VerifiedAuditTrail = AuditTrail & { chain: VerifiedChain }

export function checkAgainstHead(check: ChainCheck, events: AuditEvent[], head: ChainHead | null): VerifiedChain {
  const count = events.length
  const complete = head ? count === head.seq && events.at(-1)?.hash === head.hash : count === 0
  let brokenAtSeq = check.brokenAtSeq
  if (check.valid && !complete) brokenAtSeq = head && count < head.seq ? count + 1 : Math.max(count, 1)
  return { valid: check.valid && complete, consistent: check.valid, complete, brokenAtSeq, headHash: check.headHash, recordedHead: head }
}

/**
 * The full trail with a fresh verification against the recorded head (AuditTrail, §11). The head is read first
 * and events are bounded by it, so a write committing in between cannot look like tampering.
 */
export async function auditTrail(db: Db | Tx, envelopeId: string): Promise<VerifiedAuditTrail> {
  const [recorded] = await db.select({ seq: auditHeads.seq, hash: auditHeads.hash }).from(auditHeads).where(eq(auditHeads.envelopeId, envelopeId)).limit(1)
  const head = recorded ?? null
  const scope = head ? and(eq(auditEvents.envelopeId, envelopeId), lte(auditEvents.seq, head.seq)) : eq(auditEvents.envelopeId, envelopeId)
  const events = (await db.select().from(auditEvents).where(scope).orderBy(asc(auditEvents.seq))).map(toAuditEvent)
  const chain = checkAgainstHead(await verifyChain(envelopeId, events), events, head)
  return { envelopeId, events, chain }
}

/** Raised instead of certifying an envelope whose audit history does not verify. */
export class AuditIntegrityError extends Error {
  override name = 'AuditIntegrityError'
  readonly envelopeId: string
  readonly chain: VerifiedChain
  constructor(envelopeId: string, chain: VerifiedChain) {
    const what = chain.consistent ? 'is incomplete' : 'does not hash-chain'
    super(`Audit history of envelope ${envelopeId} ${what} (event #${chain.brokenAtSeq}); refusing to certify.`)
    this.envelopeId = envelopeId
    this.chain = chain
  }
}

/**
 * The events to put on a certificate: only a history that is both consistent and complete up to the recorded
 * head. Its last hash is therefore the recorded head hash the certificate prints. Throws AuditIntegrityError.
 */
export async function certifiedEvents(db: Db | Tx, envelopeId: string): Promise<AuditEvent[]> {
  const { events, chain } = await auditTrail(db, envelopeId)
  if (!chain.valid) throw new AuditIntegrityError(envelopeId, chain)
  return events
}
