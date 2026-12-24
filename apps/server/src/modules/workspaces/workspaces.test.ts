import { newId, type AuthSession, type WorkspaceSummary } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { loadEnvelopeFor, requireWorkspaceRole, sessionMiddleware } from '../auth/middleware'
import { entitlementOverrides } from '../entitlements/schema'
import { envelopes } from '../envelopes/schema'
import { memberships, workspaces } from './schema'

async function errorCode(res: Response) {
  return ((await res.json()) as { error: { code: string } }).error.code
}

describe('workspaces API', () => {
  let t: TestApp
  let dana: SignedInUser
  let alex: SignedInUser
  beforeAll(async () => {
    t = await createTestApp()
    dana = await signupAndLogin(t, { name: 'Dana Okafor' })
    alex = await signupAndLogin(t, { name: 'Alex Rivera' })
  })
  afterAll(async () => {
    await t.close()
  })

  it('lists the personal workspace', async () => {
    const res = await dana.request('/api/workspaces')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [{ id: dana.workspaceId, name: "Dana's workspace", kind: 'personal', role: 'owner' }] })
    expect((await t.request('/api/workspaces')).status).toBe(401)
  })

  it('cannot activate a workspace the user does not belong to (404)', async () => {
    const res = await dana.request(`/api/workspaces/${alex.workspaceId}/activate`, { method: 'POST', json: {} })
    expect(res.status).toBe(404)
    expect(await errorCode(res)).toBe('not_found')
  })

  it('self-host: creating a team workspace needs the teams feature (402 on community)', async () => {
    const res = await dana.request('/api/workspaces', { method: 'POST', json: { name: 'Legal' } })
    expect(res.status).toBe(402)
    expect(await errorCode(res)).toBe('feature_locked')
  })

  it('cloud: any plan may create a team workspace; it starts on its own free plan (decision #196)', async () => {
    const cloud = await createTestApp({ mode: 'cloud' })
    try {
      const pat = await signupAndLogin(cloud, { name: 'Pat Free' })
      const created = await pat.request('/api/workspaces', { method: 'POST', json: { name: 'Studio' } })
      expect(created.status).toBe(201)
      const ws = (await created.json()) as WorkspaceSummary
      expect(ws).toMatchObject({ name: 'Studio', kind: 'team', role: 'owner' })
      expect((await pat.request(`/api/workspaces/${ws.id}/activate`, { method: 'POST', json: {} })).status).toBe(200)
      const ent = (await (await pat.request('/api/entitlements')).json()) as { plan: { id: string }; features: { teams: boolean } }
      expect(ent).toMatchObject({ plan: { id: 'free' }, features: { teams: false } })
    } finally {
      await cloud.close()
    }
  })

  it('with teams enabled: creates a team workspace and switches to it', async () => {
    await t.deps.db.insert(entitlementOverrides).values({ workspaceId: dana.workspaceId, key: 'teams', value: true, createdAt: t.clock() })
    const created = await dana.request('/api/workspaces', { method: 'POST', json: { name: ' Legal team ' } })
    expect(created.status).toBe(201)
    const ws = (await created.json()) as WorkspaceSummary
    expect(ws).toMatchObject({ name: 'Legal team', kind: 'team', role: 'owner' })

    const switched = await dana.request(`/api/workspaces/${ws.id}/activate`, { method: 'POST', json: {} })
    expect(switched.status).toBe(200)
    const session = (await switched.json()) as AuthSession
    expect(session.activeWorkspaceId).toBe(ws.id)
    expect(session.workspaces.map((w) => w.kind)).toEqual(['personal', 'team'])

    const me = (await (await dana.request('/api/auth/me')).json()) as AuthSession
    expect(me.activeWorkspaceId).toBe(ws.id)
  })

  it('falls back to the personal workspace when the active membership is removed', async () => {
    const wsId = newId('ws')
    const now = t.clock()
    await t.deps.db.insert(workspaces).values({ id: wsId, name: 'Temp', kind: 'team', createdBy: alex.user.id, createdAt: now, updatedAt: now })
    await t.deps.db.insert(memberships).values({ id: newId('mem'), workspaceId: wsId, userId: alex.user.id, role: 'member', createdAt: now })
    expect((await alex.request(`/api/workspaces/${wsId}/activate`, { method: 'POST', json: {} })).status).toBe(200)
    await t.deps.db.delete(memberships).where(eq(memberships.workspaceId, wsId))
    const me = (await (await alex.request('/api/auth/me')).json()) as AuthSession
    expect(me.activeWorkspaceId).toBe(alex.workspaceId)
  })
})

