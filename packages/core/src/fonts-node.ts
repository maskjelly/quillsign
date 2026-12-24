import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FontSet } from './pdf/fonts'

// Node-only helpers (the single core file allowed to touch node:*; decision arch:layout). Import it as
// '@quillsign/core/fonts-node' from the server and tests, never from browser code.

/**
 * Bundled fonts (SIL OFL 1.1, licence files alongside in packages/core/assets/fonts). Design v2 (DESIGN.md
 * §5.13): Inter Display SemiBold title, Inter Regular/SemiBold text, Geist Mono for ids and hashes, Noto Sans
 * for scripts Inter does not cover.
 */
export const FONT_FILES = {
  unicode: ['NotoSans-Regular.ttf'],
  display: 'InterDisplay-SemiBold.ttf',
  ui: 'Inter-Regular.ttf',
  uiMedium: 'Inter-SemiBold.ttf',
  mono: 'GeistMono-Regular.ttf',
} as const

/**
 * Directory holding the bundled fonts. In the repo this is packages/core/assets/fonts. When the server
 * is bundled (apps/server/dist/main.js) import.meta.url points into dist/, so the build must copy the
 * fonts to dist/assets/fonts; QUILLSIGN_FONTS_DIR overrides both.
 */
export function fontsDir(): string {
  const candidates = [
    process.env.QUILLSIGN_FONTS_DIR,
    fileURLToPath(new URL('../assets/fonts', import.meta.url)),
    fileURLToPath(new URL('./assets/fonts', import.meta.url)),
  ].filter((d): d is string => !!d)
  return candidates.find((d) => existsSync(path.join(d, FONT_FILES.ui))) ?? candidates[0]!
}

export function fontPath(file: string): string {
  return path.join(fontsDir(), file)
}

let cached: Promise<FontSet> | null = null

/**
 * Read the bundled FontSet once per process (stamping + certificate). A missing font file never fails
 * completion: it is left out (standard PDF fonts are used instead) and reported once via `onMissing`
 * (default console.warn), so a packaging mistake degrades typography instead of blocking signatures.
 */
export function loadFontSet(onMissing: (message: string) => void = (m) => console.warn(m)): Promise<FontSet> {
  cached ??= (async () => {
    const missing: string[] = []
    const read = async (f: string) => {
      try {
        return new Uint8Array(await readFile(fontPath(f)))
      } catch {
        missing.push(f)
        return undefined
      }
    }
    const [display, ui, uiMedium, mono, ...unicode] = await Promise.all([
      read(FONT_FILES.display), read(FONT_FILES.ui), read(FONT_FILES.uiMedium), read(FONT_FILES.mono),
      ...FONT_FILES.unicode.map(read),
    ])
    if (missing.length) onMissing(`@quillsign/core: font files not found in ${fontsDir()}: ${missing.join(', ')}; using standard PDF fonts`)
    const set: FontSet = { unicode: unicode.filter((u) => u !== undefined) }
    if (display) set.display = display
    if (ui) set.ui = ui
    if (uiMedium) set.uiMedium = uiMedium
    if (mono) set.mono = mono
    return set
  })()
  return cached
}

/** Shared PDF fixtures for server and e2e tests (packages/core/test-fixtures). */
export type FixtureName = 'simple' | 'rotated-90' | 'rotated-270' | 'cropbox-offset' | 'multi-page' | 'encrypted'

export function fixturePath(name: FixtureName): string {
  return fileURLToPath(new URL(`../test-fixtures/${name}.pdf`, import.meta.url))
}

export async function readFixture(name: FixtureName): Promise<Uint8Array> {
  return new Uint8Array(await readFile(fixturePath(name)))
}
