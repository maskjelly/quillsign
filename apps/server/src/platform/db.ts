import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { ConnectionPool, Sqlite3Client } from '@libsql/client/sqlite3'
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql'
import * as schema from '../db/schema'

// Drizzle over libsql (decision arch:db). Always await queries; transactions: db.transaction(async (tx) => …).
//
// Connection settings. libsql's local client keeps a pool of up to 20 SQLite connections: every query borrows
// one and every transaction holds one until it settles, opening new connections on demand (and again after a
// broken one is dropped). PRAGMA foreign_keys and busy_timeout are per-connection, so running them once through
// client.execute() configured only whichever connection served that call; the rest ran with cascades off and
// failed concurrent BEGINs with SQLITE_BUSY at once. createDb therefore gives the client a pool that configures
// each connection when it is opened, before anyone can use it. db.transaction() is BEGIN IMMEDIATE (libsql's
// "write" mode), so writers queue on busy_timeout for the single SQLite write lock instead of failing, and WAL
// keeps readers running alongside them.

/** How long a statement waits for another connection's lock before failing with SQLITE_BUSY. */
export const BUSY_TIMEOUT_MS = 5000

const CONNECTION_PRAGMAS = `PRAGMA foreign_keys = ON; PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`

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
  const file = localSqlitePath(url)
  if (file !== null && file !== MEMORY) mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  const client = file === null ? createClient({ url }) : createLocalClient(file)
  const db = drizzle(client, { schema })
  return { db, client, close: () => client.close() }
}

/**
 * Connection-level setup for clients that createDb does not pool itself (remote libsql/http URLs). Local file and
 * in-memory databases are already configured on every connection by createDb, so calling this is harmless there.
 */
export async function configureSqlite(client: Client): Promise<void> {
  await client.execute('PRAGMA foreign_keys = ON')
  await client.execute(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
  try {
    await client.execute('PRAGMA journal_mode = WAL')
  } catch {
    // in-memory databases cannot use WAL; harmless
  }
}

// ── local SQLite client ─────────────────────────────────────────────────────────────────────────────────────

const MEMORY = 'file::memory:'
const MAX_CONNECTIONS = 20 // libsql's default concurrency

/** The structural slice of a libsql `Database` connection this file touches. */
interface RawConnection {
  open: boolean
  exec(sql: string): unknown
  close(): void
}

/** A libsql connection pool that applies CONNECTION_PRAGMAS to each connection the first time it is handed out. */
class ConfiguredPool extends ConnectionPool {
  readonly #configured = new WeakSet<object>()

  override acquireSync(forTransaction?: boolean) {
    return this.#configure(super.acquireSync(forTransaction))
  }

  // acquire() opens new connections through acquireSync, but re-checking here keeps the guarantee even if a
  // future libsql version opens them some other way. The WeakSet makes the second check free.
  override async acquire(forTransaction?: boolean) {
    return this.#configure(await super.acquire(forTransaction))
  }

  #configure<T extends RawConnection>(conn: T): T {
    if (this.#configured.has(conn)) return conn
    try {
      conn.exec(CONNECTION_PRAGMAS)
    } catch (err) {
      // Never hand out (or pool) a connection without its settings: close it so release() drops it.
      try {
        conn.close()
      } catch {
        // already unusable
      }
      this.release(conn as never)
      throw err
    }
    this.#configured.add(conn)
    return conn
  }
}

function createLocalClient(file: string): Client {
  const inMemory = file === MEMORY
  // An in-memory database lives on the connection that opened it, so it must stay a single connection.
  const pool = new ConfiguredPool(file, { timeout: BUSY_TIMEOUT_MS }, inMemory ? 1 : MAX_CONNECTIONS)
  // Open the first connection now so a bad path fails at startup, and switch the file to WAL (persistent in the
  // database file, so later connections inherit it; in-memory databases report "memory" and stay that way).
  try {
    const first = pool.acquireSync()
    try {
      if (!inMemory) first.exec('PRAGMA journal_mode = WAL')
    } finally {
      pool.release(first)
    }
  } catch (err) {
    pool.close()
    throw err
  }
  return new Sqlite3Client(pool, 'number')
}

/**
 * The SQLite path for a local `file:` / `:memory:` URL (percent-decoded, as libsql does), or null for remote
 * URLs, which go through libsql's stock createClient.
 */
export function localSqlitePath(url: string): string | null {
  if (url === ':memory:') return MEMORY
  if (!/^file:/i.test(url)) return null
  let rest = url.slice('file:'.length)
  if (/[?#]/.test(rest)) throw new Error('DATABASE_URL: query parameters and fragments are not supported for file: URLs')
  if (rest.startsWith('//')) {
    // file://localhost/abs/path or file:///abs/path
    const slash = rest.indexOf('/', 2)
    const host = rest.slice(2, slash === -1 ? undefined : slash).toLowerCase()
    if (host !== '' && host !== 'localhost') {
      throw new Error(`DATABASE_URL: file: URL has a host (${host}); use file:/absolute/path.db or file:relative/path.db`)
    }
    rest = slash === -1 ? '' : rest.slice(slash)
  }
  let decoded: string
  try {
    decoded = decodeURIComponent(rest)
  } catch {
    decoded = rest
  }
  if (decoded === '') throw new Error('DATABASE_URL: file: URL has no path')
  return decoded === ':memory:' ? MEMORY : decoded
}
