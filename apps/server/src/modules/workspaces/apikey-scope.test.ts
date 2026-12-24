import { newId, type AuthSession, type CreateApiKeyResponse, type WorkspaceSummary } from '@quillsign/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { entitlementOverrides } from '../entitlements/schema'
import { memberships, workspaces } from './schema'

// Security task #90: an API key is bound to one workspace and must not see or extend its creator's account.

const bearer = (secret: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${secret}`, ...extra })
const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code

describe('API keys stay inside their workspace', () => {
  let t: TestApp
  let dana: SignedInUser
  let secret: string
  let otherWsId: string

  beforeAll(async () => {
    t = await createTestApp()
    dana = await signupAndLogin(t, { name: 'Dana Okafor' })
    // Dana also belongs to a team workspace the key must never reveal.
    otherWsId = newId('ws')
    const now = t.clock()
    await t.deps.db.insert(workspaces).values({ id: otherWsId, name: 'Secret merger', kind: 'team', createdBy: dana.user.id, createdAt: now, updatedAt: now })
    await t.deps.db.insert(memberships).values({ id: newId('mem'), workspaceId: otherWsId, userId: dana.user.id, role: 'owner', createdAt: now })
    await t.deps.db.insert(entitlementOverrides).values({ workspaceId: dana.workspaceId, key: 'teams', value: true, createdAt: now })
    const created = await dana.request('/api/api-keys', { method: 'POST', json: { name: 'CI' } })
    expect(created.status).toBe(201)
    secret = ((await created.json()) as CreateApiKeyResponse).secret
  })
  afterAll(async () => {
    await t.close()
  })

  it('GET /api/workspaces lists only the bound workspace for a key, every workspace for the session', async () => {
    const viaKey = await t.app.request('/api/workspaces', { headers: bearer(secret) })
    expect(viaKey.status).toBe(200)
    const body = (await viaKey.json()) as { items: WorkspaceSummary[] }
    expect(body.items.map((w) => w.id)).toEqual([dana.workspaceId])
    expect(JSON.stringify(body)).not.toContain('Secret merger')

    const viaSession = (await (await dana.request('/api/workspaces')).json()) as { items: WorkspaceSummary[] }
    expect(viaSession.items.map((w) => w.id)).toEqual([dana.workspaceId, otherWsId])
  })

  it('GET /api/auth/me lists only the bound workspace for a key', async () => {
    const res = await t.app.request('/api/auth/me', { headers: bearer(secret) })
    expect(res.status).toBe(200)
    const me = (await res.json()) as AuthSession
    expect(me.activeWorkspaceId).toBe(dana.workspaceId)
    expect(me.workspaces.map((w) => w.id)).toEqual([dana.workspaceId])
    expect(JSON.stringify(me)).not.toContain(otherWsId)

    const viaSession = (await (await dana.request('/api/auth/me')).json()) as AuthSession
    expect(viaSession.workspaces).toHaveLength(2)
  })

  it('a key cannot create a workspace (403), even with teams enabled; the session still can', async () => {
    const before = await t.deps.db.select().from(workspaces)
    const res = await t.app.request('/api/workspaces', {
      method: 'POST',
      headers: bearer(secret, { 'content-type': 'application/json' }),
      body: JSON.stringify({ name: 'Shadow' }),
    })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('forbidden')
    expect(await t.deps.db.select().from(workspaces)).toHaveLength(before.length)

    const viaSession = await dana.request('/api/workspaces', { method: 'POST', json: { name: 'Legal' } })
    expect(viaSession.status).toBe(201)
  })
})
