import { sha256Hex, type AuditEvent } from '@quillsign/core'

// Integrity gate before stamping (task #67, security #84). Completion certifies the SHA-256 of every original
// and signature mark, so the bytes it reads back from storage must be exactly those bytes: checked against
// the digest on the documents/signatures row, the files row, and the digest frozen in the hash-chained audit
// trail (envelope.sent lists every document; recipient.signed lists every mark).

export interface StoredOriginal {
  id: string
  /** Digest recorded on the documents / signatures row (what the certificate prints). */
  sha256: string
  /** Digest recorded on the files row when the blob was stored. */
  fileSha256: string
  bytes: Uint8Array
}

export interface StoredMark extends StoredOriginal {
  recipientId: string
}

export class CompletionIntegrityError extends Error {
  override name = 'CompletionIntegrityError'
  readonly code = 'integrity_failed'
  readonly problems: string[]
  constructor(problems: string[]) {
    super(`Stored originals do not match their recorded digests: ${problems.join('; ')}`)
    this.problems = problems
  }
}

interface SentData { documents?: { id?: unknown; sha256?: unknown }[] }
interface SignedData { recipientId?: unknown; marks?: { sha256?: unknown }[] }

/** Digests frozen in the audit trail: documents at send time, marks at signing time (by recipient). */
function frozenDigests(events: AuditEvent[]) {
  const documents = new Map<string, string>()
  const marks = new Map<string, Set<string>>()
  for (const e of events) {
    if (e.type === 'envelope.sent') {
      for (const d of (e.data as SentData).documents ?? []) {
        if (typeof d.id === 'string' && typeof d.sha256 === 'string') documents.set(d.id, d.sha256)
      }
    } else if (e.type === 'recipient.signed') {
      const data = e.data as SignedData
      if (typeof data.recipientId !== 'string') continue
      const set = marks.get(data.recipientId) ?? new Set<string>()
      for (const m of data.marks ?? []) if (typeof m.sha256 === 'string') set.add(m.sha256)
      marks.set(data.recipientId, set)
    }
  }
  const sent = events.some((e) => e.type === 'envelope.sent')
  return { sent, documents, marks }
}

/** Every problem found (empty when all bytes match). Never trusts metadata alone: hashes the bytes read back. */
export async function findIntegrityProblems(input: { events: AuditEvent[]; documents: StoredOriginal[]; marks: StoredMark[] }): Promise<string[]> {
  const frozen = frozenDigests(input.events)
  const problems: string[] = []
  for (const d of input.documents) {
    const actual = await sha256Hex(d.bytes)
    if (actual !== d.sha256 || actual !== d.fileSha256) problems.push(`document ${d.id} bytes do not match its recorded SHA-256`)
    if (frozen.sent && frozen.documents.get(d.id) !== d.sha256) problems.push(`document ${d.id} differs from the digest frozen when the envelope was sent`)
  }
  for (const m of input.marks) {
    const actual = await sha256Hex(m.bytes)
    if (actual !== m.sha256 || actual !== m.fileSha256) problems.push(`signature mark ${m.id} bytes do not match its recorded SHA-256`)
    const signed = frozen.marks.get(m.recipientId)
    if (signed && !signed.has(m.sha256)) problems.push(`signature mark ${m.id} differs from the digest recorded when it was signed`)
  }
  return problems
}
