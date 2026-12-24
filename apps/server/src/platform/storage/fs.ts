import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '../errors'
import type { Storage } from './index'
import { assertStorageKey } from './keys'

/** Local disk storage under `${DATA_DIR}/files`. Every resolved path must stay inside the root. */
export function createFsStorage(root: string): Storage {
  const base = path.resolve(root)
  const resolve = (key: string) => {
    assertStorageKey(key)
    const full = path.resolve(base, key)
    if (!full.startsWith(base + path.sep)) throw new Error(`Storage key escapes root: ${JSON.stringify(key)}`)
    return full
  }
  return {
    async put(key, bytes) {
      const full = resolve(key)
      await mkdir(path.dirname(full), { recursive: true })
      // Write then rename so readers never see a partial file.
      const tmp = `${full}.${process.pid}.${Date.now()}.tmp`
      await writeFile(tmp, bytes)
      await rename(tmp, full)
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(resolve(key)))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('not_found', 'File not found.')
        throw err
      }
    },
    async delete(key) {
      await rm(resolve(key), { force: true })
    },
  }
}
