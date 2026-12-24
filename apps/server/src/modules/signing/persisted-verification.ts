import { sql } from 'drizzle-orm'
import type { SmsVerificationView } from '@quillsign/core'
import type { Db, Tx } from '../../platform/db'

// Persisted signer-verification requirements (task #207). A plugin (ee SMS) stores which recipients must pass an
// extra check in its own tables. Those tables stay in the database when the plugin is not loaded (schema-sync keeps
// foreign tables), so Community can still see that a requirement exists, even though it cannot run the check.
// Without the plugin the requirement cannot be satisfied: callers fail closed (no view, no signing, no download,
// no PDF attachment) instead of letting the link alone open the document.

/** The verification method a stored requirement asks for, or null when none is stored for this recipient. */
export async function persistedVerificationMethod(db: Db | Tx, recipientId: string): Promise<'sms' | null> {
  const [table] = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sms_recipients'`)
  if (!table) return null
  // Same rule as the ee hook: the SMS setting applies to signers only.
  const [hit] = await db.all<{ role: string }>(
    sql`SELECT r.role AS role FROM sms_recipients s JOIN recipients r ON r.id = s.recipient_id WHERE s.recipient_id = ${recipientId} LIMIT 1`,
  )
  return hit?.role === 'signer' ? 'sms' : null
}

/** The signer-page view for a stored requirement whose verifier is not available: locked, nothing to send. */
export function unavailableVerificationView(): SmsVerificationView {
  return {
    method: 'sms',
    verified: false,
    phoneMasked: '',
    codeSent: false,
    codeExpiresAt: null,
    resendAvailableAt: null,
    sendsLeft: 0,
    attemptsLeft: 0,
    locked: true,
    unavailable: true,
  }
}
