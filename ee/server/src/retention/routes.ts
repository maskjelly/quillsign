import type { LegalHold, LegalHoldListItem, RetentionPolicyView } from '@quillsign/core'
import { placeLegalHoldRequestSchema, releaseLegalHoldRequestSchema, updateRetentionPolicyRequestSchema } from '@quillsign/core/api/schemas'
import {
  AppError,
  assertFeature,
  createRouter,
  entitlementsForRequest,
  filesPurgedAt,
  loadEnvelopeFor,
  orgActorFor,
  parseJson,
  parseWith,
  requestMeta,
  requireAuth,
  requireWorkspaceRole,
  userActor,
  workspaceRetention,
  type AppEnv,
  type AuthContext,
  type Deps,
} from '@quillsign/server/plugin-api'
import type { Context } from 'hono'
import { z } from 'zod'
import { currentPolicy, holdsForEnvelope, listHolds, placeHold, policyHistory, releaseHold, setPolicy, toLegalHold, toPolicy, type Actor } from './service'

// /api/ee/retention (task #100, decision commercial:retention):
//   GET    /policy                    active policy, effective settings and history (any member)
//   PUT    /policy                    {mode:'plan'|'days'|'forever', days?} (owner/admin + retention_policies)
//   GET    /holds?status=active|all   legal holds of the active workspace (owner/admin)
//   GET    /envelopes/:id/holds       hold history of one envelope (read access)
//   PUT    /envelopes/:id/hold        {reason} place a hold (owner/admin of the envelope's workspace + legal_hold)
//   DELETE /envelopes/:id/hold        {reason?} release it (owner/admin; works without the entitlement, so a
//                                     downgraded workspace can still release holds)

function actorFor(auth: AuthContext): Actor {
  const env = userActor(auth)
  return { userId: auth.userId, label: `${auth.name} <${auth.email}>`, org: orgActorFor(auth), envelope: { type: env.type as 'user' | 'api_key', id: env.id ?? auth.userId, label: env.label } }
}

function assertAdmin(auth: AuthContext) {
  if (auth.role !== 'owner' && auth.role !== 'admin') throw new AppError('forbidden', 'Only workspace owners and admins can manage retention and legal holds.')
}

async function policyView(deps: Deps, workspaceId: string): Promise<RetentionPolicyView> {
  const [policy, history, effective] = await Promise.all([currentPolicy(deps.db, workspaceId), policyHistory(deps.db, workspaceId), workspaceRetention(deps, workspaceId)])
  return { policy: policy ? toPolicy(policy) : null, effective, history: history.map(toPolicy) }
}

/** The envelope, with owner/admin rights in its workspace (foreign ids -> 404). */
async function adminEnvelope(c: Context<AppEnv>) {
  const env = await loadEnvelopeFor(c, c.req.param('id') ?? '', 'read')
  await requireWorkspaceRole(c, env.workspaceId, 'admin')
  return env
}

/** Optional JSON body (DELETE): empty = {}. */
async function optionalJson<S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.output<S>> {
  const raw = (await c.req.text()).trim()
  if (!raw) return parseWith(schema, {})
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    throw new AppError('bad_request', 'The request body is not valid JSON.')
  }
  return parseWith(schema, body)
}

export const listHoldsQuerySchema = z.object({ status: z.enum(['active', 'all']).default('active') })

export function retentionRoutes(deps: Deps) {
  const r = createRouter()

  r.get('/policy', async (c) => {
    const auth = requireAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<RetentionPolicyView>(await policyView(deps, auth.workspaceId))
  })

  r.put('/policy', async (c) => {
    const auth = requireAuth(c)
    assertAdmin(auth)
    assertFeature(await entitlementsForRequest(c), 'retention_policies')
    const input = await parseJson(c, updateRetentionPolicyRequestSchema)
    await setPolicy(deps, auth.workspaceId, actorFor(auth), requestMeta(c), input)
    return c.json<RetentionPolicyView>(await policyView(deps, auth.workspaceId))
  })

  r.get('/holds', async (c) => {
    const auth = requireAuth(c)
    assertAdmin(auth)
    const { status } = parseWith(listHoldsQuerySchema, { status: c.req.query('status') || undefined })
    return c.json<{ items: LegalHoldListItem[] }>({ items: await listHolds(deps.db, auth.workspaceId, { includeReleased: status === 'all', limit: 500 }) })
  })

  r.get('/envelopes/:id/holds', async (c) => {
    const env = await loadEnvelopeFor(c, c.req.param('id'), 'read')
    return c.json<{ items: LegalHold[] }>({ items: await holdsForEnvelope(deps.db, env.id) })
  })

  r.put('/envelopes/:id/hold', async (c) => {
    const env = await adminEnvelope(c)
    assertFeature(await entitlementsForRequest(c, env.workspaceId), 'legal_hold')
    const { reason } = await parseJson(c, placeLegalHoldRequestSchema)
    const purged = (await filesPurgedAt(deps.db, env.id)) !== null
    const hold = await placeHold(deps, env, actorFor(requireAuth(c)), requestMeta(c), reason, purged)
    return c.json<LegalHold>(toLegalHold(hold), 201)
  })

  r.delete('/envelopes/:id/hold', async (c) => {
    const env = await adminEnvelope(c)
    const { reason } = await optionalJson(c, releaseLegalHoldRequestSchema)
    const hold = await releaseHold(deps, env, actorFor(requireAuth(c)), requestMeta(c), reason || null)
    return c.json<LegalHold>(toLegalHold(hold))
  })

  return r
}
