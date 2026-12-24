import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Branding } from '@quillsign/core'
import { setSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser } from '@quillsign/server/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from './index'
import { setMemberEnvelopeAccess } from './teams/service'

// One database booted with ee, then community-only (QUILLSIGN_DISABLE_EE=1 or ee/ removed), then ee again:
// the community boot must neither refuse to start nor drop the ee tables.

let dir: string
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('switching editions on the same database', () => {
  it('keeps ee data across a community-only boot', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-edition-'))
    const databaseUrl = `file:${path.join(dir, 'quillsign.db')}`
    const ee = () => createTestApp({ mode: 'cloud', databaseUrl }, { plugins: [createEePlugin({ env: {} })] })

    const first = await ee()
    const u = await seedUser(first.deps)
    await setSubscription(first.deps, u.workspaceId, { plan: 'pro', provider: 'manual' })
    const put = await first.request('/api/ee/branding', {
      method: 'PUT',
      headers: u.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ accentColor: '#1c2f8f' }),
    })
    expect(put.status).toBe(200)
    await first.close()

    const community = await createTestApp({ mode: 'cloud', databaseUrl })
    expect((await community.request('/api/entitlements', { headers: u.headers() })).status).toBe(200)
    expect(await community.deps.hooks.branding(u.workspaceId)).toBeNull()
    await community.close()

    const again = await ee()
    const branding = (await (await again.request('/api/ee/branding', { headers: u.headers() })).json()) as Branding
    expect(branding.accentColor).toBe('#1c2f8f')
    await again.close()
  })

  it('keeps a restricted member off colleagues\' envelopes when ee is disabled (#208)', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-edition-'))
    const databaseUrl = `file:${path.join(dir, 'quillsign.db')}`
    const first = await createTestApp({ mode: 'cloud', databaseUrl }, { plugins: [createEePlugin({ env: {} })] })
    const owner = await seedUser(first.deps)
    const member = await seedUser(first.deps, { role: 'member', workspaceId: owner.workspaceId })
    const viewer = await seedUser(first.deps, { role: 'viewer', workspaceId: owner.workspaceId })
    const post = await first.request('/api/envelopes', {
      method: 'POST',
      headers: owner.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ title: 'Owner NDA' }),
    })
    expect(post.status).toBe(201)
    const envId = ((await post.json()) as { id: string }).id
    await setMemberEnvelopeAccess(first.deps.db, owner.workspaceId, 'own', first.deps.clock())
    expect((await first.request(`/api/envelopes/${envId}`, { headers: member.headers() })).status).toBe(404)
    await first.close()

    const community = await createTestApp({ mode: 'cloud', databaseUrl })
    const patch = (u: typeof owner) =>
      community.request(`/api/envelopes/${envId}`, {
        method: 'PATCH',
        headers: u.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ title: 'Hijack' }),
      })
    const titles = async (u: typeof owner) =>
      ((await (await community.request('/api/envelopes', { headers: u.headers() })).json()) as { items: { title: string }[] }).items.map((e) => e.title)
    // Member: the stored policy can't be evaluated without ee, so other senders' envelopes stay hidden.
    expect((await community.request(`/api/envelopes/${envId}`, { headers: member.headers() })).status).toBe(404)
    expect((await patch(member)).status).toBe(404)
    expect(await titles(member)).toEqual([])
    // Viewer: read-only, as under every team setting.
    expect((await community.request(`/api/envelopes/${envId}`, { headers: viewer.headers() })).status).toBe(200)
    expect((await patch(viewer)).status).toBe(403)
    // Owner keeps full access.
    expect(await titles(owner)).toEqual(['Owner NDA'])
    expect((await community.request(`/api/envelopes/${envId}`, { headers: owner.headers() })).status).toBe(200)
    await community.close()
  })
})
