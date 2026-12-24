import { newId, sha256Hex } from '@quillsign/core'
import { eq } from 'drizzle-orm'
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
  return { file: row, bytes: await deps.storage.get(row.storageKey) }
}
