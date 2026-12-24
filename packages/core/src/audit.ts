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

/** The exact hashed payload of a stored event (§7). */
export function auditPayloadOf(envelopeId: string, e: AuditEvent): AuditPayload {
  return {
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
  }
}

/**
 * Re-hash every event in seq order. Valid only when seqs are exactly 1..n, every prevHash links to the
 * previous hash (genesis = 64 zeros) and every hash matches its payload. Reports the first bad seq; any
 * edit, deletion, insertion or reordering of events is detected. headHash is the last stored hash.
 */
export async function verifyChain(envelopeId: string, events: AuditEvent[]): Promise<ChainCheck> {
  const sorted = [...events].sort((a, b) => a.seq - b.seq)
  const headHash = sorted.at(-1)?.hash ?? GENESIS_HASH
  let prev = GENESIS_HASH
  for (const [i, e] of sorted.entries()) {
    const expected = await hashAuditEvent(prev, auditPayloadOf(envelopeId, e))
    if (e.seq !== i + 1 || e.prevHash !== prev || e.hash !== expected) return { valid: false, brokenAtSeq: e.seq, headHash }
    prev = e.hash
  }
  return { valid: true, brokenAtSeq: null, headHash }
}

/** SHA-256 of a document's bytes (documents.sha256, envelopes.completed_sha256). */
export function hashDocument(bytes: Uint8Array): Promise<Sha256Hex> {
  return sha256Hex(bytes)
}
