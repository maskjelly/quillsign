// Sample PDFs for tests: e2e/fixtures (realistic documents) and packages/core/test-fixtures
// (geometry edge cases). See e2e/fixtures/README.md.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../../tools/instance.ts'

export const E2E_FIXTURES = ['sample-agreement.pdf', 'sample-one-page.pdf', 'not-a-pdf.pdf'] as const
export const CORE_FIXTURES = [
  'simple.pdf', 'multi-page.pdf', 'rotated-90.pdf', 'rotated-270.pdf', 'cropbox-offset.pdf', 'encrypted.pdf',
] as const
export type FixtureName = (typeof E2E_FIXTURES)[number] | (typeof CORE_FIXTURES)[number]

export function fixturePath(name: FixtureName): string {
  if ((E2E_FIXTURES as readonly string[]).includes(name)) return path.join(repoRoot, 'e2e', 'fixtures', name)
  if ((CORE_FIXTURES as readonly string[]).includes(name)) return path.join(repoRoot, 'packages', 'core', 'test-fixtures', name)
  throw new Error(`unknown fixture ${name}`)
}

export function fixtureBytes(name: FixtureName): Uint8Array {
  return new Uint8Array(readFileSync(fixturePath(name)))
}

/** For page.setInputFiles / Playwright file choosers. */
export function fixtureFile(name: FixtureName, as: string = name) {
  return { name: as, mimeType: 'application/pdf', buffer: Buffer.from(fixtureBytes(name)) }
}
