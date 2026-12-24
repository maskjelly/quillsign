import { AsyncLocalStorage } from 'node:async_hooks'
import {
  ConnectionPool,
  LibsqlError,
  Sqlite3Client,
  type Client,
  type InArgs,
  type InStatement,
  type Replicated,
  type ResultSet,
  type Transaction,
  type TransactionMode,
} from '@libsql/client/sqlite3'

// Local SQLite client for createDb (platform/db.ts). Two problems with libsql's stock local client:
//
// 1. Per-connection settings. It pools up to 20 connections, opening them on demand (and again after a broken
//    one is dropped). foreign_keys and busy_timeout are per-connection, so PRAGMAs sent through client.execute()
//    reach only one of them; the others run with cascades off and busy_timeout 0. ConfiguredPool applies them to
//    every connection when it is opened, before anyone can use it.
//
// 2. In-process write contention. libsql runs SQLite synchronously on the event loop. When two connections in
//    this process both want the single SQLite write lock, the loser either fails at once (busy_timeout 0) or
//    busy-waits *on the event loop* (busy_timeout > 0), which stops the lock holder's async transaction from
//    ever reaching COMMIT, so it waits out the full timeout and fails anyway. So writes queue in JS instead:
//    GatedClient lets one write (statement, batch or transaction) run at a time per database, while reads and
//    read transactions use the rest of the pool in parallel (WAL). busy_timeout then only covers locks held by
//    *other processes* (a CLI, drizzle-kit), where waiting is the right thing to do.

/** How long a statement waits for another process's lock before failing with SQLITE_BUSY. */
export const BUSY_TIMEOUT_MS = 5000
/** How long a write may wait for its turn in this process before failing (a stuck transaction, not load). */
export const WRITE_QUEUE_TIMEOUT_MS = 30_000

const CONNECTION_PRAGMAS = `PRAGMA foreign_keys = ON; PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`
export const MEMORY_PATH = 'file::memory:'
const MAX_CONNECTIONS = 20 // libsql's default concurrency

/** The structural slice of a libsql `Database` connection this file touches. */
interface RawConnection {
  exec(sql: string): unknown
  close(): void
}

/** A libsql connection pool that applies CONNECTION_PRAGMAS to each connection the first time it is handed out. */
class ConfiguredPool extends ConnectionPool {
  readonly #configured = new WeakSet<object>()

  override acquireSync(forTransaction?: boolean) {
    return this.#configure(super.acquireSync(forTransaction))
  }

  // acquire() opens new connections through acquireSync; re-checking here keeps the guarantee even if a future
  // libsql version opens them some other way. The WeakSet makes the second check free.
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

/** FIFO async mutex: one holder at a time, waiters time out instead of hanging forever. */
class WriteGate {
  #held = false
  readonly #waiters: Array<{ grant: () => void; timer: NodeJS.Timeout }> = []

  acquire(): Promise<() => void> {
    if (!this.#held) {
      this.#held = true
      return Promise.resolve(this.#releaser())
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        grant: () => {
          clearTimeout(waiter.timer)
          resolve(this.#releaser())
        },
        timer: setTimeout(() => {
          this.#waiters.splice(this.#waiters.indexOf(waiter), 1)
          reject(
            new LibsqlError(
              `Waited ${WRITE_QUEUE_TIMEOUT_MS} ms for the database write lock; a transaction is probably stuck ` +
                '(awaiting something that never settles, or writing through `db` instead of `tx`).',
              'WRITE_QUEUE_TIMEOUT',
            ),
          )
        }, WRITE_QUEUE_TIMEOUT_MS),
      }
      this.#waiters.push(waiter)
    })
  }

  #releaser(): () => void {
    let done = false
    return () => {
      if (done) return
      done = true
      const next = this.#waiters.shift()
      if (next) next.grant()
      else this.#held = false
    }
  }
}

/** Marks the async context of a drizzle db.transaction() callback while it holds the write gate. */
interface TxScope { holding: boolean }
const txScope = new AsyncLocalStorage<TxScope>()

function deadlockError(): LibsqlError {
  return new LibsqlError(
    'This write runs through `db` inside a db.transaction() callback, so it would wait forever for the write ' +
      'lock that transaction holds. Use the `tx` handle passed to the callback.',
    'WRITE_WOULD_DEADLOCK',
  )
}

/**
 * Runs a drizzle transaction so that writes through the outer `db` from inside its callback fail fast with
 * WRITE_WOULD_DEADLOCK instead of hanging. createDb wraps db.transaction with this.
 */
export function inTxScope<T>(run: () => Promise<T>): Promise<T> {
  if (txScope.getStore()?.holding) return Promise.reject(deadlockError())
  return txScope.run({ holding: false }, run)
}

