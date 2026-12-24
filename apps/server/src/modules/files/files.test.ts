import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../platform/db'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { files } from './schema'
import { storeFile } from './service'

// #119: storeFile never leaves a blob without a files row, and never overwrites bytes another row vouches for.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const KEY = 'branding/ws_test/logo.png'
const bytes = (s: string) => new TextEncoder().encode(s)
const input = (body: string) => ({ workspaceId: dana.workspaceId, storageKey: KEY, bytes: bytes(body), contentType: 'image/png' })

/** The real db, except that inserts throw (after running `before`, e.g. a concurrent writer's insert). */
function dbWithFailingInsert(before?: () => Promise<void>): Db {
  const real = t.deps.db
  return Object.assign(Object.create(real) as Db, {
    insert: () => ({
      values: async () => {
        await before?.()
        throw new Error('insert failed: disk I/O error')
      },
    }),
  })
}

async function blobExists(key: string): Promise<boolean> {
  return t.deps.storage.get(key).then(
    () => true,
    () => false,
  )
}

const rowsFor = (key: string) => t.deps.db.select().from(files).where(eq(files.storageKey, key))

describe('storeFile (#119)', () => {
  it('stores the blob and its row', async () => {
    const stored = await storeFile(t.deps, t.deps.db, input('logo'))
    expect(await t.deps.storage.get(KEY)).toEqual(bytes('logo'))
    expect(await rowsFor(KEY)).toEqual([expect.objectContaining({ id: stored.id, sha256: stored.sha256, sizeBytes: 4 })])
  })

  it('deletes the blob it just wrote when the row insert fails, and rethrows the insert error', async () => {
    await expect(storeFile(t.deps, dbWithFailingInsert(), input('logo'))).rejects.toThrow('insert failed: disk I/O error')
    expect(await blobExists(KEY)).toBe(false)
    expect(await rowsFor(KEY)).toHaveLength(0)
  })

  it('still rethrows the insert error when deleting the blob fails too', async () => {
    const deps = { ...t.deps, storage: { ...t.deps.storage, delete: async () => Promise.reject(new Error('EACCES')) } }
    await expect(storeFile(deps, dbWithFailingInsert(), input('logo'))).rejects.toThrow('insert failed: disk I/O error')
  })

  it('keeps the blob when a concurrent store of the same key won the row', async () => {
    const racer = dbWithFailingInsert(async () => {
      await t.deps.db.insert(files).values({
        id: 'fil_racer', workspaceId: dana.workspaceId, storageKey: KEY, contentType: 'image/png', sizeBytes: 4, sha256: 'x'.repeat(64), createdAt: t.clock(),
      })
    })
    await expect(storeFile(t.deps, racer, input('logo'))).rejects.toThrow('insert failed')
    expect(await blobExists(KEY)).toBe(true) // the winning row points at it
    expect(await rowsFor(KEY)).toEqual([expect.objectContaining({ id: 'fil_racer' })])
  })

  it('refuses a key that already has a row without touching the stored bytes', async () => {
    const first = await storeFile(t.deps, t.deps.db, input('original'))
    await expect(storeFile(t.deps, t.deps.db, input('replacement'))).rejects.toThrow(/already has a files row/)
    expect(await t.deps.storage.get(KEY)).toEqual(bytes('original'))
    expect(await rowsFor(KEY)).toEqual([expect.objectContaining({ id: first.id })])
  })
})
