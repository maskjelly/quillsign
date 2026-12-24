import type { EnvelopeStatus, VerifyResult } from '@quillsign/core'
import { and, eq, ne } from 'drizzle-orm'
import type { Db } from '../../platform/db'
import { documents, envelopes } from '../envelopes/schema'

// Public document verification (docs/ARCHITECTURE.md §6.4, §10.6; task #8). Receives only a hash, never bytes.
// Drafts are never matched: a document only becomes verifiable once it was sent.

interface Hit { id: string; title: string; status: EnvelopeStatus; completedAt: Date | null }

const envelopeCols = { id: envelopes.id, title: envelopes.title, status: envelopes.status, completedAt: envelopes.completedAt }

function result(match: 'original' | 'completed' | 'certificate', hit: Hit): VerifyResult {
  return { match, envelopeId: hit.id, title: hit.title, status: hit.status, completedAt: hit.completedAt?.toISOString() ?? null }
}

export async function verifyHash(db: Db, sha256: string): Promise<VerifyResult> {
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
