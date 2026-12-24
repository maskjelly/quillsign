import { and, eq } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import { openStored } from '../../platform/secret-box'
import { webhookEndpoints } from './schema'

// Webhook signing secrets at rest (task #188): sealed with the instance key (deps.secrets), bound to the endpoint id.
// Rows written before #188 hold plaintext; they keep working and are sealed by migrateWebhookSecrets at boot.

const aadFor = (endpointId: string) => `webhook_endpoints.secret:${endpointId}`

export function sealWebhookSecret(deps: Pick<Deps, 'secrets'>, endpointId: string, secret: string): string {
  return deps.secrets.seal(secret, aadFor(endpointId))
}

/** The signing secret in clear (for delivery). Throws when it was sealed with a key this server no longer has. */
export function openWebhookSecret(deps: Pick<Deps, 'secrets'>, row: { id: string; secret: string }): string {
  return openStored(deps.secrets, row.secret, aadFor(row.id)).plain
}

/**
 * Seal plaintext rows and re-seal rows opened with a previous key. Idempotent; safe on every boot and with
 * several processes (each update only rewrites the value it read). Does nothing when no key is configured.
 */
export async function migrateWebhookSecrets(deps: Pick<Deps, 'db' | 'secrets' | 'log'>): Promise<{ sealed: number; failed: number }> {
  if (!deps.secrets.configured) return { sealed: 0, failed: 0 }
  const rows = await deps.db.select({ id: webhookEndpoints.id, secret: webhookEndpoints.secret }).from(webhookEndpoints)
  let sealed = 0
  let failed = 0
  for (const row of rows) {
    try {
      const { plain, reseal } = openStored(deps.secrets, row.secret, aadFor(row.id))
      if (!reseal) continue
      await deps.db.update(webhookEndpoints).set({ secret: sealWebhookSecret(deps, row.id, plain) }).where(and(eq(webhookEndpoints.id, row.id), eq(webhookEndpoints.secret, row.secret)))
      sealed++
    } catch {
      failed++
      deps.log.warn('webhook secret cannot be opened with the configured keys; rotate it', { endpointId: row.id })
    }
  }
  if (sealed) deps.log.info('webhook secrets encrypted at rest', { sealed })
  return { sealed, failed }
}
