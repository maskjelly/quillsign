import type { ApiKey, CreateApiKeyResponse } from '@quillsign/core'
import { z } from 'zod'
import { AppError } from '../../platform/errors'
import { recordOrgEventFor } from '../../platform/org-audit'
import { createRouter } from '../../platform/router'
import { parseJson } from '../../platform/validate'
import { requireSessionAuth } from './middleware'
import { createApiKey, listApiKeys, revokeApiKey } from './service'

// /api/api-keys (docs/ARCHITECTURE.md §10.8, v1.x). Owner: task #41. Session only: keys cannot manage keys.

const createSchema = z.object({ name: z.string().trim().min(1, 'Give the key a name.').max(80) }).strict()

/** Viewers are read-only in a workspace: they may list keys but not create or revoke them. */
function assertCanManage(role: string) {
  if (role === 'viewer') throw new AppError('forbidden', 'Viewers cannot create or revoke API keys.')
}

export function apikeysRoutes() {
  const r = createRouter()

  r.get('/', async (c) => {
    const auth = requireSessionAuth(c)
    c.header('Cache-Control', 'private, no-store')
    return c.json<{ items: ApiKey[] }>({ items: await listApiKeys(c.get('deps'), auth.workspaceId) })
  })

  r.post('/', async (c) => {
    const auth = requireSessionAuth(c)
    assertCanManage(auth.role)
    const body = await parseJson(c, createSchema)
    const created = await createApiKey(c.get('deps'), {
      workspaceId: auth.workspaceId,
      user: { id: auth.userId, name: auth.name, email: auth.email },
      name: body.name,
    })
    await recordOrgEventFor(c, {
      type: 'api_key.created',
      target: { type: 'api_key', id: created.apiKey.id, label: created.apiKey.name },
      data: { prefix: created.apiKey.prefix },
    })
    c.header('Cache-Control', 'no-store')
    return c.json<CreateApiKeyResponse>(created, 201)
  })

  r.delete('/:id', async (c) => {
    const auth = requireSessionAuth(c)
    assertCanManage(auth.role)
    await revokeApiKey(c.get('deps'), auth.workspaceId, c.req.param('id'))
    await recordOrgEventFor(c, { type: 'api_key.revoked', target: { type: 'api_key', id: c.req.param('id') } })
    return c.body(null, 204)
  })

  return r
}
