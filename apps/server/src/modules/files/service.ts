import { newId, sha256Hex } from '@quillsign/core'
import { eq, inArray } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { files } from './schema'

// FileService (internal, no routes): every stored blob gets a `files` row with its SHA-256.
// Keys come from storageKeys in platform/storage (never from client input).

export interface StoredFile { id: string; storageKey: string; sha256: string; sizeBytes: number; contentType: string }

/**
 * Store a blob and its `files` row. Never leaves a blob without a row (#119): a key that already has a row is
 * refused before anything is written (the put would overwrite bytes another row vouches for), and when the
 * row insert fails the blob just written is deleted again and the insert error rethrown. A row inserted in a
 * caller's transaction that later rolls back can still strand the blob: the orphan sweep (#194) covers that.
 */
export async function storeFile(
  deps: Pick<Deps, 'storage' | 'clock' | 'log'>,
  db: Db | Tx,
  input: { workspaceId: string; storageKey: string; bytes: Uint8Array; contentType: string },
): Promise<StoredFile> {
  if (await keyInUse(db, input.storageKey)) throw new Error(`storeFile: storage key ${input.storageKey} already has a files row`)
  const sha256 = await sha256Hex(input.bytes)
  await deps.storage.put(input.storageKey, input.bytes, input.contentType)
  const row = {
    id: newId('fil'),
    workspaceId: input.workspaceId,
    storageKey: input.storageKey,
    contentType: input.contentType,
    sizeBytes: input.bytes.byteLength,
    sha256,
    createdAt: deps.clock(),
  }
  try {
    await db.insert(files).values(row)
  } catch (err) {
    await discardUnreferencedBlob(deps, db, input.storageKey)
    throw err
  }
  return row
}

async function keyInUse(db: Db | Tx, storageKey: string): Promise<boolean> {
  const [row] = await db.select({ id: files.id }).from(files).where(eq(files.storageKey, storageKey)).limit(1)
  return !!row
}

/** Delete a blob whose row insert failed, unless a row (e.g. a concurrent store of the same key) now owns it. */
async function discardUnreferencedBlob(deps: Pick<Deps, 'storage' | 'log'>, db: Db | Tx, storageKey: string): Promise<void> {
  try {
    if (await keyInUse(db, storageKey)) {
      deps.log.warn('storeFile: insert failed but another row owns the key; blob kept', { storageKey })
      return
    }
    await deps.storage.delete(storageKey)
  } catch (cleanupErr) {
    // e.g. Postgres refuses queries in an aborted transaction: leave it to the orphan sweep (#194)
    deps.log.warn('storeFile: blob of a failed insert not deleted', { storageKey, err: cleanupErr })
  }
}

/**
 * Stored bytes did not hash to their recorded SHA-256 (task #195, security #84): storage-only tampering or
 * corruption. Never serve, stamp or mail such bytes. Responds 500 integrity_failed; the digests stay server-side.
 */
export class FileIntegrityError extends AppError {
  readonly fileId: string
  readonly storageKey: string
  readonly expectedSha256: string
  readonly actualSha256: string
  constructor(input: { fileId: string; storageKey: string; expectedSha256: string; actualSha256: string }) {
    super(
      'integrity_failed',
      'This file failed its integrity check, so it was not served. The workspace has been alerted; please contact the sender.',
      { fileId: input.fileId },
    )
    this.name = 'FileIntegrityError'
    this.fileId = input.fileId
    this.storageKey = input.storageKey
    this.expectedSha256 = input.expectedSha256
    this.actualSha256 = input.actualSha256
  }
}

export interface ReadFileOptions {
  /**
   * The digest the domain row recorded for these bytes (documents.sha256, envelopes.completedSha256, …). The
   * bytes must match it as well as the files row, so a rewritten files row alone cannot pass.
   */
  expectSha256?: string | null
}

/**
 * Read a blob and verify it: the bytes are hashed on every read (the read already loads them, and Web Crypto
 * digests off the event loop) and must match the files row and `opts.expectSha256`. No per-process cache: a
 * cache keyed on size/mtime is exactly what a careful tamperer preserves. Throws FileIntegrityError on mismatch.
 */
export async function readFileById(deps: Pick<Deps, 'storage' | 'log'>, db: Db | Tx, fileId: string, opts: ReadFileOptions = {}) {
  const [row] = await db.select().from(files).where(eq(files.id, fileId)).limit(1)
  if (!row) throw new AppError('not_found', 'File not found.')
  if (row.purgedAt) {
    throw new AppError('document_purged', 'This file was deleted under the workspace’s document retention policy. Its fingerprint and audit trail are kept.', {
      purgedAt: row.purgedAt.toISOString(),
    })
  }
  const bytes = await deps.storage.get(row.storageKey)
  const actualSha256 = await sha256Hex(bytes)
  const mismatch = [row.sha256, opts.expectSha256].find((e): e is string => typeof e === 'string' && e !== actualSha256)
  if (mismatch !== undefined) {
    const err = new FileIntegrityError({ fileId: row.id, storageKey: row.storageKey, expectedSha256: mismatch, actualSha256 })
    deps.log.error('FILE INTEGRITY FAILURE: stored bytes do not match the recorded SHA-256; refusing to use them', {
      alert: 'file_integrity',
      fileId: row.id,
      workspaceId: row.workspaceId,
      storageKey: row.storageKey,
      filesSha256: row.sha256,
      recordedSha256: opts.expectSha256 ?? null,
      actualSha256,
      sizeBytes: bytes.byteLength,
      recordedSizeBytes: row.sizeBytes,
    })
    throw err
  }
  return { file: row, bytes }
}

/** Delete file rows and their blobs (draft cleanup). Rows go first; a leftover blob is harmless, a dangling row is not. */
export async function deleteFiles(deps: Pick<Deps, 'storage' | 'log'>, db: Db | Tx, fileIds: string[]): Promise<void> {
  if (fileIds.length === 0) return
  const rows = await db.select({ id: files.id, storageKey: files.storageKey }).from(files).where(inArray(files.id, fileIds))
  await db.delete(files).where(inArray(files.id, fileIds))
  for (const r of rows) {
    await deps.storage.delete(r.storageKey).catch((err) => deps.log.warn('blob delete failed', { fileId: r.id, err }))
  }
}

/** Remove a file row (and blob) by its storage key, if present: lets idempotent jobs re-store fixed keys. */
export async function deleteFileByKey(deps: Pick<Deps, 'storage' | 'log'>, db: Db | Tx, storageKey: string): Promise<void> {
  const [row] = await db.select({ id: files.id }).from(files).where(eq(files.storageKey, storageKey)).limit(1)
  if (row) await deleteFiles(deps, db, [row.id])
}
