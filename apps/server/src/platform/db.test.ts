import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BUSY_TIMEOUT_MS, createDb, type DbHandle } from './db'

// Regression test for the libsql connection pool: every pooled connection (not only the first one) must have
// foreign_keys=ON and busy_timeout set, otherwise concurrent write transactions fail with SQLITE_BUSY and
// ON DELETE CASCADE silently does nothing on the extra connections.

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('platform db (libsql pool)', () => {
  let dir: string
  let h: DbHandle

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'qs-db-'))
    h = createDb(`file:${path.join(dir, 'pool.db')}`)
    await h.client.executeMultiple(`
      CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE child (
        id INTEGER PRIMARY KEY,
        parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE,
        n INTEGER NOT NULL
      );
      CREATE TABLE counter (id INTEGER PRIMARY KEY, value INTEGER NOT NULL);
      INSERT INTO counter (id, value) VALUES (1, 0);
    `)
  })

  afterEach(async () => {
    h.close()
    await rm(dir, { recursive: true, force: true })
  })

  it('configures every pooled connection, not just the first', async () => {
    // Open many transactions at once so the pool must hand out that many distinct connections.
    const N = 12
    const txs = await Promise.all(Array.from({ length: N }, () => h.client.transaction('read')))
    try {
      for (const tx of txs) {
        const fk = await tx.execute('PRAGMA foreign_keys')
        const busy = await tx.execute('PRAGMA busy_timeout')
        expect(Number(fk.rows[0]![0])).toBe(1)
        expect(Number(busy.rows[0]![0])).toBe(BUSY_TIMEOUT_MS)
      }
    } finally {
      for (const tx of txs) tx.close()
    }
    const mode = await h.client.execute('PRAGMA journal_mode')
    expect(String(mode.rows[0]![0]).toLowerCase()).toBe('wal')
  })

  it('runs many concurrent write transactions without SQLITE_BUSY', async () => {
    const N = 40
    const results = await Promise.allSettled(
      Array.from({ length: N }, (_, i) =>
        h.db.transaction(async (tx) => {
          await tx.run(sql`INSERT INTO parent (id, name) VALUES (${i + 1}, ${`p${i}`})`)
          // Yield inside the transaction so the others really overlap and have to wait for the write lock.
          await pause(2)
          const [row] = await tx.all<{ value: number }>(sql`SELECT value FROM counter WHERE id = 1`)
          await tx.run(sql`UPDATE counter SET value = ${row!.value + 1} WHERE id = 1`)
          for (let n = 0; n < 3; n++) await tx.run(sql`INSERT INTO child (parent_id, n) VALUES (${i + 1}, ${n})`)
        }),
      ),
    )
    const failures = results.filter((r) => r.status === 'rejected')
    expect(failures.map((f) => String((f as PromiseRejectedResult).reason))).toEqual([])
    const [counter] = await h.db.all<{ value: number }>(sql`SELECT value FROM counter WHERE id = 1`)
    expect(counter!.value).toBe(N) // no lost updates: each read-modify-write ran under the write lock
    const [children] = await h.db.all<{ c: number }>(sql`SELECT count(*) AS c FROM child`)
    expect(children!.c).toBe(N * 3)
  })

  it('cascades deletes on every connection, including concurrent ones', async () => {
    const N = 16
    for (let i = 1; i <= N; i++) {
      await h.db.run(sql`INSERT INTO parent (id, name) VALUES (${i}, ${`p${i}`})`)
      await h.db.run(sql`INSERT INTO child (parent_id, n) VALUES (${i}, 0), (${i}, 1)`)
    }
    // Hold read transactions open so the deletes below are forced onto freshly opened pool connections.
    const held = await Promise.all(Array.from({ length: 6 }, () => h.client.transaction('read')))
    try {
      await Promise.all(
        Array.from({ length: N }, (_, k) =>
          k % 2 === 0
            ? h.db.transaction(async (tx) => {
                await pause(1)
                await tx.run(sql`DELETE FROM parent WHERE id = ${k + 1}`)
              })
            : h.db.run(sql`DELETE FROM parent WHERE id = ${k + 1}`),
        ),
      )
    } finally {
      for (const tx of held) tx.close()
    }
    const [parents] = await h.db.all<{ c: number }>(sql`SELECT count(*) AS c FROM parent`)
    const [orphans] = await h.db.all<{ c: number }>(sql`SELECT count(*) AS c FROM child`)
    expect(parents!.c).toBe(0)
    expect(orphans!.c).toBe(0)
  })

  it('enforces foreign keys on inserts from any connection', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        h.db.transaction(async (tx) => {
          await pause(1)
          await tx.run(sql`INSERT INTO child (parent_id, n) VALUES (${9999 + i}, 0)`)
        }),
      ),
    )
    expect(results.every((r) => r.status === 'rejected' && /FOREIGN KEY/i.test(String(r.reason?.cause ?? r.reason)))).toBe(true)
  })

  it('keeps reads running while a write transaction is open', async () => {
    await h.db.run(sql`INSERT INTO parent (id, name) VALUES (1, 'p1')`)
    let readDuringTx = -1
    await h.db.transaction(async (tx) => {
      await tx.run(sql`INSERT INTO parent (id, name) VALUES (2, 'p2')`)
      const [row] = await h.db.all<{ c: number }>(sql`SELECT count(*) AS c FROM parent`) // outer db, other connection
      readDuringTx = row!.c
    })
    expect(readDuringTx).toBe(1) // committed snapshot, not blocked by the open write
  })

  it('fails fast instead of deadlocking when a transaction writes through the outer db', async () => {
    const started = Date.now()
    await expect(
      h.db.transaction(async () => {
        await h.db.run(sql`INSERT INTO parent (id, name) VALUES (1, 'oops')`)
      }),
    ).rejects.toMatchObject({ cause: { code: 'WRITE_WOULD_DEADLOCK' } }) // drizzle wraps driver errors
    expect(Date.now() - started).toBeLessThan(1000)
    // The gate was released: later writes still go through.
    await h.db.run(sql`INSERT INTO parent (id, name) VALUES (2, 'ok')`)
    const [row] = await h.db.all<{ c: number }>(sql`SELECT count(*) AS c FROM parent`)
    expect(row!.c).toBe(1)
  })
})

describe('platform db (in-memory)', () => {
  it('works with :memory: and still enforces foreign keys', async () => {
    const h = createDb('file::memory:')
    try {
      const fk = await h.client.execute('PRAGMA foreign_keys')
      expect(Number(fk.rows[0]![0])).toBe(1)
      await h.db.transaction(async (tx) => {
        await tx.run(sql`CREATE TABLE a (id INTEGER PRIMARY KEY)`)
        await tx.run(sql`INSERT INTO a (id) VALUES (1)`)
      })
      const [row] = await h.db.all<{ c: number }>(sql`SELECT count(*) AS c FROM a`)
      expect(row!.c).toBe(1)
    } finally {
      h.close()
    }
  })
})
