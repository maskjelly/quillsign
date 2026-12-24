import type { AuditTrail } from '@quillsign/core'

/**
 * GET /api/envelopes/:id/audit verifies the chain against the independently recorded head (task #87):
 * `consistent` = the stored events hash-chain 1..n, `complete` = they end exactly at the recorded head
 * (no lost tail), `valid` = both. The core AuditTrail type only has `valid`, so the extra fields are
 * optional here and fall back to `valid` on older servers.
 */
export type VerifiedChain = AuditTrail['chain'] & {
  consistent?: boolean
  complete?: boolean
  recordedHead?: { seq: number; hash: string } | null
}

export interface ChainStatus {
  valid: boolean
  consistent: boolean
  complete: boolean
  events: number
  /** Events the server recorded (the head's seq), when known. */
  recorded: number | null
  brokenAtSeq: number | null
  headHash: string
}

export function chainStatus(trail: AuditTrail): ChainStatus {
  const chain = trail.chain as VerifiedChain
  return {
    valid: chain.valid,
    consistent: chain.consistent ?? chain.valid,
    complete: chain.complete ?? chain.valid,
    events: trail.events.length,
    recorded: chain.recordedHead?.seq ?? null,
    brokenAtSeq: chain.brokenAtSeq,
    headHash: chain.headHash,
  }
}

/** One-line explanation of a failed check, for the page-level error notice. */
export function chainProblem(s: ChainStatus): string | null {
  if (s.valid) return null
  if (!s.consistent) return `Event #${s.brokenAtSeq ?? '?'} doesn’t match the hash chain, so the history may have been edited.`
  if (s.recorded != null && s.recorded > s.events)
    return `The history ends at event #${s.events}, but ${s.recorded} events were recorded. Events after #${s.events} are missing.`
  return `The history doesn’t end at the recorded head (first mismatch at event #${s.brokenAtSeq ?? '?'}).`
}
