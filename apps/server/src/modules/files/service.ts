import { newId, sha256Hex } from '@quillsign/core'
import { eq, inArray } from 'drizzle-orm'
import type { Deps } from '../../platform/context'
import type { Db, Tx } from '../../platform/db'
import { AppError } from '../../platform/errors'
import { files } from './schema'

// FileService (internal, no routes): every stored blob gets a `files` row with its SHA-256.
// Keys come from storageKeys in platform/storage (never from client input).

export interface StoredFile { id: string; storageKey: string; sha256: string; sizeBytes: number; contentType: string }

export async function storeFile(
  deps: Pick<Deps, 'storage' | 'clock'>,
  db: Db | Tx,
  input: { workspaceId: string; storageKey: string; bytes: Uint8Array; contentType: string },
): Promise<StoredFile> {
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
  await db.insert(files).values(row)
  return row
}

export async function readFileById(deps: Pick<Deps, 'storage'>, db: Db | Tx, fileId: string) {
  const [row] = await db.select().from(files).where(eq(files.id, fileId)).limit(1)
  if (!row) throw new AppError('not_found', 'File not found.')
  if (row.purgedAt) {
    throw new AppError('document_purged', 'This file was deleted under the workspace’s document retention policy. Its fingerprint and audit trail are kept.', {
      purgedAt: row.purgedAt.toISOString(),
    })
  }
  return { file: row, bytes: await deps.storage.get(row.storageKey) }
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
