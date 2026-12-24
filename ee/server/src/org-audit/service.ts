import { GENESIS_HASH, canonicalJson, newId, sha256Hex, type OrgAuditChainStatus, type OrgAuditEvent } from '@quillsign/core'
import { ORG_EVENT_TYPE_RE, entitlementsFor, memberships, users, type Deps, type OrgEvent } from '@quillsign/server/plugin-api'
import { and, asc, eq } from 'drizzle-orm'
import { orgAuditEvents, orgAuditHeads } from './schema'

// Organization audit log storage (task #101). Events are appended to a per-workspace hash chain:
//   hash = sha256Hex(prevHash + "\n" + canonicalJson(payload)), genesis prevHash = 64 zeros,
// payload = { workspaceId, seq, type, outcome, actor, target, data, ip, userAgent, occurredAt (ISO ms UTC) }.
// The same construction as the envelope trail (decision arch:audit-hash), so auditors can re-verify exports.

export type OrgAuditRow = typeof orgAuditEvents.$inferSelect
type DbDeps = Pick<Deps, 'db' | 'clock' | 'log'>

/** Most workspaces a user-level event (login) fans out to. */
export const MAX_FANOUT = 100
const MAX_DATA_BYTES = 8 * 1024
const MAX_LABEL = 320
const APPEND_ATTEMPTS = 6
const SECRET_KEY_RE = /(password|passwd|secret|token|authorization|cookie|private_?key)/i

/** Drop secrets defensively and cap the size; callers are told not to pass secrets, this is the backstop. */
export function sanitizeData(data: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!data) return {}
  const scrub = (v: unknown, depth: number): unknown => {
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'string') return v.slice(0, 2000)
      if (typeof v === 'number' && !Number.isFinite(v)) return null
      if (typeof v === 'bigint' || typeof v === 'function' || typeof v === 'symbol' || v === undefined) return null
      return v
    }
    if (depth > 4) return '[depth limit]'
    if (v instanceof Date) return v.toISOString()
    if (Array.isArray(v)) return v.slice(0, 50).map((x) => scrub(x, depth + 1))
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 50)) {
      if (x === undefined) continue
      out[k] = SECRET_KEY_RE.test(k) ? '[redacted]' : scrub(x, depth + 1)
    }
    return out
  }
  const clean = scrub(data, 0) as Record<string, unknown>
  const size = new TextEncoder().encode(JSON.stringify(clean)).byteLength
  return size > MAX_DATA_BYTES ? { truncated: true, originalBytes: size } : clean
}

function cap(s: string | null | undefined, n: number): string | null {
  return s == null ? null : s.slice(0, n)
}

/** The hashed payload of a stored row (keys and shapes are part of the export contract). */
export function hashPayload(row: Omit<OrgAuditRow, 'id' | 'prevHash' | 'hash'>) {
  return {
    workspaceId: row.workspaceId,
    seq: row.seq,
    type: row.type,
    outcome: row.outcome,
    actor: { type: row.actorType, userId: row.actorUserId, apiKeyId: row.actorApiKeyId, label: row.actorLabel },
    target: row.targetType && row.targetId ? { type: row.targetType, id: row.targetId, label: row.targetLabel } : null,
    data: row.data,
    ip: row.ip,
    userAgent: row.userAgent,
    occurredAt: row.occurredAt.toISOString(),
  }
}

export async function hashOrgEvent(prevHash: string, row: Omit<OrgAuditRow, 'id' | 'prevHash' | 'hash'>): Promise<string> {
  return sha256Hex(`${prevHash}\n${canonicalJson(hashPayload(row))}`)
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    const msg = String((e as { message?: unknown }).message ?? '')
    if (/UNIQUE constraint failed|unique constraint|duplicate key|SQLITE_BUSY|database is locked/i.test(msg)) return true
  }
  return false
}

/** Append one event to a workspace chain. Retries when a concurrent writer took the same seq. */
export async function appendOrgEvent(deps: DbDeps, workspaceId: string, event: OrgEvent): Promise<OrgAuditRow> {
  const base = {
    workspaceId,
    type: event.type,
    outcome: event.outcome ?? 'success',
    actorType: event.actor.type,
    actorUserId: event.actor.userId ?? null,
    actorApiKeyId: event.actor.apiKeyId ?? null,
    actorLabel: cap(event.actor.label, MAX_LABEL) || event.actor.type,
    targetType: event.target ? cap(event.target.type, 64) : null,
    targetId: event.target ? cap(event.target.id, 128) : null,
    targetLabel: event.target ? cap(event.target.label, MAX_LABEL) : null,
    data: sanitizeData(event.data),
    ip: cap(event.ip, 64),
    userAgent: cap(event.userAgent, 512),
    occurredAt: event.occurredAt,
  } satisfies Omit<OrgAuditRow, 'id' | 'seq' | 'prevHash' | 'hash'>

  let lastErr: unknown
  for (let attempt = 0; attempt < APPEND_ATTEMPTS; attempt++) {
    try {
      return await deps.db.transaction(async (tx) => {
        const [head] = await tx.select().from(orgAuditHeads).where(eq(orgAuditHeads.workspaceId, workspaceId)).limit(1)
        const seq = (head?.seq ?? 0) + 1
        const prevHash = head?.hash ?? GENESIS_HASH
        const unhashed = { ...base, seq }
        const row: OrgAuditRow = { id: newId('oae'), ...unhashed, prevHash, hash: await hashOrgEvent(prevHash, unhashed) }
        await tx.insert(orgAuditEvents).values(row)
        const now = deps.clock()
        if (head) {
          // A racing writer with the same seq already failed on the unique (workspace_id, seq) index above.
          await tx
            .update(orgAuditHeads)
            .set({ seq, hash: row.hash, updatedAt: now })
            .where(and(eq(orgAuditHeads.workspaceId, workspaceId), eq(orgAuditHeads.seq, head.seq)))
        } else {
          await tx.insert(orgAuditHeads).values({ workspaceId, seq, hash: row.hash, updatedAt: now })
        }
        return row
      })
    } catch (err) {
      lastErr = err
      if (!isUniqueViolation(err)) throw err
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * (attempt + 1)))
    }
  }
  throw lastErr
}

