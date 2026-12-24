import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadSecretBox } from '../../platform/secret-box'
import { createTestApp, type TestApp } from '../../testing/index'
import { migrateSealKeys, sealCertificate, sealIdentity } from './keys'
import { sealKeys } from './schema'

// Task #241: the stored seal key survives instance-key rotation; an unreadable key is never silently replaced.

let t: TestApp
beforeEach(async () => {
  t = await createTestApp()
})
afterEach(async () => {
  await t.close()
})

const box = (primary: string, previous?: string) =>
  loadSecretBox({ QUILLSIGN_SECRET_KEY: primary, ...(previous ? { QUILLSIGN_SECRET_KEY_PREVIOUS: previous } : {}) }, { production: true })
const stored = async () => (await t.deps.db.select().from(sealKeys))[0]!
const noP12 = {}

describe('seal key rotation', () => {
  it('re-seals under the active key, idempotently; the previous key can then be retired', async () => {
    const k1 = randomBytes(32).toString('base64')
    const k2 = randomBytes(32).toString('base64')
    t.deps.secrets = box(k1)
    const first = (await sealIdentity(t.deps, noP12))!
    const sealedK1 = (await stored()).privateKeySealed

    // Reboot with k2 active and k1 previous.
    t.deps.secrets = box(k2, k1)
    expect(await migrateSealKeys(t.deps)).toEqual({ resealed: 1, stale: 0 })
    const sealedK2 = (await stored()).privateKeySealed
    expect(sealedK2).not.toBe(sealedK1)
    expect(await migrateSealKeys(t.deps)).toEqual({ resealed: 0, stale: 0 })
    expect((await stored()).privateKeySealed).toBe(sealedK2)

    // Retire k1: the same identity still loads.
    t.deps.secrets = box(k2)
    const after = (await sealIdentity(t.deps, noP12))!
    expect(after.certSha256).toBe(first.certSha256)
    expect(after.credentials.keyPem).toBe(first.credentials.keyPem)
  })

  it('re-seals on first use too (no boot migration)', async () => {
    const k1 = randomBytes(32).toString('base64')
    const k2 = randomBytes(32).toString('base64')
    t.deps.secrets = box(k1)
    const first = (await sealIdentity(t.deps, noP12))!
    t.deps.secrets = box(k2, k1)
    expect((await sealIdentity(t.deps, noP12))!.certSha256).toBe(first.certSha256)
    t.deps.secrets = box(k2)
    expect((await sealIdentity(t.deps, noP12))!.credentials.keyPem).toBe(first.credentials.keyPem)
  })

  it('an unreadable key is not replaced: no seal identity, the certificate stays published', async () => {
    t.deps.secrets = box(randomBytes(32).toString('base64'))
    const first = (await sealIdentity(t.deps, noP12))!
    const row = await stored()

    t.deps.secrets = box(randomBytes(32).toString('base64'))
    expect(await migrateSealKeys(t.deps)).toEqual({ resealed: 0, stale: 1 })
    expect(await sealIdentity(t.deps, noP12)).toBeNull()
    expect(await stored()).toEqual(row)
    const cert = (await sealCertificate(t.deps, noP12))!
    expect(cert).toMatchObject({ certPem: first.credentials.certPem, certSha256: first.certSha256, source: 'self_signed' })

    const res = await t.request('/api/verify/seal')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ fingerprint: first.certSha256, certificatePem: first.credentials.certPem })
  })
})
