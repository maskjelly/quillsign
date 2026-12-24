import { newId, type CreateApiKeyResponse } from '@quillsign/core'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { apiKeys } from '../apikeys/schema'
import { sessions } from '../auth/schema'
import { memberships, workspaces } from './schema'
import { addMembership, removeMembership } from './service'

// Task #191: removing a member takes away their API keys bound to the workspace and moves their sessions
// that had it active to their personal workspace.

let t: TestApp
afterEach(() => t?.close())

const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` })

async function setup() {
  t = await createTestApp()
  const dana = await signupAndLogin(t, { name: 'Dana Okafor' })
  const bo = await signupAndLogin(t, { name: 'Bo Member' })
  const teamId = newId('ws')
  const now = t.clock()
  await t.deps.db.insert(workspaces).values({ id: teamId, name: 'Legal', kind: 'team', createdBy: dana.user.id, createdAt: now, updatedAt: now })
  await t.deps.db.insert(memberships).values({ id: newId('mem'), workspaceId: teamId, userId: dana.user.id, role: 'owner', createdAt: now })
  await addMembership(t.deps.db, { workspaceId: teamId, userId: bo.user.id, role: 'member', now })
  return { dana, bo, teamId }
}

async function keyIn(u: SignedInUser, workspaceId: string, name: string): Promise<CreateApiKeyResponse> {
  expect((await u.request(`/api/workspaces/${workspaceId}/activate`, { method: 'POST', json: {} })).status).toBe(200)
  const res = await u.request('/api/api-keys', { method: 'POST', json: { name } })
  expect(res.status).toBe(201)
  return (await res.json()) as CreateApiKeyResponse
}

describe('removeMembership', () => {
  it('revokes only the member’s keys in that workspace and moves their sessions to the personal workspace', async () => {
    const { dana, bo, teamId } = await setup()
    const personalKey = await keyIn(bo, bo.workspaceId, 'Personal')
    const teamKey = await keyIn(bo, teamId, 'Team CI')
    const danaKey = await keyIn(dana, teamId, 'Owner CI')
    expect((await t.app.request('/api/auth/me', { headers: bearer(teamKey.secret) })).status).toBe(200)

    const res = await removeMembership(t.deps.db, { workspaceId: teamId, userId: bo.user.id, now: t.clock() })
    expect(res).toEqual({
      revokedApiKeys: [{ id: teamKey.apiKey.id, name: 'Team CI', prefix: teamKey.apiKey.prefix }],
      movedSessions: 1,
      fallbackWorkspaceId: bo.workspaceId,
    })

    const [revoked] = await t.deps.db.select().from(apiKeys).where(eq(apiKeys.id, teamKey.apiKey.id))
    expect(revoked!.revokedAt).not.toBeNull()
    expect((await t.app.request('/api/auth/me', { headers: bearer(teamKey.secret) })).status).toBe(401)
    expect((await t.app.request('/api/auth/me', { headers: bearer(personalKey.secret) })).status).toBe(200)
    expect((await t.app.request('/api/auth/me', { headers: bearer(danaKey.secret) })).status).toBe(200)

    const boSessions = await t.deps.db.select({ ws: sessions.activeWorkspaceId }).from(sessions).where(eq(sessions.userId, bo.user.id))
    expect(boSessions.map((s) => s.ws)).toEqual([bo.workspaceId])
    const [danaSession] = await t.deps.db.select({ ws: sessions.activeWorkspaceId }).from(sessions).where(eq(sessions.userId, dana.user.id))
    expect(danaSession!.ws).toBe(teamId)
  })

  it('a re-added member does not get the old key back', async () => {
    const { bo, teamId } = await setup()
    const teamKey = await keyIn(bo, teamId, 'Team CI')
    await removeMembership(t.deps.db, { workspaceId: teamId, userId: bo.user.id, now: t.clock() })
    await addMembership(t.deps.db, { workspaceId: teamId, userId: bo.user.id, role: 'member', now: t.clock() })
    expect((await t.app.request('/api/auth/me', { headers: bearer(teamKey.secret) })).status).toBe(401)
  })

  it('returns null for a non-member and changes nothing', async () => {
    const { dana, teamId } = await setup()
    const stranger = await signupAndLogin(t, { name: 'Sam Stranger' })
    expect(await removeMembership(t.deps.db, { workspaceId: teamId, userId: stranger.user.id, now: t.clock() })).toBeNull()
    expect(await removeMembership(t.deps.db, { workspaceId: dana.workspaceId, userId: stranger.user.id, now: t.clock() })).toBeNull()
  })
})
