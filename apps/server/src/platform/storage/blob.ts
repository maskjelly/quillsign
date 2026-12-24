import * as vercelBlob from '@vercel/blob'
import { BlobNotFoundError } from '@vercel/blob'
import { AppError } from '../errors'
import type { Storage, StoredBlob } from './index'
import { assertStorageKey } from './keys'

/** The subset of @vercel/blob this adapter uses; injectable so tests never touch the network. */
export type BlobClient = Pick<typeof vercelBlob, 'put' | 'get' | 'del' | 'list'>

export interface BlobStorageOptions {
  /** Read-write token of a private Vercel Blob store (BLOB_READ_WRITE_TOKEN). */
  token: string
  client?: BlobClient
}

/**
 * Private Vercel Blob storage. Pathnames are the storage keys verbatim (no random suffix), so keys.ts layout
 * maps 1:1 onto the store. Semantics match fs.ts: a put is a single atomic object write (readers see the old
 * or the new blob, never a partial one), get returns the full bytes or throws AppError not_found, delete is
 * idempotent, and list skips anything that is not a valid storage key.
 */
export function createBlobStorage(opts: BlobStorageOptions): Storage {
  const client = opts.client ?? vercelBlob
  const { token } = opts
  return {
    async put(key, bytes, contentType) {
      assertStorageKey(key)
      await client.put(key, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
        access: 'private',
        addRandomSuffix: false,
        // fs.ts overwrites in place (write + rename); match it.
        allowOverwrite: true,
        contentType,
        token,
      })
    },
    async get(key) {
      assertStorageKey(key)
      let res
      try {
        // Bypass the CDN cache: callers re-hash what they read (files/integrity.ts), so a read right after an
        // overwrite must see the new bytes.
        res = await client.get(key, { access: 'private', useCache: false, token })
      } catch (err) {
        if (err instanceof BlobNotFoundError) throw new AppError('not_found', 'File not found.')
        throw err
      }
      if (!res || res.statusCode !== 200 || !res.stream) throw new AppError('not_found', 'File not found.')
      const bytes = await readAll(res.stream)
      // A truncated body must never reach the integrity check as "the file": fail loudly instead.
      if (typeof res.blob.size === 'number' && bytes.byteLength !== res.blob.size) {
        throw new Error(`Blob read for ${JSON.stringify(key)} returned ${bytes.byteLength} of ${res.blob.size} bytes`)
      }
      return bytes
    },
    async delete(key) {
      assertStorageKey(key)
      try {
        await client.del(key, { token })
      } catch (err) {
        if (err instanceof BlobNotFoundError) return
        throw err
      }
    },
    async *list(): AsyncGenerator<StoredBlob> {
      let cursor: string | undefined
      do {
        const page = await client.list({ token, limit: 1000, ...(cursor ? { cursor } : {}) })
        for (const b of page.blobs) {
          try {
            assertStorageKey(b.pathname)
          } catch {
            continue
          }
          yield { key: b.pathname, sizeBytes: b.size, modifiedAt: new Date(b.uploadedAt) }
        }
        cursor = page.hasMore ? page.cursor : undefined
      } while (cursor)
    },
  }
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.byteLength
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}
