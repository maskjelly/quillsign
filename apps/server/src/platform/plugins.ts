import type { Logger } from './logger'
import type { QuillsignPlugin } from './plugin-api'

/**
 * Load the commercial plugin if it is installed (docs/ARCHITECTURE.md §9.3). A community-only build
 * (ee/ deleted) has no @quillsign/ee-server package; the server then runs with community defaults.
 * Set QUILLSIGN_DISABLE_EE=1 to force community behaviour with ee/ present.
 */
export async function loadPlugins(log: Logger): Promise<QuillsignPlugin[]> {
  if (process.env.QUILLSIGN_DISABLE_EE === '1') return []
  try {
    // Literal specifier so the production bundle includes ee/ when it exists (build.mjs marks it external
    // when ee/ is absent). @ts-ignore: the package is optional and missing in community-only checkouts.
    // The one sanctioned community->ee reference: an optional dynamic import (decision arch:entitlements).
    /* oxlint-disable no-restricted-imports */
    // @ts-ignore
    const mod = (await import('@quillsign/ee-server')) as { default?: QuillsignPlugin }
    /* oxlint-enable no-restricted-imports */
    if (!mod.default || typeof mod.default.register !== 'function') {
      log.warn('ee plugin has no default QuillsignPlugin export; ignoring it')
      return []
    }
    return [mod.default]
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
      log.info('commercial plugin not installed; running Community edition')
      return []
    }
    throw err
  }
}
