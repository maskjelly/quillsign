import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { findRepoRoot } from '../platform/config'

/** Read a fixture PDF from packages/core/test-fixtures (provided by core task #3). */
export async function fixturePdf(name: string): Promise<Uint8Array> {
  if (!/^[a-z0-9-]+\.pdf$/.test(name)) throw new Error(`Bad fixture name: ${name}`)
  return new Uint8Array(await readFile(path.join(findRepoRoot(), 'packages', 'core', 'test-fixtures', name)))
}
