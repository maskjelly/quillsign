import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDb, schema, type DbHandle } from './db'
import { silentLogger } from './logger'
import { MIGRATIONS_TABLE, migrationsFolder, missingSchema, runMigrations } from './migrate'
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

    const { readMigrationFiles } = await import('drizzle-orm/migrator')
    expect((await applied()).map((r) => r.hash)).toEqual(readMigrationFiles({ migrationsFolder: migrationsFolder() }).map((m) => m.hash))
    const after = await h.db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
    expect(after.filter((t) => t.name !== MIGRATIONS_TABLE)).toEqual(before)
    expect(await h.db.all(sql`SELECT v FROM adoption_probe`)).toEqual([{ v: 'kept' }])
  })

  const insertUser = () =>
    h.db.run(sql`INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES ('usr_kept', 'kept@example.com', 'Kept', 'x', 1, 1)`)
  const expectInSync = async (modules: Record<string, unknown>) => {
    const { pushSQLiteSchema } = await import('drizzle-kit/api')
    expect((await pushSQLiteSchema(modules, h.db as never)).statementsToExecute).toEqual([])
  }

  it('upgrades a database on the released baseline by applying the later migrations (#225)', async () => {
    const modules = await fullSchema()
    // A migrations folder holding only 0000, as shipped before the forward migrations existed.
    const src = migrationsFolder()
    const old = path.join(dir, 'drizzle-0000')
    await mkdir(path.join(old, 'meta'), { recursive: true })
    const journal = JSON.parse(await readFile(path.join(src, 'meta/_journal.json'), 'utf8')) as { entries: { tag: string }[] }
    await copyFile(path.join(src, `${journal.entries[0]!.tag}.sql`), path.join(old, `${journal.entries[0]!.tag}.sql`))
    await writeFile(path.join(old, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }))
    await runMigrations(h.db, modules, silentLogger, old)
    await insertUser()

    await runMigrations(h.db, modules, silentLogger)

    const { readMigrationFiles } = await import('drizzle-orm/migrator')
    expect((await applied()).map((r) => r.hash)).toEqual(readMigrationFiles({ migrationsFolder: src }).map((m) => m.hash))
    await expectInSync(modules)
    expect(await h.db.all(sql`SELECT email FROM users`)).toEqual([{ email: 'kept@example.com' }])
  })

  it('takes over a database migrated with a different pre-release baseline without losing data (#225)', async () => {
    const modules = await fullSchema()
    await runMigrations(h.db, modules, silentLogger)
    await insertUser()
    // Simulate a regenerated baseline: an unknown hash recorded with a later timestamp, and a table the
    // old baseline did not create. Plain migrate() would replay statements and fail ("already exists").
    await h.db.run(sql.raw(`DELETE FROM "${MIGRATIONS_TABLE}"`))
    await h.db.run(sql.raw(`INSERT INTO "${MIGRATIONS_TABLE}" (hash, created_at) VALUES ('0ldba5e11ne', 1798137000000)`))
    await h.db.run(sql`DROP TABLE IF EXISTS team_member_removals`)

    await runMigrations(h.db, modules, silentLogger)

    const { readMigrationFiles } = await import('drizzle-orm/migrator')
    expect((await applied()).map((r) => r.hash)).toEqual(readMigrationFiles({ migrationsFolder: migrationsFolder() }).map((m) => m.hash))
    await expectInSync(modules)
    expect(await h.db.all(sql`SELECT email FROM users`)).toEqual([{ email: 'kept@example.com' }])
    // The next boot is an ordinary no-op.
    const rows = await applied()
    await runMigrations(h.db, modules, silentLogger)
    expect(await applied()).toEqual(rows)
  })
  it('creates ee tables on the first boot with ee after a community-only adoption (#245)', async () => {
    const modules = await fullSchema()
    if (Object.keys(modules).length === Object.keys(schema).length) return // no ee/ in this checkout
    // A push-era database adopted while ee was disabled: every migration recorded, no ee table created.
    await ensureSchema(h.db, schema, silentLogger)
    await runMigrations(h.db, schema, silentLogger)
    await insertUser()
    expect(await missingSchema(h.db, modules)).toEqual(expect.arrayContaining(['sso_identities', 'team_member_removals']))

    await runMigrations(h.db, modules, silentLogger) // ee enabled

    expect(await missingSchema(h.db, modules)).toEqual([])
    await expectInSync(modules)
    const cols = await h.db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info('sso_identities')`)
    expect(cols.map((c) => c.name)).toContain('issuer')
    expect(await h.db.all(sql`SELECT email FROM users`)).toEqual([{ email: 'kept@example.com' }])
    // The next boot is an ordinary no-op.
    const rows = await applied()
    await runMigrations(h.db, modules, silentLogger)
    expect(await applied()).toEqual(rows)
  })
})
