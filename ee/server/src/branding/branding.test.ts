import type { Branding } from '@quillsign/core'
import { setSubscription } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { contrastWithWhite, suggestAccessibleAccent } from './color'

const PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'),
)
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const json = { 'content-type': 'application/json' }

let t: TestApp
afterEach(() => t?.close())

async function setup(plan: 'free' | 'pro' = 'pro') {
  t = await createTestApp({ mode: 'cloud' }, { plugins: [createEePlugin({ env: {} })] })
  const owner = await seedUser(t.deps)
  await setSubscription(t.deps, owner.workspaceId, { plan, provider: 'manual' })
  return owner
}

const putColor = (u: SeededUser, accentColor: string | null) =>
  t.request('/api/ee/branding', { method: 'PUT', headers: u.headers(json), body: JSON.stringify({ accentColor }) })

function uploadLogo(u: SeededUser, bytes: Uint8Array, name = 'logo.png', type = 'image/png') {
  const form = new FormData()
  form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), name)
  return t.request('/api/ee/branding/logo', { method: 'POST', headers: u.headers(), body: form })
}

describe('accent colour contrast guard', () => {
  it('accepts accessible colours as-is and darkens light ones in OKLCH', () => {
    expect(suggestAccessibleAccent('#1C2F8F')).toBe('#1c2f8f')
    const fixed = suggestAccessibleAccent('#ffcc00')!
    expect(fixed).not.toBe('#ffcc00')
    expect(contrastWithWhite(fixed)).toBeGreaterThanOrEqual(4.5)
    expect(contrastWithWhite(fixed)).toBeLessThan(5.2) // lightest passing variant, not black
    expect(suggestAccessibleAccent('red')).toBeNull()
  })
})

describe('branding API', () => {
  it('is readable without the entitlement but locked for changes (402 feature_locked)', async () => {
    const u = await setup('free')
    const get = await t.request('/api/ee/branding', { headers: u.headers() })
    expect(get.status).toBe(200)
    expect(await get.json()).toEqual({ logoUrl: null, accentColor: null })

    const put = await putColor(u, '#1c2f8f')
    expect(put.status).toBe(402)
    expect(await put.json()).toMatchObject({ error: { code: 'feature_locked', details: { feature: 'branding', plan: 'free', requiredPlan: 'pro' } } })
    expect((await uploadLogo(u, PNG)).status).toBe(402)
  })

  it('sets an accent colour, rejects low contrast with a suggestion, clears it', async () => {
    const u = await setup()
    const ok = await putColor(u, '#1C2F8F')
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as Branding).accentColor).toBe('#1c2f8f')

    const low = await putColor(u, '#ffcc00')
    expect(low.status).toBe(422)
    const body = (await low.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('validation_failed')
    expect(body.error.message).toMatch(/#[0-9a-f]{6}/)
    expect((await putColor(u, 'blue')).status).toBe(422)

    expect(((await (await putColor(u, null)).json()) as Branding).accentColor).toBeNull()
  })

  it('uploads PNG/JPEG logos served publicly, refuses SVG and oversize, deletes', async () => {
    const u = await setup()
    const up = await uploadLogo(u, PNG)
    expect(up.status).toBe(200)
    const { logoUrl } = (await up.json()) as Branding
    expect(logoUrl).toMatch(new RegExp(`^http://localhost:5173/api/branding/${u.workspaceId}/logo\\?v=[0-9a-f]{12}$`))

    const pub = await t.app.request(new URL(logoUrl!).pathname)
    expect(pub.status).toBe(200)
    expect(pub.headers.get('content-type')).toBe('image/png')
    expect(pub.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new Uint8Array(await pub.arrayBuffer())).toEqual(PNG)

    // SVG is refused even when labelled as PNG (content is sniffed).
    expect((await uploadLogo(u, SVG, 'logo.png', 'image/png')).status).toBe(415)
    expect((await uploadLogo(u, new Uint8Array(1024 * 1024 + 1).fill(0xff))).status).toBe(413)

    // Replacing with a JPEG switches the served type.
    expect((await uploadLogo(u, JPEG, 'logo.jpg', 'image/jpeg')).status).toBe(200)
    expect((await t.app.request(`/api/branding/${u.workspaceId}/logo`)).headers.get('content-type')).toBe('image/jpeg')

    const del = await t.request('/api/ee/branding/logo', { method: 'DELETE', headers: u.headers() })
    expect(((await del.json()) as Branding).logoUrl).toBeNull()
    expect((await t.app.request(`/api/branding/${u.workspaceId}/logo`)).status).toBe(404)
  })

  it('only owners/admins can edit', async () => {
    const owner = await setup()
    const member = await seedUser(t.deps, { role: 'member', workspaceId: owner.workspaceId })
    expect((await putColor(member, '#1c2f8f')).status).toBe(403)
    expect((await t.request('/api/ee/branding', { headers: member.headers() })).status).toBe(200)
  })

  it('hooks.branding feeds signer pages/emails only while entitled', async () => {
    const u = await setup()
    expect(await t.deps.hooks.branding(u.workspaceId)).toBeNull() // nothing set yet
    await putColor(u, '#1c2f8f')
    await uploadLogo(u, PNG)
    const b = await t.deps.hooks.branding(u.workspaceId)
    expect(b).toMatchObject({ accentColor: '#1c2f8f', logoUrl: expect.stringContaining('/api/branding/') })

    // Downgrade: branding disappears from signer pages and the public logo stops being served.
    await setSubscription(t.deps, u.workspaceId, { plan: 'free', provider: 'manual' })
    expect(await t.deps.hooks.branding(u.workspaceId)).toBeNull()
    expect((await t.app.request(`/api/branding/${u.workspaceId}/logo`)).status).toBe(404)
    // Settings are kept for when the workspace upgrades again.
    expect(((await (await t.request('/api/ee/branding', { headers: u.headers() })).json()) as Branding).accentColor).toBe('#1c2f8f')
  })
})

describe('community build without ee', () => {
  it('has no branding routes and hooks.branding is null', async () => {
    t = await createTestApp({ mode: 'cloud' })
    const u = await seedUser(t.deps)
    await setSubscription(t.deps, u.workspaceId, { plan: 'pro', provider: 'manual' })
    expect((await t.request('/api/ee/branding', { headers: u.headers() })).status).toBe(404)
    expect(await t.deps.hooks.branding(u.workspaceId)).toBeNull()
  })
})
