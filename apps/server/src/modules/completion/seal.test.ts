import type { SignerView } from '@quillsign/core'
import { sha256Hex } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { extractSeal } from '@quillsign/core/pdf/signature'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { envelopes } from '../envelopes/schema'
import { json, readyDraft, send, signer, TINY_PNG, tokenFor } from '../envelopes/test-support'
import { sealKeys } from '../seal/schema'

// PAdES seal on completion: both outputs are sealed inside the render worker, the recorded hashes are of the
// sealed bytes, and the public verify endpoints recognise the seal (and its absence after tampering).

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

async function completedEnvelope(email = 'ana@example.com'): Promise<string> {
  // Distinct signer emails per envelope so tokenFor() can't pick up an earlier (closed) envelope's link.
  const { envelope } = await readyDraft(t, dana, [{ name: 'Ana Silva', email, role: 'signer', routingOrder: 1 }], { extraFields: false })
  await send(dana, envelope.id)
  const token = await tokenFor(t, email)
  await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
  const view = await json<SignerView>(await signer(t, token, ''), 200)
  const values = view.fields.filter((f) => f.mine && f.kind === 'name').map((f) => ({ fieldId: f.id, value: f.prefill ?? 'Ana' }))
  await json(await signer(t, token, '/submit', { json: { values, signature: { method: 'draw', imagePng: TINY_PNG } } }), 200)
  const [row] = await t.deps.db.select().from(envelopes).where(eq(envelopes.id, envelope.id))
  expect(row!.status).toBe('completed')
  return envelope.id
}

async function checkSeal(pdf: Uint8Array) {
  // As the verify page does: only the signature's CMS and the digest of the signed bytes are sent.
  const x = await extractSeal(pdf)
  if (x.kind !== 'signature') throw new Error(`no signature: ${x.kind}`)
  const res = await t.request('/api/verify/seal', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(x.request) })
  expect(res.status).toBe(200)
  return (await res.json()) as { verdict: string; message: string; certificateSha256: string | null; signer: string | null }
}

describe('PAdES seal on completed envelopes', () => {
  it('seals the completed PDF and the certificate; hashes are of the sealed bytes; verify reports intact, then modified', async () => {
    const id = await completedEnvelope()
    const [row] = await t.deps.db.select().from(envelopes).where(eq(envelopes.id, id))
    const pdf = new Uint8Array(await (await dana.request(`/api/envelopes/${id}/completed`)).arrayBuffer())
    const cert = new Uint8Array(await (await dana.request(`/api/envelopes/${id}/certificate`)).arrayBuffer())
    expect(await sha256Hex(pdf)).toBe(row!.completedSha256)
    expect(await sha256Hex(cert)).toBe(row!.certificateSha256)
    for (const bytes of [pdf, cert]) {
      const text = Buffer.from(bytes).toString('latin1')
      expect(text).toMatch(/\/ByteRange \[0 \d+ \d+ \d+\]/)
      expect(text).toContain('/Contents <')
      expect(text).toContain('/Name (Quillsign)')
    }

    const seal = await (await t.request('/api/verify/seal')).json() as { fingerprint: string; selfSigned: boolean; subject: string }
    expect(seal.selfSigned).toBe(true)
    expect(seal.subject).toContain('CN=Quillsign Document Seal')
    const [key] = await t.deps.db.select().from(sealKeys)
    expect(key!.certSha256).toBe(seal.fingerprint)
    expect(key!.privateKeySealed).not.toContain('PRIVATE KEY') // sealed with the secret box

    for (const bytes of [pdf, cert]) {
      const ok = await checkSeal(bytes)
      expect(ok).toMatchObject({ verdict: 'sealed_intact', message: 'Sealed by Quillsign — intact', certificateSha256: seal.fingerprint, signer: 'Quillsign Document Seal' })
      const tampered = Uint8Array.from(bytes)
      tampered[200]! ^= 0x01
      expect((await checkSeal(tampered)).verdict).toBe('sealed_modified')
    }
  })

  it('the seal key is generated once and reused across completions', async () => {
    await completedEnvelope('ana@example.com')
    await completedEnvelope('ben@example.com')
    expect(await t.deps.db.select().from(sealKeys)).toHaveLength(1)
  })
})
