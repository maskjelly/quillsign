import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql'
import * as schema from '../db/schema'
import { BUSY_TIMEOUT_MS, createLocalClient, inTxScope, localSqlitePath, MEMORY_PATH } from './sqlite-local'

// Drizzle over libsql (decision arch:db). Always await queries; transactions: db.transaction(async (tx) => …).
//
// Local databases (file: / :memory:) use createLocalClient (platform/sqlite-local.ts): every pooled connection
// gets foreign_keys=ON and busy_timeout, the file is WAL, and writes take turns in-process while reads run in
// parallel. Concurrent db.transaction() calls therefore queue instead of failing with SQLITE_BUSY, and ON DELETE
// CASCADE works on every connection. Inside a db.transaction() callback, write through `tx`, never `db`: an
// outer-db write there fails at once with WRITE_WOULD_DEADLOCK.

export { BUSY_TIMEOUT_MS }

export type Schema = typeof schema
export type Db = LibSQLDatabase<Schema>
/** A transaction handle; services that must run inside the caller's transaction accept `Db | Tx`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export { schema }

export interface DbHandle {
  db: Db
  client: Client
  close(): void
}

export function createDb(url: string, authToken?: string | null): DbHandle {
  const file = localSqlitePath(url)
  if (file === null) {
    // Remote libsql (Turso): authToken from DATABASE_AUTH_TOKEN / TURSO_AUTH_TOKEN.
    const client = createClient(authToken ? { url, authToken } : { url })
    return { db: drizzle(client, { schema }), client, close: () => client.close() }
  }
  if (file !== MEMORY_PATH) mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  const client = createLocalClient(file)
  const db = drizzle(client, { schema })
  const runTransaction = db.transaction.bind(db)
  db.transaction = ((fn, config) => inTxScope(() => runTransaction(fn, config))) as Db['transaction']
  return { db, client, close: () => client.close() }
}

/**
 * Connection-level setup for remote libsql/http URLs. Local databases are already configured on every
 * connection by createDb, so calling this is harmless there.
 */
export async function configureSqlite(client: Client): Promise<void> {
  await client.execute('PRAGMA foreign_keys = ON')
  // Turso (remote libsql) refuses busy_timeout/journal_mode ("SQL not allowed statement"): the server manages both.
  for (const pragma of [`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`, 'PRAGMA journal_mode = WAL']) {
    try {
      await client.execute(pragma)
    } catch {
      // in-memory databases cannot use WAL; remote servers own these settings; harmless
    }
  }
}
