import type { AuditEvent, AuditEventType } from './api/audit'
import type { ActorType, JsonValue, Sha256Hex } from './api/common'
import { canonicalJson, sha256Hex } from './hash'

// Hash-chained audit trail (docs/ARCHITECTURE.md §7, decision arch:audit-hash). Owner: core (task #2).

export const GENESIS_HASH: Sha256Hex = '0'.repeat(64)

/** Exactly these keys are hashed. createdAt is ISO 8601 UTC with milliseconds. */
export interface AuditPayload {
  envelopeId: string
  seq: number
  type: AuditEventType
  actorType: ActorType
  actorId: string | null
  actorLabel: string
  ip: string | null
  userAgent: string | null
  data: JsonValue
  createdAt: string
}

export function hashAuditEvent(prevHash: Sha256Hex, payload: AuditPayload): Promise<Sha256Hex> {
  const exact: AuditPayload = {
    envelopeId: payload.envelopeId,
    seq: payload.seq,
    type: payload.type,
    actorType: payload.actorType,
    actorId: payload.actorId,
    actorLabel: payload.actorLabel,
    ip: payload.ip,
    userAgent: payload.userAgent,
    data: payload.data,
    createdAt: payload.createdAt,
  }
  return sha256Hex(`${prevHash}\n${canonicalJson(exact)}`)
}

export interface ChainCheck { valid: boolean; brokenAtSeq: number | null; headHash: Sha256Hex }

/** Re-hash every event in seq order; reports the first seq whose prevHash/hash does not match. */
export async function verifyChain(envelopeId: string, events: AuditEvent[]): Promise<ChainCheck> {
  const sorted = [...events].sort((a, b) => a.seq - b.seq)
  let prev = GENESIS_HASH
  for (const [i, e] of sorted.entries()) {
    const expected = await hashAuditEvent(prev, {
      envelopeId,
      seq: e.seq,
      type: e.type,
      actorType: e.actor.type,
      actorId: e.actor.id,
      actorLabel: e.actor.label,
      ip: e.ip,
      userAgent: e.userAgent,
      data: e.data as JsonValue,
      createdAt: e.createdAt,
    })
    if (e.seq !== i + 1 || e.prevHash !== prev || e.hash !== expected) {
      return { valid: false, brokenAtSeq: e.seq, headHash: sorted.at(-1)?.hash ?? GENESIS_HASH }
    }
    prev = e.hash
  }
  return { valid: true, brokenAtSeq: null, headHash: prev }
}
