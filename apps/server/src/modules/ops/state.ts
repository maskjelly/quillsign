import type { Deps } from '../../platform/context'
import type { OrphanSweepReport } from './types'

// In-process results of the latest ops checks, per app instance (keyed by deps, so parallel test apps never share).
// The public /api/health reads only the stuck boolean from here; it never queries for it.

interface OpsState {
  /** null until the first stuck-envelope check has run. */
  stuckEnvelopes: boolean | null
  lastSweep: OrphanSweepReport | null
}

const states = new WeakMap<Deps, OpsState>()

export function opsState(deps: Deps): OpsState {
  let s = states.get(deps)
  if (!s) {
    s = { stuckEnvelopes: null, lastSweep: null }
    states.set(deps, s)
  }
  return s
}
