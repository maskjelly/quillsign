import type { SignerView } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { fields } from '../envelopes/schema'
import { json, readyDraft, send, signer, tokenFor } from '../envelopes/test-support'

// Sender prefills of text/checkbox fields (bulk-send CSV / template prefill) reach the signer page (task #131).

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

describe('signer view prefill', () => {
  it('surfaces stored text/checkbox values on the signer\'s own open fields only', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana Silva', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben Ito', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
    ])
    // What templates/instantiate.ts applyPrefill does for a bulk-send row: set fields.value before send.
    await t.deps.db.update(fields).set({ value: 'PN-20417' }).where(and(eq(fields.envelopeId, envelope.id), eq(fields.kind, 'text')))
    await t.deps.db.update(fields).set({ value: 'true' }).where(and(eq(fields.envelopeId, envelope.id), eq(fields.kind, 'checkbox')))
    await send(dana, envelope.id)

    const token = await tokenFor(t, 'ana@example.com')
    const view = await json<SignerView>(await signer(t, token), 200)
    const mine = view.fields.filter((f) => f.mine)
    expect(mine.find((f) => f.kind === 'text')!.prefill).toBe('PN-20417')
    expect(mine.find((f) => f.kind === 'checkbox')!.prefill).toBe('true')
    expect(mine.find((f) => f.kind === 'signature')!.prefill).toBeNull()
    // Someone else's open fields never expose a value or a prefill.
    for (const f of view.fields.filter((x) => !x.mine)) {
      expect(f.prefill).toBeNull()
      expect(f.value).toBeNull()
    }
    expect(JSON.stringify(view)).toContain('PN-20417') // only via Ana's own field
    expect(view.fields.filter((f) => f.prefill === 'PN-20417')).toHaveLength(1)

    await json<SignerView>(await signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version } }), 200)
  })
})
