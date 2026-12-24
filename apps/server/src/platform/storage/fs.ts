import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '../errors'
import type { Storage, StoredBlob } from './index'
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
    async *list() {
      // Depth-first walk; symlinks and other non-regular entries are never followed or listed.
      const walk = async function* (dir: string, prefix: string): AsyncGenerator<StoredBlob> {
        let entries
        try {
          entries = await readdir(dir, { withFileTypes: true })
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
          throw err
        }
        for (const entry of entries) {
          const key = prefix ? `${prefix}/${entry.name}` : entry.name
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) {
            yield* walk(full, key)
          } else if (entry.isFile()) {
            try {
              assertStorageKey(key)
            } catch {
              continue
            }
            const st = await lstat(full).catch(() => null)
            if (st?.isFile()) yield { key, sizeBytes: st.size, modifiedAt: st.mtime }
          }
        }
      }
      yield* walk(base, '')
    },
  }
}
