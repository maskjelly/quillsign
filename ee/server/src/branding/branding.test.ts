import { createHash } from 'node:crypto'
import type { Branding } from '@quillsign/core'
import { setSubscription, type Deps, type Storage } from '@quillsign/server/plugin-api'
import { createTestApp, seedUser, type SeededUser, type TestApp } from '@quillsign/server/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createEePlugin } from '../index'
import { contrastWithWhite, suggestAccessibleAccent } from './color'
import { deleteLogo, getBrandingRow, readPublicLogo, setLogo } from './service'

const PNG = Uint8Array.from(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'),
)
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const json = { 'content-type': 'application/json' }

let t: TestApp
afterEach(() => t?.close())

async function setup(plan: 'free' | 'pro' | 'enterprise' = 'pro') {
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

describe('white label (#166)', () => {
  it('hooks.branding adds whiteLabel + workspace name only while white_label is entitled', async () => {
    const u = await setup('pro')
    await putColor(u, '#1c2f8f')
    const pro = await t.deps.hooks.branding(u.workspaceId)
    expect(pro).toEqual({ accentColor: '#1c2f8f', logoUrl: null }) // branding without white label

    await setSubscription(t.deps, u.workspaceId, { plan: 'enterprise', provider: 'manual' })
    expect(await t.deps.hooks.branding(u.workspaceId)).toEqual({ accentColor: '#1c2f8f', logoUrl: null, whiteLabel: true, name: 'Personal' })
    // White label applies even when no custom logo or accent is set.
    await putColor(u, null)
    expect(await t.deps.hooks.branding(u.workspaceId)).toEqual({ accentColor: null, logoUrl: null, whiteLabel: true, name: 'Personal' })

    await setSubscription(t.deps, u.workspaceId, { plan: 'free', provider: 'manual' })
    expect(await t.deps.hooks.branding(u.workspaceId)).toBeNull()
  })
})

describe('logo revisions under concurrency (#76)', () => {
  const png = { contentType: 'image/png', ext: 'png' } as const
  // Distinct PNG payloads (same magic bytes, different content and digest).
  const LOGO_A = Uint8Array.from([...PNG, 0xa])
  const LOGO_B = Uint8Array.from([...PNG, 0xb])
  const LOGO_C = Uint8Array.from([...PNG, 0xc])
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

  /** Storage wrapper that records every key written; a put can signal once its blob is written and then stall. */
  function storageProbe() {
    const written = new Set<string>()
    const base = t.deps.storage
    const depsWith = (hooks: { onWritten?: () => void; afterPut?: Promise<void> } = {}): Deps => {
      const storage: Storage = {
        get: (k) => base.get(k),
        delete: (k) => base.delete(k),
        put: async (k, b, c) => {
          written.add(k)
          await base.put(k, b, c)
          hooks.onWritten?.()
          await hooks.afterPut
        },
      }
      return { ...t.deps, storage }
    }
    const exists = (k: string) => base.get(k).then(() => true, () => false)
    const live = async () => (await Promise.all([...written].map(async (k) => ((await exists(k)) ? k : null)))).filter(Boolean)
    return { depsWith, live }
  }

  /** setLogo whose blob is written but whose row swap waits until `release()`. */
  function pausedUpload(probe: ReturnType<typeof storageProbe>, workspaceId: string, bytes: Uint8Array) {
    let release!: () => void
    const afterPut = new Promise<void>((r) => (release = r))
    let onWritten!: () => void
    const written = new Promise<void>((r) => (onWritten = r))
    const run = setLogo(probe.depsWith({ onWritten, afterPut }), workspaceId, bytes, png)
    return { run, written, release }
  }

  async function publicLogo(workspaceId: string) {
    const res = await t.app.request(`/api/branding/${workspaceId}/logo`)
    if (res.status !== 200) return { status: res.status, bytes: null, etag: null }
    return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()), etag: res.headers.get('etag')!.replaceAll('"', '') }
  }

  it('overlapping replacements: the served bytes always match the ETag; superseded revisions are deleted', async () => {
    const u = await setup()
    const probe = storageProbe()
    // A writes its blob, then stalls; B uploads and commits; A then commits last.
    const a = pausedUpload(probe, u.workspaceId, LOGO_A)
    await a.written
    const b = await setLogo(probe.depsWith(), u.workspaceId, LOGO_B, png)
    expect(b.logoSha256).toBe(sha(LOGO_B))
    a.release()
    const final = await a.run

    expect(final.logoSha256).toBe(sha(LOGO_A))
    const served = await publicLogo(u.workspaceId)
    expect(served.status).toBe(200)
    expect(served.bytes).toEqual(LOGO_A)
    expect(sha(served.bytes!).startsWith(served.etag!)).toBe(true)
    // Only the current revision is left in storage (B was superseded by A's swap and cleaned up).
    expect(await probe.live()).toEqual([final.logoStorageKey])
  })

  it('a delete overlapping an upload never removes the fresh upload', async () => {
    const u = await setup()
    const probe = storageProbe()
    const first = await setLogo(probe.depsWith(), u.workspaceId, LOGO_A, png)
    // The upload has written its blob but not committed yet when the delete runs to completion.
    const c = pausedUpload(probe, u.workspaceId, LOGO_C)
    await c.written
    const afterDelete = await deleteLogo(probe.depsWith(), u.workspaceId)
    expect(afterDelete.logoStorageKey).toBeNull()
    c.release()
    const final = await c.run

    expect(final.logoSha256).toBe(sha(LOGO_C))
    const served = await publicLogo(u.workspaceId)
    expect(served.status).toBe(200)
    expect(served.bytes).toEqual(LOGO_C)
    expect(sha(served.bytes!).startsWith(served.etag!)).toBe(true)
    expect(await probe.live()).toEqual([final.logoStorageKey])
    expect(final.logoStorageKey).not.toBe(first.logoStorageKey)
  })

  it('a delete that lost the race to a newer upload keeps that upload', async () => {
    const u = await setup()
    const probe = storageProbe()
    await setLogo(probe.depsWith(), u.workspaceId, LOGO_A, png)
    // Simulate the delete reading the row before a replacement commits: replace, then delete with a stale view.
    const deps = probe.depsWith()
    const stale = (await getBrandingRow(deps, u.workspaceId))!
    const replaced = await setLogo(deps, u.workspaceId, LOGO_B, png)
    let staleUsed = false
    const staleDb = new Proxy(deps.db, {
      get(target, prop, receiver) {
        // deleteLogo's first read returns the row as it was before the replacement committed.
        if (prop === 'select' && !staleUsed) {
          staleUsed = true
          return () => ({ from: () => ({ where: () => ({ limit: async () => [stale] }) }) })
        }
        return Reflect.get(target, prop, receiver)
      },
    })
    const out = await deleteLogo({ ...deps, db: staleDb }, u.workspaceId)
    expect(staleUsed).toBe(true)
    expect(out.logoStorageKey).toBe(replaced.logoStorageKey)
    const served = await publicLogo(u.workspaceId)
    expect(served.bytes).toEqual(LOGO_B)
    expect(await probe.live()).toEqual([replaced.logoStorageKey])
  })

  it('a public read racing a replacement follows the swap instead of returning 404', async () => {
    const u = await setup()
    const probe = storageProbe()
    const old = await setLogo(probe.depsWith(), u.workspaceId, LOGO_A, png)
    let raced = false
    const deps = probe.depsWith()
    const racing: Deps = {
      ...deps,
      storage: {
        ...deps.storage,
        get: async (k) => {
          if (!raced && k === old.logoStorageKey) {
            raced = true // the row was read; now a replacement commits and deletes this revision
            await setLogo(probe.depsWith(), u.workspaceId, LOGO_B, png)
          }
          return t.deps.storage.get(k)
        },
      },
    }
    const logo = await readPublicLogo(racing, u.workspaceId)
    expect(raced).toBe(true)
    expect(logo?.bytes).toEqual(LOGO_B)
    expect(logo?.sha256).toBe(sha(LOGO_B))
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
