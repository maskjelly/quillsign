import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getTableName, is, sql } from 'drizzle-orm'
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core'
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
 * their schema is first brought up to date with the same non-destructive sync as development, then every
 * migration is recorded as applied, so none runs against tables that already exist.
 *
 * Databases whose __drizzle_migrations does not record the current baseline (task #225: a pre-release build
 * applied a 0000 that was later regenerated) cannot be trusted to migrate() forward: drizzle compares only
 * timestamps, so it would replay statements against tables that already exist. They are taken over the same
 * way: additive sync to the current schema, then the bookkeeping is rewritten to record every current
 * migration. No table, column or row is dropped (ensureSchema refuses data-loss changes).
 *
 * The bookkeeping records migrations, not which plugins' tables were in the schema at the time (task #245): a
 * database adopted while EE was disabled records 0001 (ee tables) as applied without those tables existing.
 * So after migrate() every boot verifies that each table and column of the schema being loaded exists
 * (sqlite_master / pragma table_info) and, if any is missing, reconciles it additively before startup goes on.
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
    // Existing DATA_DIR from the push era: sync additively to the current schema, then record every migration.
    await ensureSchema(db, schemaModules, log)
    await db.run(
      sql.raw(`CREATE TABLE IF NOT EXISTS "${MIGRATIONS_TABLE}" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric)`),
    )
    await recordAll(db, migrations)
    log.info('adopted existing database: migrations marked as applied', { recorded: migrations.length })
  } else if (await hasTable(db, MIGRATIONS_TABLE)) {
    const recorded = await db.all<{ hash: string }>(sql.raw(`SELECT hash FROM "${MIGRATIONS_TABLE}"`))
    if (recorded.length > 0 && !recorded.some((r) => r.hash === baseline.hash)) {
      // Baseline drift: bring the schema up to date additively, then record the current migrations.
      log.warn('database was migrated with a different baseline; syncing schema additively and re-recording migrations', {
        recorded: recorded.length,
        baseline: baseline.folderMillis,
      })
      await ensureSchema(db, schemaModules, log)
      await recordAll(db, migrations)
      log.info('database migration bookkeeping re-recorded', { replaced: recorded.length, recorded: migrations.length })
    }
  }

  const before = await appliedCount(db)
  await migrate(db, { migrationsFolder: folder, migrationsTable: MIGRATIONS_TABLE })
  const applied = (await appliedCount(db)) - before
  if (applied > 0) log.info('database migrations applied', { applied, total: migrations.length })

  await reconcileMissingSchema(db, schemaModules, migrations, log)
}

/**
 * Tables and columns of `schemaModules` absent from the database, as "table" / "table.column" (task #245).
 * Only the schema being loaded is checked: tables of a plugin that is not loaded are neither required nor touched.
 */
export async function missingSchema(db: Db, schemaModules: Record<string, unknown>): Promise<string[]> {
  const missing: string[] = []
  for (const table of Object.values(schemaModules).filter((v): v is SQLiteTable => is(v, SQLiteTable))) {
    const name = getTableName(table)
    if (!(await hasTable(db, name))) {
      missing.push(name)
      continue
    }
    const present = new Set((await db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${name})`)).map((c) => c.name))
    for (const col of getTableConfig(table).columns) if (!present.has(col.name)) missing.push(`${name}.${col.name}`)
  }
  return missing
}

/** "table" and "table.column" names that the statements of `migrations` create (CREATE TABLE / ALTER TABLE ADD). */
function createdBy(migrations: { sql: string[] }[]): Set<string> {
  const created = new Set<string>()
  for (const stmt of migrations.flatMap((m) => m.sql)) {
    const table = /^\s*CREATE TABLE [`"]([^`"]+)[`"]\s*\(([\s\S]*)\)/i.exec(stmt)
    if (table) {
      created.add(table[1]!)
      for (const col of table[2]!.matchAll(/^\s*[`"]([^`"]+)[`"]\s/gm)) created.add(`${table[1]}.${col[1]}`)
    }
    const add = /^\s*ALTER TABLE [`"]([^`"]+)[`"] ADD(?: COLUMN)? [`"]([^`"]+)[`"]/i.exec(stmt)
    if (add) created.add(`${add[1]}.${add[2]}`)
  }
  return created
}

/**
 * Additively create whatever of the schema is missing although the migration that creates it is recorded (task
 * #245). Only items created by a recorded migration count: anything else is a later migration's job.
 */
async function reconcileMissingSchema(
  db: Db,
  schemaModules: Record<string, unknown>,
  migrations: { sql: string[] }[],
  log: Logger,
): Promise<void> {
  const created = createdBy(migrations)
  const missing = (await missingSchema(db, schemaModules)).filter((m) => created.has(m))
  if (missing.length === 0) return
  log.warn('database schema is missing tables/columns its recorded migrations should have created; reconciling additively', { missing })
  await ensureSchema(db, schemaModules, log)
  const still = (await missingSchema(db, schemaModules)).filter((m) => created.has(m))
  if (still.length > 0) throw new Error(`database schema could not be reconciled; still missing: ${still.join(', ')}`)
  log.info('database schema reconciled', { reconciled: missing })
}

/** Replace the bookkeeping with every migration in `migrations` (the schema already matches them). */
async function recordAll(db: Db, migrations: { hash: string; folderMillis: number }[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.run(sql`DELETE FROM ${sql.identifier(MIGRATIONS_TABLE)}`)
    for (const m of migrations) {
      await tx.run(sql`INSERT INTO ${sql.identifier(MIGRATIONS_TABLE)} (hash, created_at) VALUES (${m.hash}, ${m.folderMillis})`)
    }
  })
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
