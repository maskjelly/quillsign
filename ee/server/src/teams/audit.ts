import { canonicalJson, newId, sha256Hex, type TeamAuditEvent, type TeamAuditType } from '@quillsign/core'
import type { Deps } from '@quillsign/server/plugin-api'
import { asc, desc, eq } from 'drizzle-orm'
import { teamAuditEvents } from './schema'

// Membership audit trail per workspace (task #59). Append-only and hash-chained like envelope audit events.
// appendTeamEvent must run as the LAST write of the action's transaction: by then the transaction holds
// SQLite's write lock, so reading the chain head and inserting the next seq cannot race.

type Db = Deps['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export const GENESIS = '0'.repeat(64)

export interface TeamEventInput {
  workspaceId: string
  type: TeamAuditType
  actor: { userId: string | null; label: string }
  target?: { userId?: string | null; email?: string | null }
  data?: Record<string, unknown>
  ip?: string | null
  userAgent?: string | null
  at: Date
}

interface Payload {
  workspaceId: string
  seq: number
  type: TeamAuditType
  actorUserId: string | null
  actorLabel: string
  targetUserId: string | null
  targetEmail: string | null
  data: Record<string, unknown>
  ip: string | null
  userAgent: string | null
  createdAt: string
}

export function hashTeamEvent(prevHash: string, payload: Payload): Promise<string> {
  return sha256Hex(`${prevHash}\n${canonicalJson(payload)}`)
}

export async function appendTeamEvent(tx: Db | Tx, e: TeamEventInput): Promise<void> {
  const [head] = await tx
    .select({ seq: teamAuditEvents.seq, hash: teamAuditEvents.hash })
    .from(teamAuditEvents)
    .where(eq(teamAuditEvents.workspaceId, e.workspaceId))
    .orderBy(desc(teamAuditEvents.seq))
    .limit(1)
  const payload: Payload = {
    workspaceId: e.workspaceId,
    seq: (head?.seq ?? 0) + 1,
    type: e.type,
    actorUserId: e.actor.userId,
    actorLabel: e.actor.label,
    targetUserId: e.target?.userId ?? null,
    targetEmail: e.target?.email ?? null,
    data: e.data ?? {},
    ip: e.ip ?? null,
    userAgent: e.userAgent ?? null,
    createdAt: e.at.toISOString(),
  }
  const prevHash = head?.hash ?? GENESIS
  await tx.insert(teamAuditEvents).values({
    id: newId('tae'),
    ...payload,
    createdAt: e.at,
    prevHash,
    hash: await hashTeamEvent(prevHash, payload),
  })
}

/** Events after `afterSeq` (oldest first, at most `limit`) plus a full-chain verification. */
export async function readTeamAudit(
  db: Db,
  workspaceId: string,
  opts: { afterSeq?: number; limit?: number } = {},
): Promise<{ items: TeamAuditEvent[]; chainValid: boolean; headHash: string }> {
  const rows = await db.select().from(teamAuditEvents).where(eq(teamAuditEvents.workspaceId, workspaceId)).orderBy(asc(teamAuditEvents.seq))
  let prev = GENESIS
  let chainValid = true
  for (const [i, r] of rows.entries()) {
    const payload: Payload = {
      workspaceId: r.workspaceId, seq: r.seq, type: r.type, actorUserId: r.actorUserId, actorLabel: r.actorLabel,
      targetUserId: r.targetUserId, targetEmail: r.targetEmail, data: r.data, ip: r.ip, userAgent: r.userAgent,
      createdAt: r.createdAt.toISOString(),
    }
    if (r.seq !== i + 1 || r.prevHash !== prev || (await hashTeamEvent(prev, payload)) !== r.hash) {
      chainValid = false
      break
    }
    prev = r.hash
  }
  const afterSeq = opts.afterSeq ?? 0
  const limit = opts.limit ?? 100
  const page = rows.filter((r) => r.seq > afterSeq).slice(0, limit)
  return {
    chainValid,
    headHash: rows.at(-1)?.hash ?? GENESIS,
    items: page.map((r) => ({
      seq: r.seq,
      type: r.type,
      actor: { userId: r.actorUserId, label: r.actorLabel },
      target: { userId: r.targetUserId, email: r.targetEmail },
      data: r.data,
      ip: r.ip,
      userAgent: r.userAgent,
      createdAt: r.createdAt.toISOString(),
      hash: r.hash,
    })),
  }
}
