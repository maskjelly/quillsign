import type { AuditEvent, EnvelopeStatus, VerifyResult, VerifySummary } from '@quillsign/core'
import { and, eq, ne } from 'drizzle-orm'
import type { Db } from '../../platform/db'
import { documents, envelopes, recipients } from '../envelopes/schema'
import { filesPurgedAt } from '../retention/service'
import { auditTrail } from './service'

// Public document verification (docs/ARCHITECTURE.md §6.4, §10.6; task #8). Receives only a hash, never bytes.
// Drafts are never matched: a document only becomes verifiable once it was sent.

interface Hit { id: string; title: string; status: EnvelopeStatus; completedAt: Date | null }

const envelopeCols = { id: envelopes.id, title: envelopes.title, status: envelopes.status, completedAt: envelopes.completedAt }

function result(match: 'original' | 'completed' | 'certificate', hit: Hit): VerifyResult {
  return { match, envelopeId: hit.id, title: hit.title, status: hit.status, completedAt: hit.completedAt?.toISOString() ?? null }
}

/**
 * The match plus, when retention purged the envelope's files, when that happened (task #100), and an evidence
 * summary (task #167). No match stays exactly { match: 'none' }.
 */
export async function verifyHash(db: Db, sha256: string): Promise<VerifyResult> {
  const res = await matchHash(db, sha256)
  if (res.match === 'none') return res
  const [purgedAt, summary] = await Promise.all([filesPurgedAt(db, res.envelopeId), evidenceSummary(db, res.envelopeId)])
  return { ...res, ...(purgedAt ? { filesPurgedAt: purgedAt.toISOString() } : {}), summary }
}

/**
 * Counts and timestamps only: this endpoint is public, so no names, emails, IPs or event details leave here.
 * chainValid is a fresh check of the trail against its recorded head, the same verdict the audit API gives.
 * auditEvents is stable over time: see evidenceEventCount.
 */
export async function evidenceSummary(db: Db, envelopeId: string): Promise<VerifySummary> {
  const [[envelope], signerRows, trail] = await Promise.all([
    db.select({ sentAt: envelopes.sentAt }).from(envelopes).where(eq(envelopes.id, envelopeId)).limit(1),
    db.select({ status: recipients.status }).from(recipients).where(and(eq(recipients.envelopeId, envelopeId), eq(recipients.role, 'signer'))),
    auditTrail(db, envelopeId),
  ])
  return {
    sentAt: envelope?.sentAt?.toISOString() ?? null,
    signers: { total: signerRows.length, signed: signerRows.filter((r) => r.status === 'signed').length },
    auditEvents: evidenceEventCount(trail.events),
    chainValid: trail.chain.valid,
  }
}

/**
 * The public event count (task #171): events up to and including envelope.completed (every event so far when the
 * envelope has not completed), never counting document downloads. Downloads keep being recorded after completion,
 * so counting them would make the number a verifier sees change each time someone opens the file.
 */
export function evidenceEventCount(events: AuditEvent[]): number {
  const completedSeq = events.find((e) => e.type === 'envelope.completed')?.seq ?? Infinity
  return events.filter((e) => e.seq <= completedSeq && e.type !== 'document.downloaded').length
}

async function matchHash(db: Db, sha256: string): Promise<VerifyResult> {
  const [completed] = await db
    .select(envelopeCols)
    .from(envelopes)
    .where(and(eq(envelopes.completedSha256, sha256), eq(envelopes.status, 'completed')))
    .limit(1)
  if (completed) return result('completed', completed)

  const [certificate] = await db
    .select(envelopeCols)
    .from(envelopes)
    .where(and(eq(envelopes.certificateSha256, sha256), eq(envelopes.status, 'completed')))
    .limit(1)
  if (certificate) return result('certificate', certificate)

  const [original] = await db
    .select(envelopeCols)
    .from(documents)
    .innerJoin(envelopes, eq(envelopes.id, documents.envelopeId))
    .where(and(eq(documents.sha256, sha256), ne(envelopes.status, 'draft')))
    .limit(1)
  if (original) return result('original', original)

  return { match: 'none' }
}
