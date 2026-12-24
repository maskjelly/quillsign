import type { Db } from './db'
import type { Logger } from './logger'

/**
 * Create/alter tables to match the Drizzle schema on boot (decision arch:schema-ownership, §3.3).
 * During the build phase there are NO migration files: starting on an empty DATA_DIR creates every table.
 * Non-destructive changes apply automatically; data-loss changes are refused with a clear message.
 */
export class SchemaSyncError extends Error {
  override name = 'SchemaSyncError'
}

export async function ensureSchema(db: Db, schemaModules: Record<string, unknown>, log: Logger): Promise<void> {
  // drizzle-kit is loaded lazily: it is only needed when DB_AUTO_PUSH=1.
  const { pushSQLiteSchema } = await import('drizzle-kit/api')
  const result = await pushSQLiteSchema(schemaModules, db as never)
  if (result.hasDataLoss) {
    throw new SchemaSyncError(
      'The database schema changed in a way that would lose data:\n' +
        result.warnings.map((w) => `  - ${w}`).join('\n') +
        '\nThis is the build phase (no migrations): stop the server and delete your DATA_DIR to start fresh.',
    )
  }
  if (result.statementsToExecute.length === 0) return
  await result.apply()
  log.info('database schema synced', { statements: result.statementsToExecute.length })
}
