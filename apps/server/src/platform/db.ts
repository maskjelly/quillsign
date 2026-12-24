import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql'
import * as schema from '../db/schema'

// Drizzle over libsql (decision arch:db). Always await queries; transactions: db.transaction(async (tx) => …).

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

export function createDb(url: string): DbHandle {
  if (url.startsWith('file:')) {
    const file = url.slice('file:'.length)
    if (file && file !== ':memory:') mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  }
  const client = createClient({ url })
  const db = drizzle(client, { schema })
  return { db, client, close: () => client.close() }
}

/** Per-connection pragmas. foreign_keys must be on for ON DELETE CASCADE to work in SQLite. */
export async function configureSqlite(client: Client): Promise<void> {
  await client.execute('PRAGMA foreign_keys = ON')
  await client.execute('PRAGMA busy_timeout = 5000')
  try {
    await client.execute('PRAGMA journal_mode = WAL')
  } catch {
    // in-memory databases cannot use WAL; harmless
  }
}
