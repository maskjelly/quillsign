import type { Entitlements, PlanId } from '@quillsign/core'
import {
  AppError,
  createRouter,
  entitlementsFor,
  notFound,
  parseJson,
  requireSessionAuth,
  setSubscription,
  toEntitlementsView,
  workspaces,
  type Deps,
} from '@quillsign/server/plugin-api'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

// Manual cloud plan assignment (docs/ARCHITECTURE.md §10.7, task #10). No billing in v1: an instance
// admin assigns a plan to a workspace. Mounted at /api/ee/admin.

const CLOUD_PLANS = ['free', 'pro', 'team', 'enterprise'] as const satisfies readonly PlanId[]

const assignSchema = z
  .object({
    plan: z.enum(CLOUD_PLANS),
    seats: z.number().int().min(1).max(100_000).optional(),
  })
  .strict()

export function adminPlanRoutes(deps: Deps) {
  const r = createRouter()

  r.put('/workspaces/:id/plan', async (c) => {
    const auth = requireSessionAuth(c)
    if (!auth.isInstanceAdmin) throw new AppError('forbidden', 'Only instance administrators can assign plans.')
    if (deps.config.mode !== 'cloud') {
      throw new AppError('invalid_state', 'Plans are assigned in cloud mode only. Self-hosted instances use a license key (QUILLSIGN_LICENSE_KEY).')
    }
    const body = await parseJson(c, assignSchema)
    const workspaceId = c.req.param('id')
    const [ws] = await deps.db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1)
    if (!ws) throw notFound('Workspace not found.')

    const seats = body.plan === 'team' ? Math.max(2, body.seats ?? 2) : (body.seats ?? null)
    await setSubscription(deps, workspaceId, { plan: body.plan, seats, provider: 'manual' })
    deps.log.info('plan assigned', { workspaceId, plan: body.plan, seats, by: auth.userId })
    return c.json<Entitlements>(await toEntitlementsView(await entitlementsFor(deps, workspaceId)))
  })

  return r
}
