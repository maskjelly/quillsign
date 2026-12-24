import { z } from 'zod'

/** POST /api/admin/orphan-sweep body. dryRun defaults to ORPHAN_SWEEP_DRY_RUN. */
export const runOrphanSweepRequestSchema = z.strictObject({
  dryRun: z.boolean().optional().meta({ description: 'Only report what would be deleted. Defaults to ORPHAN_SWEEP_DRY_RUN.' }),
})
