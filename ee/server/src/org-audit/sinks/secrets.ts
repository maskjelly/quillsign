import { openStored, type Deps, type SecretBox } from '@quillsign/server/plugin-api'
import { and, eq, isNotNull, or } from 'drizzle-orm'
import { orgAuditSinks } from '../schema'
import type { SinkRow } from './deliver'

// SIEM sink secrets at rest (task #188): the HMAC signing secret and the auth header value are sealed with the
// instance key (deps.secrets), each bound to its sink id and column. The CA certificate is public and stays clear.
// Rows written before #188 hold plaintext; they keep working and are sealed by migrateSinkSecrets at boot.

type SecretField = 'secret' | 'authHeaderValue'
const COLUMN: Record<SecretField, string> = { secret: 'secret', authHeaderValue: 'auth_header_value' }
const aadFor = (sinkId: string, field: SecretField) => `org_audit_sinks.${COLUMN[field]}:${sinkId}`

export function sealSinkSecret(box: SecretBox, sinkId: string, field: SecretField, value: string): string
export function sealSinkSecret(box: SecretBox, sinkId: string, field: SecretField, value: string | null): string | null
export function sealSinkSecret(box: SecretBox, sinkId: string, field: SecretField, value: string | null): string | null {
  return value === null ? null : box.seal(value, aadFor(sinkId, field))
}

/** One stored value in clear. Throws when it cannot be opened (sealed with a key this server no longer has). */
export function openSinkSecret(box: SecretBox, row: Pick<SinkRow, 'id' | SecretField>, field: SecretField): string | null {
  const v = row[field]
  return v === null ? null : openStored(box, v, aadFor(row.id, field)).plain
}

/** The row with secret and auth header value in clear (for delivery). Throws when a value cannot be opened. */
export function openSinkSecrets(box: SecretBox, row: SinkRow): SinkRow {
  return { ...row, secret: openSinkSecret(box, row, 'secret'), authHeaderValue: openSinkSecret(box, row, 'authHeaderValue') }
}

/** Seal plaintext values and re-seal values opened with a previous key. Idempotent; no-op without a key. */
export async function migrateSinkSecrets(deps: Pick<Deps, 'db' | 'secrets' | 'log'>): Promise<{ sealed: number; failed: number }> {
  if (!deps.secrets.configured) return { sealed: 0, failed: 0 }
  const rows = await deps.db
    .select({ id: orgAuditSinks.id, secret: orgAuditSinks.secret, authHeaderValue: orgAuditSinks.authHeaderValue })
    .from(orgAuditSinks)
    .where(or(isNotNull(orgAuditSinks.secret), isNotNull(orgAuditSinks.authHeaderValue)))
  let sealed = 0
  let failed = 0
  for (const row of rows) {
    for (const field of ['secret', 'authHeaderValue'] as const) {
      const stored = row[field]
      if (stored === null) continue
      try {
        const { plain, reseal } = openStored(deps.secrets, stored, aadFor(row.id, field))
        if (!reseal) continue
        await deps.db
          .update(orgAuditSinks)
          .set({ [field]: sealSinkSecret(deps.secrets, row.id, field, plain) })
          .where(and(eq(orgAuditSinks.id, row.id), eq(orgAuditSinks[field], stored)))
        sealed++
      } catch {
        failed++
        deps.log.warn('audit sink secret cannot be opened with the configured keys; rotate or re-enter it', { sinkId: row.id, field })
      }
    }
  }
  if (sealed) deps.log.info('audit sink secrets encrypted at rest', { sealed })
  return { sealed, failed }
}
