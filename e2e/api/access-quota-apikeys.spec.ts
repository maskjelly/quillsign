import { expect, test } from '@playwright/test'
import type { AuditTrail, CreateApiKeyResponse, Envelope } from '@quillsign/core'
import { draft, expectError, expectJson, http, sendEnv, signFully, signToken, signup, uniq, upload, fixture, waitStatus } from './lib'

test.describe('cross-workspace isolation', () => {
  test("another user's envelope ids all return 404, never 403 or data", async () => {
    const owner = await signup('Olive Owner')
    const intruder = await signup('Ivan Intruder')
    const signer = uniq('iso')
    const d = await draft(owner, [{ name: 'Iso Signer', email: signer, role: 'signer', routingOrder: 1 }])
    const draftId = d.envelope.id
    const rid = d.envelope.recipients[0]!.id
    const docId = d.doc.id

    // Draft-state endpoints
    const draftCalls: [string, string, unknown?][] = [
      ['GET', `/api/envelopes/${draftId}`],
      ['PATCH', `/api/envelopes/${draftId}`, { title: 'pwned' }],
      ['GET', `/api/envelopes/${draftId}/documents/${docId}/file`],
      ['PATCH', `/api/envelopes/${draftId}/documents/${docId}`, { filename: 'x.pdf' }],
      ['PUT', `/api/envelopes/${draftId}/recipients`, { recipients: [] }],
      ['PUT', `/api/envelopes/${draftId}/fields`, { fields: [] }],
      ['PATCH', `/api/envelopes/${draftId}/recipients/${rid}`, { name: 'x' }],
      ['GET', `/api/envelopes/${draftId}/audit`],
      ['POST', `/api/envelopes/${draftId}/send`, {}],
      ['DELETE', `/api/envelopes/${draftId}/documents/${docId}`],
    ]
    for (const [method, p, json] of draftCalls) {
      await expectError(await intruder.req(p, { method, json }), 404, 'not_found')
    }
    const up = await upload(intruder, draftId, await fixture())
    await expectError(up, 404, 'not_found')

    // Sent / completed endpoints
    const sent = await sendEnv(owner, draftId)
    for (const [method, p, json] of [
      ['POST', `/api/envelopes/${sent.id}/void`, { reason: 'x' }],
      ['POST', `/api/envelopes/${sent.id}/recipients/${rid}/remind`, {}],
      ['POST', `/api/envelopes/${sent.id}/sign-link`, {}],
      ['GET', `/api/envelopes/${sent.id}/completed`],
      ['GET', `/api/envelopes/${sent.id}/certificate`],
      ['DELETE', `/api/envelopes/${sent.id}`],
    ] as [string, string, unknown?][]) {
      await expectError(await intruder.req(p, { method, json }), 404, 'not_found')
    }
    await signFully(await signToken(signer, sent.id))
    await waitStatus(owner, sent.id, 'completed')
    await expectError(await intruder.req(`/api/envelopes/${sent.id}/completed`), 404, 'not_found')
    await expectError(await intruder.req(`/api/envelopes/${sent.id}/certificate`), 404, 'not_found')

    // Workspace activation and listing
    await expectError(await intruder.req(`/api/workspaces/${owner.session.activeWorkspaceId}/activate`, { json: {} }), 404, 'not_found')
    for (const view of ['all', 'completed', 'drafts', 'waiting']) {
      const list = await expectJson<any>(await intruder.req(`/api/envelopes?view=${view}`), 200)
      expect(list.items.map((x: any) => x.id)).not.toContain(sent.id)
    }
    const q = await expectJson<any>(await intruder.req(`/api/envelopes?q=${encodeURIComponent(signer)}`), 200)
    expect(q.items).toHaveLength(0)
    // Unknown and malformed ids
    await expectError(await owner.req('/api/envelopes/env_doesnotexist'), 404, 'not_found')
    await expectError(await owner.req('/api/envelopes/..%2F..%2Fetc'), 404, 'not_found')
    // Bad signer tokens
    await expectError(await http('/api/sign/' + 'A'.repeat(43)), 404, 'token_invalid')
    await expectError(await http('/api/sign/short'), 404, 'token_invalid')
  })
})

