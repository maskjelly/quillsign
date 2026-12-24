import type { AuthSession, WorkspaceSummary } from '@quillsign/core'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from '../apikeys/middleware'
import { requireAuth } from '../auth/middleware'
import { activateWorkspace, authSessionFor } from '../auth/service'
import { createWorkspaceSchema, emptySchema } from '../auth/validation'
import { requireFeature } from '../entitlements/middleware'
import { createWorkspace, listWorkspacesForUser } from './service'

// /api/workspaces (docs/ARCHITECTURE.md §10.3).
export function workspacesRoutes() {
  const r = createRouter()

  r.get('/', async (c) => {
    const a = requireAuth(c)
    return c.json<{ items: WorkspaceSummary[] }>({ items: await listWorkspacesForUser(c.get('deps').db, a.userId) })
  })

  r.post('/:id/activate', async (c) => {
    // API keys are bound to one workspace and cannot switch (403).
    const a = requireSessionAuth(c)
    await parseJson(c, emptySchema)
    const deps = c.get('deps')
    await activateWorkspace(deps, a.sessionId!, a.userId, c.req.param('id'))
    return c.json<AuthSession>(await authSessionFor(deps, a.userId, c.req.param('id'), a.csrfToken ?? ''))
  })

  // Team workspaces are a commercial feature: 402 feature_locked unless the active workspace has `teams`.
  r.post('/', requireFeature('teams'), async (c) => {
    const a = requireAuth(c)
    const { name } = await parseJson(c, createWorkspaceSchema)
    const deps = c.get('deps')
    const ws = await deps.db.transaction((tx) => createWorkspace(tx, { userId: a.userId, name, kind: 'team', now: deps.clock() }))
    return c.json<WorkspaceSummary>(ws, 201)
  })

  return r
}
