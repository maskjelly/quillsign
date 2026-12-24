import { getTableName, is, sql } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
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

  // Tables that exist in the DB but not in this schema belong to a plugin that is not loaded right now
  // (e.g. ee tables while QUILLSIGN_DISABLE_EE=1 or after ee/ was removed). Never drop them: keep their
  // data for when the plugin comes back, and do not refuse to boot because of them.
  const foreign = await foreignTables(db, schemaModules)
  const isForeignDrop = (stmt: string) => foreign.has(/^DROP TABLE [`"]?([^`"\s;]+)[`"]?;?\s*$/i.exec(stmt.trim())?.[1] ?? '')
  const isForeignWarning = (w: string) => [...foreign].some((t) => w.includes(`delete ${t} table`))
  const statements = result.statementsToExecute.filter((s) => !isForeignDrop(s))
  const warnings = result.warnings.filter((w) => !isForeignWarning(w))

  if (result.hasDataLoss && warnings.length > 0) {
    throw new SchemaSyncError(
      'The database schema changed in a way that would lose data:\n' +
        warnings.map((w) => `  - ${w}`).join('\n') +
        '\nThis is the build phase (no migrations): stop the server and delete your DATA_DIR to start fresh.',
    )
  }
  if (statements.length === 0) return
  for (const stmt of statements) await db.run(sql.raw(stmt))
  log.info('database schema synced', { statements: statements.length })
}

/** Names of user tables present in the database but absent from `schemaModules`. */
async function foreignTables(db: Db, schemaModules: Record<string, unknown>): Promise<Set<string>> {
  const known = new Set(Object.values(schemaModules).filter((v) => is(v, SQLiteTable)).map((t) => getTableName(t as SQLiteTable)))
  const rows = await db.all<{ name: string }>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
  )
  return new Set(rows.map((r) => r.name).filter((n) => !known.has(n)))
}