describe('authz helpers: loadEnvelopeFor / requireWorkspaceRole', () => {
  let t: TestApp
  let owner: SignedInUser
  let viewer: SignedInUser
  let stranger: SignedInUser
  let envelopeId: string

  beforeAll(async () => {
    t = await createTestApp()
    // Test-only routes exercising the helpers, registered before the first request builds the router
    // (outside /api so the app's API 404 catch-all does not shadow them).
    t.app.use('/__test/*', sessionMiddleware)
    t.app.on(['GET', 'POST'], '/__test/env/:id', async (c) => {
      const need = c.req.method === 'GET' ? 'read' : 'write'
      const env = await loadEnvelopeFor(c, c.req.param('id'), need)
      return c.json({ id: env.id })
    })
    t.app.post('/__test/ws/:id/admin', async (c) => {
      const { role } = await requireWorkspaceRole(c, c.req.param('id'), 'admin')
      return c.json({ role })
    })
    owner = await signupAndLogin(t)
    viewer = await signupAndLogin(t)
    stranger = await signupAndLogin(t)
    const now = t.clock()
    await t.deps.db
      .insert(memberships)
      .values({ id: newId('mem'), workspaceId: owner.workspaceId, userId: viewer.user.id, role: 'viewer', createdAt: now })
    envelopeId = newId('env')
    await t.deps.db.insert(envelopes).values({
      id: envelopeId, workspaceId: owner.workspaceId, createdBy: owner.user.id, title: 'NDA', status: 'draft', createdAt: now, updatedAt: now,
    })
  })
  afterAll(async () => {
    await t.close()
  })

  it('owner can read and write', async () => {
    expect((await owner.request(`/__test/env/${envelopeId}`)).status).toBe(200)
    expect((await owner.request(`/__test/env/${envelopeId}`, { method: 'POST', json: {} })).status).toBe(200)
  })

  it('a viewer member can read but not write (403)', async () => {
    expect((await viewer.request(`/__test/env/${envelopeId}`)).status).toBe(200)
    const res = await viewer.request(`/__test/env/${envelopeId}`, { method: 'POST', json: {} })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('forbidden')
  })

  it('foreign and unknown envelopes are 404, never 403', async () => {
    for (const id of [envelopeId, newId('env'), 'x'.repeat(200)]) {
      const read = await stranger.request(`/__test/env/${id}`)
      expect(read.status).toBe(404)
      expect(await errorCode(read)).toBe('not_found')
      expect((await stranger.request(`/__test/env/${id}`, { method: 'POST', json: {} })).status).toBe(404)
    }
  })

  it('anonymous is 401; mutations without CSRF are 403', async () => {
    expect((await t.request(`/__test/env/${envelopeId}`)).status).toBe(401)
    const res = await t.request(`/__test/env/${envelopeId}`, { method: 'POST', headers: { cookie: owner.jar.header() } })
    expect(res.status).toBe(403)
    expect(await errorCode(res)).toBe('csrf_failed')
  })

  it('requireWorkspaceRole: admin need', async () => {
    expect(await (await owner.request(`/__test/ws/${owner.workspaceId}/admin`, { method: 'POST', json: {} })).json()).toEqual({ role: 'owner' })
    expect((await viewer.request(`/__test/ws/${owner.workspaceId}/admin`, { method: 'POST', json: {} })).status).toBe(403)
    expect((await stranger.request(`/__test/ws/${owner.workspaceId}/admin`, { method: 'POST', json: {} })).status).toBe(404)
  })
})
