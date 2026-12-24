import { timingSafeEqual } from 'node:crypto'
import { and, eq, gt, isNotNull, lte, sql } from 'drizzle-orm'
import type { Db } from '../../platform/db'
import { signRelayPairs as pairs } from './schema'
import {
  newPairId,
  newReadToken,
  RELAY_MAX_PAIRS,
  RELAY_MAX_PAIRS_PER_IP,
  RELAY_MAX_TOTAL_BYTES,
  RELAY_TTL_MS,
  sha256,
  type AdmitResult,
  type CreateResult,
  type PutResult,
  type RelayBackend,
  type RelayLimits,
  type TakeResult,
} from './store'

// Shared relay store for multi-instance deployments (STATE_STORE=db, default on Vercel): the phone's PUT and the
// desktop's GET may land on different instances, so pairs live in sign_relay_pairs. Same guarantees as the
// in-memory RelayStore (tasks #242–#244):
//  - TTL: a pair is live until expires_at; expired rows are swept lazily (every create, and on access).
//  - Caps: live pairs overall and per IP, checked inside the INSERT itself; resident ciphertext bytes overall
//    (SUM over live rows), checked inside the upload's UPDATE. A single SQLite write statement holds the write
//    lock from its first read, so two instances cannot both pass a cap.
//  - One upload: the UPDATE only matches a row whose ciphertext is still NULL.
//  - Consume on read: DELETE … RETURNING hands the ciphertext to exactly one poll.
//  - Tokens: only SHA-256 of the write and read tokens is stored, compared in constant time; a wrong token reads as
//    missing. The IP is stored as its SHA-256.

const ipHash = (ip: string) => sha256(`sign-relay-ip:${ip}`).toString('hex')
const finite = (n: number) => (Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER)
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

export class DbRelayStore implements RelayBackend {
  private readonly limits: RelayLimits
  private readonly db: Db

  constructor(db: Db, limits: Partial<RelayLimits> = {}) {
    this.db = db
    this.limits = {
      maxPairs: RELAY_MAX_PAIRS,
      maxPairsPerIp: RELAY_MAX_PAIRS_PER_IP,
      maxTotalBytes: RELAY_MAX_TOTAL_BYTES,
      ttlMs: RELAY_TTL_MS,
      ...limits,
    }
  }

  async create(now: number, writeHash: Buffer, ip: string): Promise<CreateResult> {
    await this.sweep(now)
    const pairId = newPairId()
    const readToken = newReadToken()
    const expiresAt = now + this.limits.ttlMs
    const ih = ipHash(ip)
    // Conditional insert: one statement, so the caps hold across instances.
    const res = await this.db.run(sql`
      INSERT INTO sign_relay_pairs (id, write_token_hash, read_token_hash, ciphertext, bytes, ip_hash, created_at, expires_at)
      SELECT ${pairId}, ${writeHash}, ${sha256(readToken)}, NULL, 0, ${ih}, ${now}, ${expiresAt}
      WHERE (SELECT COUNT(*) FROM sign_relay_pairs WHERE expires_at > ${now}) < ${finite(this.limits.maxPairs)}
        AND (SELECT COUNT(*) FROM sign_relay_pairs WHERE ip_hash = ${ih} AND expires_at > ${now}) < ${finite(this.limits.maxPairsPerIp)}`)
    if (res.rowsAffected === 1) return { status: 'ok', pairId, readToken, expiresAt }
    const [row] = await this.db
      .select({ n: sql<number>`COUNT(*)` })
      .from(pairs)
      .where(gt(pairs.expiresAt, now))
    return (row?.n ?? 0) >= this.limits.maxPairs ? { status: 'full' } : { status: 'ip_limit' }
  }

  async admit(pairId: string, writeToken: string, now: number): Promise<AdmitResult> {
    const p = await this.live(pairId, now)
    if (!p || !same(sha256(writeToken), p.writeTokenHash)) return 'missing'
    return p.ready ? 'taken' : 'ok'
  }

  async hasRoom(n: number, now: number): Promise<boolean> {
    return (await this.liveBytes(now)) + n <= this.limits.maxTotalBytes
  }

  async put(pairId: string, writeToken: string, ciphertext: Uint8Array, now: number): Promise<PutResult> {
    const a = await this.admit(pairId, writeToken, now)
    if (a !== 'ok') return a
    const bytes = ciphertext.length
    // Upload once, while live, within the byte budget: all checked by the UPDATE itself.
    const res = await this.db.run(sql`
      UPDATE sign_relay_pairs SET ciphertext = ${Buffer.from(ciphertext)}, bytes = ${bytes}
      WHERE id = ${pairId} AND ciphertext IS NULL AND expires_at > ${now}
        AND (SELECT COALESCE(SUM(bytes), 0) FROM sign_relay_pairs WHERE expires_at > ${now}) + ${bytes} <= ${finite(this.limits.maxTotalBytes)}`)
    if (res.rowsAffected === 1) return 'ok'
    // Lost a race (another upload, expiry) or the budget is spent.
    const again = await this.admit(pairId, writeToken, now)
    return again === 'ok' ? 'full' : again
  }

  async take(pairId: string, readToken: string, now: number): Promise<TakeResult> {
    const p = await this.live(pairId, now)
    if (!p || !same(sha256(readToken), p.readTokenHash)) return { status: 'missing' }
    if (!p.ready) return { status: 'pending' }
    // Consume atomically: of concurrent polls, exactly one gets the row back.
    const [row] = await this.db
      .delete(pairs)
      .where(and(eq(pairs.id, pairId), isNotNull(pairs.ciphertext), gt(pairs.expiresAt, now)))
      .returning({ ciphertext: pairs.ciphertext })
    if (!row?.ciphertext) return { status: 'missing' }
    return { status: 'ready', ciphertext: new Uint8Array(row.ciphertext) }
  }

  async sweep(now: number): Promise<void> {
    await this.db.delete(pairs).where(lte(pairs.expiresAt, now))
  }

  /** Live pairs (expired rows are not counted, whether or not swept yet). */
  async size(now: number): Promise<number> {
    const [row] = await this.db.select({ n: sql<number>`COUNT(*)` }).from(pairs).where(gt(pairs.expiresAt, now))
    return row?.n ?? 0
  }

  /** Resident ciphertext bytes across live pairs. */
  async liveBytes(now: number): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`COALESCE(SUM(${pairs.bytes}), 0)` })
      .from(pairs)
      .where(gt(pairs.expiresAt, now))
    return Number(row?.n ?? 0)
  }

  /** The pair without its ciphertext, or null; an expired pair is deleted on sight. */
  private async live(pairId: string, now: number) {
    const [p] = await this.db
      .select({
        writeTokenHash: pairs.writeTokenHash,
        readTokenHash: pairs.readTokenHash,
        expiresAt: pairs.expiresAt,
        ready: sql<number>`${pairs.ciphertext} IS NOT NULL`,
      })
      .from(pairs)
      .where(eq(pairs.id, pairId))
    if (!p) return null
    if (p.expiresAt <= now) {
      await this.db.delete(pairs).where(and(eq(pairs.id, pairId), lte(pairs.expiresAt, now)))
      return null
    }
    return { ...p, ready: Boolean(p.ready) }
  }
}