const READ_ONLY_SQL = /^\s*(select|explain)\b/i

function sqlOf(stmt: InStatement): string {
  return typeof stmt === 'string' ? stmt : stmt.sql
}

/** A libsql Client whose writes take turns through a WriteGate (see the header comment). */
class GatedClient implements Client {
  readonly #inner: Client
  readonly #gate = new WriteGate()

  constructor(inner: Client) {
    this.#inner = inner
  }

  get closed(): boolean {
    return this.#inner.closed
  }

  get protocol(): string {
    return this.#inner.protocol
  }

  async #write<T>(run: () => Promise<T>): Promise<T> {
    if (txScope.getStore()?.holding) throw deadlockError()
    const release = await this.#gate.acquire()
    try {
      return await run()
    } finally {
      release()
    }
  }

  execute(stmtOrSql: InStatement, args?: InArgs): Promise<ResultSet> {
    const run = () => (args === undefined ? this.#inner.execute(stmtOrSql) : this.#inner.execute(sqlOf(stmtOrSql), args))
    return READ_ONLY_SQL.test(sqlOf(stmtOrSql)) ? run() : this.#write(run)
  }

  batch(stmts: Array<InStatement | [string, InArgs?]>, mode?: TransactionMode): Promise<Array<ResultSet>> {
    const run = () => this.#inner.batch(stmts, mode)
    return mode === 'read' ? run() : this.#write(run)
  }

  migrate(stmts: Array<InStatement>): Promise<Array<ResultSet>> {
    return this.#write(() => this.#inner.migrate(stmts))
  }

  executeMultiple(sql: string): Promise<void> {
    return this.#write(() => this.#inner.executeMultiple(sql))
  }

  async transaction(mode: TransactionMode = 'write'): Promise<Transaction> {
    if (mode === 'read') return this.#inner.transaction('read')
    const scope = txScope.getStore()
    if (scope?.holding) throw deadlockError()
    const release = await this.#gate.acquire()
    let tx: Transaction
    try {
      tx = await this.#inner.transaction(mode)
    } catch (err) {
      release()
      throw err
    }
    if (scope) scope.holding = true
    return new GatedTransaction(tx, () => {
      if (scope) scope.holding = false
      release()
    })
  }

  sync(): Promise<Replicated> {
    return this.#inner.sync()
  }

  reconnect(): void {
    void this.#inner.reconnect()
  }

  close(): void {
    this.#inner.close()
  }
}

/** Gives the write gate back once the transaction's connection has been returned (commit, rollback or close). */
class GatedTransaction implements Transaction {
  readonly #inner: Transaction
  readonly #settled: () => void

  constructor(inner: Transaction, settled: () => void) {
    this.#inner = inner
    this.#settled = settled
  }

  get closed(): boolean {
    return this.#inner.closed
  }

  execute(stmt: InStatement): Promise<ResultSet> {
    return this.#inner.execute(stmt)
  }

  batch(stmts: Array<InStatement>): Promise<Array<ResultSet>> {
    return this.#inner.batch(stmts)
  }

  executeMultiple(sql: string): Promise<void> {
    return this.#inner.executeMultiple(sql)
  }

  async commit(): Promise<void> {
    try {
      await this.#inner.commit()
    } finally {
      this.#settled()
    }
  }

  async rollback(): Promise<void> {
    try {
      await this.#inner.rollback()
    } finally {
      this.#settled()
    }
  }

  close(): void {
    try {
      this.#inner.close()
    } finally {
      this.#settled()
    }
  }
}

/** A libsql client for a local SQLite file (or MEMORY_PATH) with every connection configured and writes gated. */
export function createLocalClient(file: string): Client {
  const inMemory = file === MEMORY_PATH
  // An in-memory database lives on the connection that opened it, so it must stay a single connection.
  const pool = new ConfiguredPool(file, { timeout: BUSY_TIMEOUT_MS }, inMemory ? 1 : MAX_CONNECTIONS)
  // Open the first connection now so a bad path fails at startup, and switch the file to WAL (stored in the
  // database file, so later connections inherit it; in-memory databases stay in "memory" mode).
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
  return new GatedClient(new Sqlite3Client(pool, 'number'))
}

/**
 * The SQLite path for a local `file:` / `:memory:` URL (percent-decoded, as libsql does), or null for remote
 * URLs, which go through libsql's stock createClient.
 */
export function localSqlitePath(url: string): string | null {
  if (url === ':memory:') return MEMORY_PATH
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
  return decoded === ':memory:' ? MEMORY_PATH : decoded
}
