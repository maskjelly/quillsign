import type { Deps } from '../../platform/context'
import { registerJob, registeredJobs } from '../../platform/jobs'
import { sweepOrphanBlobs } from './orphans'
import { checkStuckEnvelopes } from './stuck'

// Operations jobs (task #194). Call registerOpsJobs(config) once from main.ts before startJobs().
//   - stuck-envelopes, every 5 minutes: warn about envelopes stuck completing and nudge completion where it may retry;
//   - orphan-sweep, every ORPHAN_SWEEP_INTERVAL_HOURS (0 = off): delete (or, dry run, list) unreferenced blobs.

export const STUCK_CHECK_EVERY_MS = 5 * 60_000

export function registerOpsJobs(config: Deps['config']): void {
  const names = new Set(registeredJobs().map((j) => j.name))
  if (!names.has('stuck-envelopes')) {
    registerJob({ name: 'stuck-envelopes', everyMs: STUCK_CHECK_EVERY_MS, run: async (deps) => void (await checkStuckEnvelopes(deps, { retry: true })) })
  }
  if (config.orphanSweepIntervalHours > 0 && !names.has('orphan-sweep')) {
    registerJob({ name: 'orphan-sweep', everyMs: Math.round(config.orphanSweepIntervalHours * 3_600_000), run: async (deps) => void (await sweepOrphanBlobs(deps)) })
  }
}
