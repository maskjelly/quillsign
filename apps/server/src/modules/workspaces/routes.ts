import type { AuthSession, WorkspaceSummary } from '@quillsign/core'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from '../apikeys/middleware'
import { requireAuth } from '../auth/middleware'
import { activateWorkspace, authSessionFor, scopeWorkspacesForCaller } from '../auth/service'
import { createWorkspaceSchema, emptySchema } from '../auth/validation'
import { entitlementsForRequest } from '../entitlements/middleware'
import { assertFeature } from '../entitlements/service'
import { createWorkspace, listWorkspacesForUser } from './service'

// /api/workspaces (docs/ARCHITECTURE.md §10.3).
export function workspacesRoutes() {
  const r = createRouter()

  r.get('/', async (c) => {
    const a = requireAuth(c)
    // API keys see only their bound workspace (task #90).
    const items = scopeWorkspacesForCaller(await listWorkspacesForUser(c.get('deps').db, a.userId), a)
    return c.json<{ items: WorkspaceSummary[] }>({ items })
  })

  r.post('/:id/activate', async (c) => {
    // API keys are bound to one workspace and cannot switch (403).
    const a = requireSessionAuth(c)
    await parseJson(c, emptySchema)
    const deps = c.get('deps')
    await activateWorkspace(deps, a.sessionId!, a.userId, c.req.param('id'))
    return c.json<AuthSession>(await authSessionFor(deps, a.userId, c.req.param('id'), a.csrfToken ?? ''))
  })

  // Creating a team workspace (decision #126/#196). Cloud: open on any plan; the new workspace starts on
  // its own (free) subscription and inviting members needs that workspace's own `teams` entitlement
  // (402 feature_locked from the teams API), so nobody pays twice. Self-host: the license decides, so the
  // active workspace must have `teams` (402 feature_locked otherwise).
  // Session-only: a workspace-bound API key cannot create workspaces for its creator (task #90).
  r.post('/', async (c) => {
    const a = requireSessionAuth(c)
    if (c.get('deps').config.mode !== 'cloud') assertFeature(await entitlementsForRequest(c), 'teams')
    const { name } = await parseJson(c, createWorkspaceSchema)
    const deps = c.get('deps')
    const ws = await deps.db.transaction((tx) => createWorkspace(tx, { userId: a.userId, name, kind: 'team', now: deps.clock() }))
    return c.json<WorkspaceSummary>(ws, 201)
  })

  return r
}
