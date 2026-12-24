import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type DbHandle } from './db'
import { silentLogger } from './logger'
import { MIGRATIONS_TABLE, migrationsFolder, runMigrations } from './migrate'
import { ensureSchema } from './schema-sync'

// Task #121: production boots apply apps/server/drizzle with migrate(); push-created databases are adopted.

async function fullSchema(): Promise<Record<string, unknown>> {
  // ee tables live in the same migrations folder; without ee/ only the community schema is checked.
  const ee = await import('@quillsign/ee-server').catch(() => null)
  return { ...schema, ...(ee?.createEePlugin().schema ?? {}) }
}

describe('database migrations', () => {
  let dir: string
  let h: DbHandle

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'qs-migrate-'))
    h = createDb(`file:${path.join(dir, 'quillsign.db')}`)
  })
  afterEach(async () => {
    h.close()
    await rm(dir, { recursive: true, force: true })
  })

  const applied = () => h.db.all<{ hash: string; created_at: number }>(sql.raw(`SELECT hash, created_at FROM "${MIGRATIONS_TABLE}"`))

  it('creates the whole schema on an empty database, and the migrations match the schema files', async () => {
    const modules = await fullSchema()
    await runMigrations(h.db, modules, silentLogger)
    expect((await applied()).length).toBeGreaterThan(0)
    // If this fails, a schema.ts changed without a new migration: run `pnpm --filter @quillsign/server db:generate`.
    const { pushSQLiteSchema } = await import('drizzle-kit/api')
    const diff = await pushSQLiteSchema(modules, h.db as never)
    expect(diff.statementsToExecute).toEqual([])
  })

  it('is idempotent across boots', async () => {
    const modules = await fullSchema()
    await runMigrations(h.db, modules, silentLogger)
    const first = await applied()
    await runMigrations(h.db, modules, silentLogger)
    expect(await applied()).toEqual(first)
  })

  it('adopts a database created by DB_AUTO_PUSH without touching its data', async () => {
    const modules = await fullSchema()
    await ensureSchema(h.db, modules, silentLogger)
    // Stand-in for existing rows (and for a table of a plugin that is not loaded): it must survive adoption.
    await h.db.run(sql`CREATE TABLE adoption_probe (v TEXT)`)
    await h.db.run(sql`INSERT INTO adoption_probe VALUES ('kept')`)
    const before = await h.db.all(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)

    await runMigrations(h.db, modules, silentLogger)

    const rows = await applied()
    expect(rows).toHaveLength(1)
    const { readMigrationFiles } = await import('drizzle-orm/migrator')
    expect(rows[0]!.hash).toBe(readMigrationFiles({ migrationsFolder: migrationsFolder() })[0]!.hash)
    const after = await h.db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
    expect(after.filter((t) => t.name !== MIGRATIONS_TABLE)).toEqual(before)
    expect(await h.db.all(sql`SELECT v FROM adoption_probe`)).toEqual([{ v: 'kept' }])
  })
})
