import { BlobNotFoundError } from '@vercel/blob'
import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../config'
import { AppError } from '../errors'
import { createBlobStorage, type BlobClient } from './blob'
import { createStorage, storageKeys } from './index'

// In-memory stand-in for @vercel/blob's put/get/del/list: no network, same shapes.
function fakeClient(opts: { chunkSize?: number; truncate?: boolean; pageSize?: number } = {}) {
  const store = new Map<string, { bytes: Uint8Array; contentType: string; uploadedAt: Date }>()
  const client = {
    put: vi.fn(async (pathname: string, body: unknown, o: Record<string, unknown>) => {
      if (store.has(pathname) && !o.allowOverwrite) throw new Error('BlobError: This blob already exists')
      store.set(pathname, { bytes: new Uint8Array(body as Buffer), contentType: String(o.contentType), uploadedAt: new Date(1_700_000_000_000) })
      return { pathname, url: `https://store.private.blob.vercel-storage.com/${pathname}` }
    }),
    get: vi.fn(async (pathname: string) => {
      const b = store.get(pathname)
      if (!b) return null
      const size = opts.chunkSize ?? b.bytes.byteLength
      const sent = opts.truncate ? b.bytes.subarray(0, b.bytes.byteLength - 1) : b.bytes
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          for (let i = 0; i < sent.byteLength; i += size) c.enqueue(sent.slice(i, i + size))
          c.close()
        },
      })
      return { statusCode: 200, stream, headers: new Headers(), blob: { pathname, size: b.bytes.byteLength, contentType: b.contentType } }
    }),
    del: vi.fn(async (pathname: string) => {
      store.delete(pathname)
    }),
    list: vi.fn(async (o: { cursor?: string } = {}) => {
      const all = [...store.entries()].map(([pathname, b]) => ({ pathname, size: b.bytes.byteLength, uploadedAt: b.uploadedAt }))
      const per = opts.pageSize ?? 1000
      const start = Number(o.cursor ?? 0)
      const blobs = all.slice(start, start + per)
      const hasMore = start + per < all.length
      return { blobs, hasMore, cursor: hasMore ? String(start + per) : undefined }
    }),
  }
  return { client, store, typed: client as unknown as BlobClient }
}

const key = storageKeys.document('env_1', 'doc_1')

describe('blob storage', () => {
  it('round-trips bytes as a private, unsuffixed, overwritable blob keyed by the storage key', async () => {
    const { client, typed } = fakeClient({ chunkSize: 3 })
    const s = createBlobStorage({ token: 'tok', client: typed })
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    await s.put(key, bytes, 'application/pdf')
    expect(client.put).toHaveBeenCalledWith(key, expect.any(Buffer), {
      access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/pdf', token: 'tok',
    })
    // Multi-chunk stream is reassembled to the full bytes (integrity re-hash needs all of them).
    expect(await s.get(key)).toEqual(bytes)
    expect(client.get).toHaveBeenCalledWith(key, { access: 'private', useCache: false, token: 'tok' })
    await s.put(key, new Uint8Array([9]), 'application/pdf')
    expect(await s.get(key)).toEqual(new Uint8Array([9]))
  })

  it('maps missing blobs to AppError not_found (null result or BlobNotFoundError)', async () => {
    const { client, typed } = fakeClient()
    const s = createBlobStorage({ token: 'tok', client: typed })
    await expect(s.get(key)).rejects.toMatchObject({ code: 'not_found' })
    client.get.mockRejectedValueOnce(new BlobNotFoundError())
    const err = await s.get(key).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppError)
    expect(err).toMatchObject({ code: 'not_found' })
  })

  it('refuses a truncated body instead of returning partial bytes', async () => {
    const { typed } = fakeClient({ truncate: true })
    const s = createBlobStorage({ token: 'tok', client: typed })
    await s.put(key, new Uint8Array([1, 2, 3]), 'application/pdf')
    await expect(s.get(key)).rejects.toThrow(/2 of 3 bytes/)
  })

  it('delete is idempotent', async () => {
    const { client, typed } = fakeClient()
    const s = createBlobStorage({ token: 'tok', client: typed })
    await s.put(key, new Uint8Array([1]), 'application/pdf')
    await s.delete(key)
    await s.delete(key)
    client.del.mockRejectedValueOnce(new BlobNotFoundError())
    await expect(s.delete(key)).resolves.toBeUndefined()
    await expect(s.get(key)).rejects.toMatchObject({ code: 'not_found' })
    client.del.mockRejectedValueOnce(new Error('boom'))
    await expect(s.delete(key)).rejects.toThrow('boom')
  })

  it('rejects invalid keys before any network call', async () => {
    const { client, typed } = fakeClient()
    const s = createBlobStorage({ token: 'tok', client: typed })
    await expect(s.put('../etc/passwd', new Uint8Array(), 'x')).rejects.toThrow(/Invalid storage key/)
    await expect(s.get('/abs')).rejects.toThrow(/Invalid storage key/)
    expect(client.put).not.toHaveBeenCalled()
    expect(client.get).not.toHaveBeenCalled()
  })

  it('lists every page and skips non-key pathnames', async () => {
    const { store, typed } = fakeClient({ pageSize: 2 })
    const s = createBlobStorage({ token: 'tok', client: typed })
    for (const k of ['documents/a/1.pdf', 'completed/b.pdf', 'certificates/c.pdf']) await s.put(k, new Uint8Array([1, 2]), 'application/pdf')
    store.set('Weird Upload.PDF', { bytes: new Uint8Array([1]), contentType: 'x', uploadedAt: new Date() })
    const listed = []
    for await (const b of s.list!()) listed.push(b)
    expect(listed.map((b) => b.key).sort()).toEqual(['certificates/c.pdf', 'completed/b.pdf', 'documents/a/1.pdf'])
    expect(listed[0]).toMatchObject({ sizeBytes: 2, modifiedAt: new Date(1_700_000_000_000) })
  })
})

describe('storage driver config', () => {
  it('fails fast when blob is selected without BLOB_READ_WRITE_TOKEN', () => {
    expect(() => loadConfig({ NODE_ENV: 'test', STORAGE_DRIVER: 'blob' })).toThrow(/BLOB_READ_WRITE_TOKEN is required when STORAGE_DRIVER=blob/)
  })

  it('selects the blob adapter when configured, fs by default', async () => {
    const { client, typed } = fakeClient()
    const config = loadConfig({ NODE_ENV: 'test', STORAGE_DRIVER: 'blob', BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_test' })
    expect(config.storageDriver).toBe('blob')
    const s = createStorage(config, { blobClient: typed })
    await s.put(key, new Uint8Array([1]), 'application/pdf')
    expect(client.put).toHaveBeenCalledOnce()
    expect(loadConfig({ NODE_ENV: 'test' }).storageDriver).toBe('fs')
  })
})