test.describe('Free plan quota (cloud mode)', () => {
  test('10 sends succeed, the 11th is 402 quota_exceeded and stays draft', async () => {
    test.setTimeout(180_000)
    const u = await signup('Quinn Quota')
    const ent = await expectJson<any>(await u.req('/api/entitlements'), 200)
    expect(ent.plan.id).toBe('free')
    expect(ent.limits.envelopes_per_month).toBe(10)
    for (let i = 1; i <= 10; i++) {
      const d = await draft(u, [{ name: `Q ${i}`, email: uniq(`q${i}`), role: 'signer', routingOrder: 1 }], { title: `Quota ${i}` })
      await sendEnv(u, d.envelope.id)
    }
    const ent2 = await expectJson<any>(await u.req('/api/entitlements'), 200)
    expect(ent2.usage.envelopes_per_month).toBe(10)
    const d11 = await draft(u, [{ name: 'Q 11', email: uniq('q11'), role: 'signer', routingOrder: 1 }], { title: 'Quota 11' })
    const err = await expectError(await u.req(`/api/envelopes/${d11.envelope.id}/send`, { json: {} }), 402, 'quota_exceeded')
    expect(err.details).toMatchObject({ limit: 10, used: 10 })
    const e = await expectJson<Envelope>(await u.req(`/api/envelopes/${d11.envelope.id}`), 200)
    expect(e.status).toBe('draft')
    // Drafts are still allowed (quota counts sends only).
    await expectJson(await u.req('/api/envelopes', { json: { title: 'still a draft' } }), 201)
  })

  test('send preconditions: empty draft is 422 send_blocked with problems', async () => {
    const u = await signup('Pia Preconditions')
    const e = await expectJson<Envelope>(await u.req('/api/envelopes', { json: { title: 'empty' } }), 201)
    const err = await expectError(await u.req(`/api/envelopes/${e.id}/send`, { json: {} }), 422, 'send_blocked')
    const codes = (err.details as { code: string }[]).map((p) => p.code)
    expect(codes).toContain('no_documents')
    expect(codes).toContain('no_signers')
  })

  test('unverified email cannot send in cloud mode', async () => {
    const u = await signup('Una Unverified', undefined, { verify: false })
    const d = await draft(u, [{ name: 'S', email: uniq('uv'), role: 'signer', routingOrder: 1 }])
    const err = await expectError(await u.req(`/api/envelopes/${d.envelope.id}/send`, { json: {} }), 422, 'send_blocked')
    expect((err.details as { code: string }[]).map((p) => p.code)).toContain('email_not_verified')
  })
})

test.describe('API keys', () => {
  test('create once, Bearer works without CSRF, cannot manage keys, scoped to workspace, revoke = 401', async () => {
    const u = await signup('Kay Keys')
    const other = await signup('Otto Other')
    const otherEnv = await expectJson<Envelope>(await other.req('/api/envelopes', { json: { title: 'other' } }), 201)

    await expectError(await u.req('/api/api-keys', { json: { name: '' } }), 422, 'validation_failed')
    const created = await expectJson<CreateApiKeyResponse>(await u.req('/api/api-keys', { json: { name: 'CI key' } }), 201)
    expect(created.secret).toMatch(/^qs_[A-Za-z0-9_-]{43}$/)
    expect(created.secret.slice(3).startsWith(created.apiKey.prefix)).toBe(true)
    const listed = await expectJson<any>(await u.req('/api/api-keys'), 200)
    expect(listed.items.map((k: any) => k.id)).toContain(created.apiKey.id)
    expect(JSON.stringify(listed)).not.toContain(created.secret)

    const bearer = { authorization: `Bearer ${created.secret}` }
    // No cookie, no CSRF, no Origin.
    const list = await http('/api/envelopes', { headers: bearer, origin: false })
    await expectJson(list, 200)
    const env = await expectJson<Envelope>(await http('/api/envelopes', { headers: bearer, origin: false, json: { title: 'Made by API' } }), 201)
    const trail = await expectJson<AuditTrail>(await http(`/api/envelopes/${env.id}/audit`, { headers: bearer, origin: false }), 200)
    expect(trail.events[0]!.actor.type).toBe('api_key')
    // Visible to the session user (same workspace).
    await expectJson(await u.req(`/api/envelopes/${env.id}`), 200)
    // Scoped: another workspace's envelope is 404.
    await expectError(await http(`/api/envelopes/${otherEnv.id}`, { headers: bearer, origin: false }), 404, 'not_found')
    // Keys cannot manage keys.
    await expectError(await http('/api/api-keys', { headers: bearer, origin: false }), 403, 'forbidden')
    await expectError(await http('/api/api-keys', { headers: bearer, origin: false, json: { name: 'escalate' } }), 403, 'forbidden')
    // Bad key is 401 even with a valid cookie.
    await expectError(await http('/api/envelopes', { headers: { authorization: 'Bearer qs_' + 'x'.repeat(43) }, jar: u.jar }), 401, 'unauthenticated')
    // Other user cannot revoke it.
    await expectError(await other.req(`/api/api-keys/${created.apiKey.id}`, { method: 'DELETE' }), 404, 'not_found')
    // Revoke.
    expect((await u.req(`/api/api-keys/${created.apiKey.id}`, { method: 'DELETE' })).status).toBe(204)
    await expectError(await http('/api/envelopes', { headers: bearer, origin: false }), 401, 'unauthenticated')
  })
})