/**
 * Workspaces that receive an event: its own, or (user-level events) every workspace of the subject user,
 * who is subjectUserId, else the user with subjectEmail, else the acting user.
 */
export async function targetWorkspaces(deps: DbDeps, event: OrgEvent): Promise<{ workspaceIds: string[]; subjectUserId: string | null }> {
  if (event.workspaceId) return { workspaceIds: [event.workspaceId], subjectUserId: event.subjectUserId ?? null }
  let userId = event.subjectUserId ?? null
  if (!userId && event.subjectEmail) {
    const [u] = await deps.db.select({ id: users.id }).from(users).where(eq(users.email, event.subjectEmail.trim().toLowerCase())).limit(1)
    userId = u?.id ?? null
  }
  userId ??= event.actor.userId ?? null
  if (!userId) return { workspaceIds: [], subjectUserId: null }
  const rows = await deps.db
    .select({ workspaceId: memberships.workspaceId })
    .from(memberships)
    .where(eq(memberships.userId, userId))
    .orderBy(asc(memberships.createdAt))
    .limit(MAX_FANOUT)
  return { workspaceIds: rows.map((r) => r.workspaceId), subjectUserId: userId }
}

/**
 * deps.hooks.orgAudit for the commercial plugin. Stores the event in every target workspace that holds the
 * org_audit_log entitlement at event time; `onAppended` lets the SIEM dispatcher deliver promptly.
 */
export function createOrgAuditHook(deps: Deps, onAppended: (workspaceId: string) => void = () => {}) {
  return {
    async record(event: OrgEvent): Promise<void> {
      if (!ORG_EVENT_TYPE_RE.test(event.type) || event.type.length > 64) {
        deps.log.warn('org audit event with an invalid type ignored', { type: event.type })
        return
      }
      const { workspaceIds, subjectUserId: subject } = await targetWorkspaces(deps, event)
      for (const workspaceId of workspaceIds) {
        try {
          const ent = await entitlementsFor(deps, workspaceId)
          if (!ent.has('org_audit_log')) continue
          // A fanned-out user-level event names its subject as the target when the caller gave none.
          const target = event.target ?? (event.workspaceId === null && subject ? { type: 'user', id: subject, label: null } : null)
          await appendOrgEvent(deps, workspaceId, { ...event, target })
          onAppended(workspaceId)
        } catch (err) {
          deps.log.error('org audit append failed', { type: event.type, workspaceId, err })
        }
      }
    },
  }
}

export function toOrgAuditEvent(row: OrgAuditRow): OrgAuditEvent {
  return {
    id: row.id,
    seq: row.seq,
    type: row.type,
    outcome: row.outcome,
    actor: { type: row.actorType, userId: row.actorUserId, apiKeyId: row.actorApiKeyId, label: row.actorLabel },
    target: row.targetType && row.targetId ? { type: row.targetType, id: row.targetId, label: row.targetLabel } : null,
    data: row.data,
    ip: row.ip,
    userAgent: row.userAgent,
    occurredAt: row.occurredAt.toISOString(),
    prevHash: row.prevHash,
    hash: row.hash,
  }
}

/** Recompute the whole chain of a workspace and compare it with the retained head. */
export async function verifyOrgChain(deps: Pick<Deps, 'db'>, workspaceId: string): Promise<OrgAuditChainStatus> {
  const [head] = await deps.db.select().from(orgAuditHeads).where(eq(orgAuditHeads.workspaceId, workspaceId)).limit(1)
  let prev = GENESIS_HASH
  let count = 0
  const PAGE = 1000
  for (let after = 0; ; ) {
    const rows = await deps.db
      .select()
      .from(orgAuditEvents)
      .where(eq(orgAuditEvents.workspaceId, workspaceId))
      .orderBy(asc(orgAuditEvents.seq))
      .limit(PAGE)
      .offset(after)
    for (const row of rows) {
      const expectedSeq = count + 1
      const { id: _id, prevHash, hash, ...unhashed } = row
      if (row.seq !== expectedSeq || prevHash !== prev || (await hashOrgEvent(prev, unhashed)) !== hash) {
        return { valid: false, brokenAtSeq: expectedSeq, headHash: prev, count }
      }
      prev = hash
      count++
    }
    if (rows.length < PAGE) break
    after += PAGE
  }
  // Rows removed from the end (or a head that disagrees) break completeness even if what remains is consistent.
  const headSeq = head?.seq ?? 0
  const headHash = head?.hash ?? GENESIS_HASH
  if (headSeq !== count || headHash !== prev) return { valid: false, brokenAtSeq: Math.min(headSeq, count) + 1, headHash: prev, count }
  return { valid: true, brokenAtSeq: null, headHash: prev, count }
}
