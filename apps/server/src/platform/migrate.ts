import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/libsql/migrator'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import type { Db } from './db'
import type { Logger } from './logger'
import { ensureSchema } from './schema-sync'

/**
 * Production schema management (task #121, docs/ARCHITECTURE.md §3.3): apply the drizzle-kit migrations in
 * apps/server/drizzle (generated with `pnpm --filter @quillsign/server db:generate`; one folder for the
 * community and ee tables) with drizzle's migrate(). Applied migrations are recorded in __drizzle_migrations.
 *
 * Databases created before migrations existed (DB_AUTO_PUSH=1, no __drizzle_migrations table) are adopted:
 * their schema is first brought up to date with the same non-destructive sync as development, then the
 * baseline migration (0000) is recorded as applied, so it never runs against tables that already exist.
 */
export const MIGRATIONS_TABLE = '__drizzle_migrations'

/** The migrations folder: next to the bundle (dist/drizzle, copied by build.mjs) or apps/server/drizzle from src/. */
export function migrationsFolder(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [path.join(here, 'drizzle'), path.join(here, '../../drizzle')]
  const found = candidates.find((dir) => existsSync(path.join(dir, 'meta/_journal.json')))
  if (!found) throw new Error(`database migrations not found (looked in ${candidates.join(', ')})`)
  return found
}

export async function runMigrations(
  db: Db,
  schemaModules: Record<string, unknown>,
  log: Logger,
  folder: string = migrationsFolder(),
): Promise<void> {
  const migrations = readMigrationFiles({ migrationsFolder: folder })
  const baseline = migrations[0]
  if (!baseline) throw new Error(`no migrations in ${folder}`)

  if (!(await hasTable(db, MIGRATIONS_TABLE)) && (await userTables(db)).length > 0) {
    // Existing DATA_DIR from the push era: sync additively, then mark the baseline as applied.
    await ensureSchema(db, schemaModules, log)
    await db.run(
      sql.raw(`CREATE TABLE IF NOT EXISTS "${MIGRATIONS_TABLE}" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)`),
    )
    await db.run(sql`INSERT INTO ${sql.identifier(MIGRATIONS_TABLE)} (hash, created_at) VALUES (${baseline.hash}, ${baseline.folderMillis})`)
    log.info('adopted existing database: baseline migration marked as applied', { baseline: baseline.folderMillis })
  }

  const before = await appliedCount(db)
  await migrate(db, { migrationsFolder: folder, migrationsTable: MIGRATIONS_TABLE })
  const applied = (await appliedCount(db)) - before
  if (applied > 0) log.info('database migrations applied', { applied, total: migrations.length })
}

async function hasTable(db: Db, name: string): Promise<boolean> {
  const rows = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${name}`)
  return rows.length > 0
}

async function userTables(db: Db): Promise<string[]> {
  const rows = await db.all<{ name: string }>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
  )
  return rows.map((r) => r.name)
}

async function appliedCount(db: Db): Promise<number> {
  if (!(await hasTable(db, MIGRATIONS_TABLE))) return 0
  const rows = await db.all<{ n: number }>(sql.raw(`SELECT count(*) AS n FROM "${MIGRATIONS_TABLE}"`))
  return Number(rows[0]?.n ?? 0)
}
