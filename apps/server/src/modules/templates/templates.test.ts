import type { ApiError, AuditTrail, DocumentInfo, Entitlements, Envelope, Template, TemplateSummary } from '@quillsign/core'
import { describeAuditEvent } from '@quillsign/core/audit-text'
import { readFixture } from '@quillsign/core/fonts-node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, seedUser, type TestApp } from '../../testing/index'
import { hashPassword } from '../../platform/crypto'
import { setSubscription } from '../entitlements/index'
import { json, readyDraft, signer, tokenFor } from '../envelopes/test-support'

// Personal templates with roles (task #23, ARCHITECTURE §10.10): CRUD, documents, roles, fields, creating an
// envelope from a template (draft and send), plan limit, personal-only authz.

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

async function createTemplate(u: SignedInUser, body: Record<string, unknown> = { title: 'Residential lease' }): Promise<Template> {
  return json<Template>(await u.request('/api/templates', { method: 'POST', json: body }), 201)
}

function uploadTo(u: SignedInUser, templateId: string, bytes: Uint8Array, filename = 'lease.pdf') {
  const form = new FormData()
  form.set('file', new File([new Uint8Array(bytes)], filename, { type: 'application/pdf' }))
  return t.request(`/api/templates/${templateId}/documents`, { method: 'POST', body: form, headers: { cookie: u.jar.header(), 'x-csrf-token': u.csrf } })
}

/** A template with one document, roles Landlord (signer, order 1), Tenant (signer, order 2), Agent (cc) and fields. */
async function leaseTemplate(u: SignedInUser): Promise<Template> {
  const tpl = await createTemplate(u, { title: 'Residential lease', message: 'Please review and sign.', expiryDays: 14 })
  const doc = await json<DocumentInfo>(await uploadTo(u, tpl.id, await readFixture('simple'), 'lease.pdf'), 201)
  const withRoles = await json<Template>(
    await u.request(`/api/templates/${tpl.id}/roles`, {
      method: 'PUT',
      json: {
        roles: [
          { name: 'Landlord', role: 'signer', routingOrder: 1 },
          { name: 'Tenant', role: 'signer', routingOrder: 2 },
          { name: 'Agent', role: 'cc', routingOrder: 1 },
        ],
      },
    }),
    200,
  )
  const [landlord, tenant] = withRoles.roles
  return json<Template>(
    await u.request(`/api/templates/${tpl.id}/fields`, {
      method: 'PUT',
      json: {
        fields: [
          { roleId: landlord!.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 600, w: 180, h: 48 },
          { roleId: landlord!.id, documentId: doc.id, kind: 'date_signed', page: 0, x: 280, y: 600, w: 160, h: 20 },
          { roleId: tenant!.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 680, w: 180, h: 48 },
          { roleId: tenant!.id, documentId: doc.id, kind: 'text', page: 0, x: 280, y: 680, w: 200, h: 20, required: false, label: 'Unit number' },
        ],
      },
    }),
    200,
  )
}

function assignments(tpl: Template, people: Record<string, { name: string; email: string; accessCode?: string }>) {
  return tpl.roles.map((r) => ({ roleId: r.id, ...people[r.name]! }))
}

const PEOPLE = {
  Landlord: { name: 'Lena Park', email: 'lena@example.com' },
  Tenant: { name: 'Tomas Reyes', email: 'tomas@example.com' },
  Agent: { name: 'Ari Gold', email: 'ari@example.com' },
}

describe('template CRUD', () => {
  it('creates, lists, reads, updates and deletes a template', async () => {
    const tpl = await leaseTemplate(dana)
    expect(tpl).toMatchObject({ title: 'Residential lease', message: 'Please review and sign.', expiryDays: 14, documentCount: 1, pageCount: 1 })
    expect(tpl.roles.map((r) => [r.name, r.role, r.routingOrder])).toEqual([['Landlord', 'signer', 1], ['Tenant', 'signer', 2], ['Agent', 'cc', 1]])
    expect(new Set(tpl.roles.map((r) => r.colorIndex)).size).toBe(3)
    expect(tpl.fields).toHaveLength(4)

    const list = await json<{ items: TemplateSummary[] }>(await dana.request('/api/templates'), 200)
    expect(list.items.map((i) => i.id)).toEqual([tpl.id])
    expect(list.items[0]).toMatchObject({ documentCount: 1, pageCount: 1 })
    expect(list.items[0]!.roles).toHaveLength(3)

    const patched = await json<Template>(await dana.request(`/api/templates/${tpl.id}`, { method: 'PATCH', json: { title: 'Lease 2027', expiryDays: null } }), 200)
    expect(patched).toMatchObject({ title: 'Lease 2027', expiryDays: null })

    const file = await dana.request(`/api/templates/${tpl.id}/documents/${tpl.documents[0]!.id}/file`)
    expect(file.status).toBe(200)
    expect(file.headers.get('content-type')).toBe('application/pdf')

    expect((await dana.request(`/api/templates/${tpl.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await dana.request(`/api/templates/${tpl.id}`)).status).toBe(404)
    expect((await json<{ items: TemplateSummary[] }>(await dana.request('/api/templates'), 200)).items).toEqual([])
  })

  it('validates roles and fields', async () => {
    const tpl = await leaseTemplate(dana)
    const dup = await dana.request(`/api/templates/${tpl.id}/roles`, {
      method: 'PUT',
      json: { roles: [{ name: 'Client', role: 'signer', routingOrder: 1 }, { name: 'client', role: 'signer', routingOrder: 1 }] },
    })
    expect(dup.status).toBe(422)

    const cc = tpl.roles.find((r) => r.role === 'cc')!
    const bad = await json<ApiError>(
      await dana.request(`/api/templates/${tpl.id}/fields`, {
        method: 'PUT',
        json: {
          fields: [
            { roleId: cc.id, documentId: tpl.documents[0]!.id, kind: 'signature', page: 0, x: 10, y: 10, w: 100, h: 40 },
            { roleId: tpl.roles[0]!.id, documentId: tpl.documents[0]!.id, kind: 'signature', page: 3, x: 10, y: 10, w: 100, h: 40 },
            { roleId: tpl.roles[0]!.id, documentId: tpl.documents[0]!.id, kind: 'signature', page: 0, x: 600, y: 10, w: 100, h: 40 },
          ],
        },
      }),
      422,
    )
    expect((bad.error.details as { path: string }[]).map((d) => d.path)).toEqual(['fields.0.roleId', 'fields.1.page', 'fields.2.x'])

    // Removing a role removes its fields; turning a signer into cc does too.
    const [landlord, tenant] = tpl.roles
    const after = await json<Template>(
      await dana.request(`/api/templates/${tpl.id}/roles`, {
        method: 'PUT',
        json: { roles: [{ id: landlord!.id, name: 'Owner', role: 'cc', routingOrder: 1 }, { id: tenant!.id, name: 'Tenant', role: 'signer', routingOrder: 1 }] },
      }),
      200,
    )
    expect(after.roles.map((r) => r.name)).toEqual(['Owner', 'Tenant'])
    expect(after.roles[0]!.colorIndex).toBe(landlord!.colorIndex)
    expect(after.fields.every((f) => f.roleId === tenant!.id)).toBe(true)
  })

  it('rejects non-PDF and encrypted uploads, and deleting a document drops its fields', async () => {
    const tpl = await leaseTemplate(dana)
    expect((await uploadTo(dana, tpl.id, new TextEncoder().encode('hello'), 'notes.pdf')).status).toBe(415)
    expect((await uploadTo(dana, tpl.id, await readFixture('encrypted'), 'locked.pdf')).status).toBe(422)
    const after = await json<Template>(await dana.request(`/api/templates/${tpl.id}/documents/${tpl.documents[0]!.id}`, { method: 'DELETE' }), 200)
    expect(after.documents).toEqual([])
    expect(after.fields).toEqual([])
  })

  it('saves an existing envelope as a template (roles are placeholders, values not copied)', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Sam Lee', email: 'sam@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Kim Diaz', email: 'kim@example.com', role: 'cc', routingOrder: 1 },
    ])
    const tpl = await createTemplate(dana, { title: 'From envelope', fromEnvelopeId: envelope.id })
    expect(tpl.roles.map((r) => [r.name, r.role])).toEqual([['Signer 1', 'signer'], ['CC 1', 'cc']])
    expect(tpl.documents).toHaveLength(1)
    expect(tpl.documents[0]!.sha256).toBe(envelope.documents[0]!.sha256)
    expect(tpl.documents[0]!.id).not.toBe(envelope.documents[0]!.id)
    expect(tpl.fields).toHaveLength(envelope.fields.length)
    expect(JSON.stringify(tpl)).not.toContain('sam@example.com')
    expect(tpl.message).toBe('Please sign by Friday.')

    // Deleting the source envelope leaves the template's own copy intact.
    expect((await dana.request(`/api/envelopes/${envelope.id}`, { method: 'DELETE' })).status).toBe(204)
    expect((await dana.request(`/api/templates/${tpl.id}/documents/${tpl.documents[0]!.id}/file`)).status).toBe(200)
  })
})

describe('authz', () => {
  it("returns 404 for another user's template on every route, and lists only your own", async () => {
    const tpl = await leaseTemplate(dana)
    const eve = await signupAndLogin(t, { email: 'eve@example.com' })
    for (const [method, path] of [
      ['GET', ''], ['PATCH', ''], ['DELETE', ''], ['PUT', '/roles'], ['PUT', '/fields'], ['POST', '/envelopes'],
      ['GET', `/documents/${tpl.documents[0]!.id}/file`], ['DELETE', `/documents/${tpl.documents[0]!.id}`],
    ] as const) {
      const res = await eve.request(`/api/templates/${tpl.id}${path}`, { method, json: method === 'GET' || method === 'DELETE' ? undefined : {} })
      expect(res.status, `${method} ${path}`).toBe(404)
    }
    expect((await json<{ items: TemplateSummary[] }>(await eve.request('/api/templates'), 200)).items).toEqual([])
    // Even a co-member of the workspace cannot see a personal template (the shared library is ee).
    const colleague = await seedUser(t.deps, { workspaceId: dana.workspaceId, role: 'admin' })
    expect((await t.request(`/api/templates/${tpl.id}`, { headers: colleague.headers() })).status).toBe(404)
    // Saving someone else's envelope as a template is a 404 too.
    const { envelope } = await readyDraft(t, dana, [{ name: 'Sam Lee', email: 'sam@example.com', role: 'signer', routingOrder: 1 }])
    expect((await eve.request('/api/templates', { method: 'POST', json: { title: 'Mine now', fromEnvelopeId: envelope.id } })).status).toBe(404)
  })

  it('requires auth + CSRF, and viewers cannot create', async () => {
    expect((await t.request('/api/templates')).status).toBe(401)
    const noCsrf = await t.request('/api/templates', {
      method: 'POST',
      headers: { cookie: dana.jar.header(), 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'x' }),
    })
    expect(noCsrf.status).toBe(403)
    const viewer = await seedUser(t.deps, { workspaceId: dana.workspaceId, role: 'viewer' })
    const res = await t.request('/api/templates', { method: 'POST', headers: viewer.headers({ 'content-type': 'application/json' }), body: JSON.stringify({ title: 'x' }) })
    expect(res.status).toBe(403)
  })
})

describe('creating an envelope from a template', () => {
  it('creates a draft with real people in the roles, fields mapped, and an audited origin', async () => {
    const tpl = await leaseTemplate(dana)
    const env = await json<Envelope>(
      await dana.request(`/api/templates/${tpl.id}/envelopes`, { method: 'POST', json: { recipients: assignments(tpl, PEOPLE) } }),
      201,
    )
    expect(env).toMatchObject({ status: 'draft', title: 'Residential lease', message: 'Please review and sign.', expiryDays: 14 })
    expect(env.recipients.map((r) => [r.name, r.email, r.role, r.routingOrder])).toEqual([
      ['Lena Park', 'lena@example.com', 'signer', 1],
      ['Tomas Reyes', 'tomas@example.com', 'signer', 2],
      ['Ari Gold', 'ari@example.com', 'cc', 1],
    ])
    expect(env.recipients.map((r) => r.colorIndex)).toEqual(tpl.roles.map((r) => r.colorIndex))
    expect(env.documents).toHaveLength(1)
    expect(env.documents[0]!.sha256).toBe(tpl.documents[0]!.sha256)
    expect(env.fields).toHaveLength(4)
    const lena = env.recipients[0]!.id
    expect(env.fields.filter((f) => f.recipientId === lena).map((f) => f.kind).sort()).toEqual(['date_signed', 'signature'])
    expect(env.fields.find((f) => f.kind === 'text')).toMatchObject({ required: false, label: 'Unit number' })

    const trail = await json<AuditTrail>(await dana.request(`/api/envelopes/${env.id}/audit`), 200)
    expect(trail.events[0]).toMatchObject({ type: 'envelope.created', data: { templateId: tpl.id, templateTitle: 'Residential lease' } })
    expect(describeAuditEvent(trail.events[0]!)).toBe('Dana Okafor created the envelope from the template “Residential lease”.')

    // The envelope is independent: editing or deleting the template does not touch it.
    expect((await dana.request(`/api/templates/${tpl.id}`, { method: 'DELETE' })).status).toBe(204)
    const again = await json<Envelope>(await dana.request(`/api/envelopes/${env.id}`), 200)
    expect(again.fields).toHaveLength(4)
    expect((await dana.request(`/api/envelopes/${env.id}/documents/${env.documents[0]!.id}/file`)).status).toBe(200)
  })

  it('sends right away when asked, with overrides and access codes; the signer can open it', async () => {
    const tpl = await leaseTemplate(dana)
    const people = { ...PEOPLE, Landlord: { ...PEOPLE.Landlord, accessCode: '4821' } }
    const env = await json<Envelope>(
      await dana.request(`/api/templates/${tpl.id}/envelopes`, {
        method: 'POST',
        json: { recipients: assignments(tpl, people), title: '12 Elm St lease', send: true },
      }),
      201,
    )
    expect(env).toMatchObject({ status: 'sent', title: '12 Elm St lease' })
    expect(env.recipients[0]).toMatchObject({ status: 'sent', hasAccessCode: true })
    expect(env.recipients[1]!.status).toBe('pending') // routing order 2 waits
    const token = await tokenFor(t, 'lena@example.com')
    const view = await signer(t, token)
    expect(view.status).toBe(200)
  })

  it('requires exactly one person per role and rejects unknown roles', async () => {
    const tpl = await leaseTemplate(dana)
    const missing = await json<ApiError>(
      await dana.request(`/api/templates/${tpl.id}/envelopes`, {
        method: 'POST',
        json: { recipients: assignments(tpl, PEOPLE).slice(0, 2) },
      }),
      422,
    )
    expect(missing.error.details).toEqual([{ path: 'recipients', message: 'Choose someone for the Agent role.' }])

    const dupEmail = assignments(tpl, { ...PEOPLE, Tenant: PEOPLE.Landlord })
    expect((await dana.request(`/api/templates/${tpl.id}/envelopes`, { method: 'POST', json: { recipients: dupEmail } })).status).toBe(422)

    const unknown = [...assignments(tpl, PEOPLE), { roleId: 'trl_nope', name: 'X', email: 'x@example.com' }]
    expect((await dana.request(`/api/templates/${tpl.id}/envelopes`, { method: 'POST', json: { recipients: unknown } })).status).toBe(422)

    const empty = await createTemplate(dana, { title: 'Empty' })
    expect((await dana.request(`/api/templates/${empty.id}/envelopes`, { method: 'POST', json: { recipients: [] } })).status).toBe(409)
  })

  it('send=true is all-or-nothing: a blocked send leaves no draft behind', async () => {
    const tpl = await createTemplate(dana, { title: 'No signature fields' })
    await json<DocumentInfo>(await uploadTo(dana, tpl.id, await readFixture('simple')), 201)
    const withRole = await json<Template>(
      await dana.request(`/api/templates/${tpl.id}/roles`, { method: 'PUT', json: { roles: [{ name: 'Client', role: 'signer', routingOrder: 1 }] } }),
      200,
    )
    const res = await json<ApiError>(
      await dana.request(`/api/templates/${tpl.id}/envelopes`, {
        method: 'POST',
        json: { recipients: [{ roleId: withRole.roles[0]!.id, name: 'Cal', email: 'cal@example.com' }], send: true },
      }),
      422,
    )
    expect(res.error.code).toBe('send_blocked')
    const drafts = await json<{ items: unknown[] }>(await dana.request('/api/envelopes?view=drafts'), 200)
    expect(drafts.items).toEqual([])
  })
})

describe('plan limit', () => {
  it('free plan: 3 templates, the 4th is 402 quota_exceeded; usage shows in entitlements; pro is unlimited', async () => {
    await t.close()
    t = await createTestApp({ mode: 'cloud' })
    const u = await signupAndLogin(t, { email: 'fran@example.com', name: 'Fran Ito' })
    for (let i = 1; i <= 3; i++) await createTemplate(u, { title: `Template ${i}` })
    const over = await json<ApiError>(await u.request('/api/templates', { method: 'POST', json: { title: 'Template 4' } }), 402)
    expect(over.error).toMatchObject({ code: 'quota_exceeded', details: { key: 'templates', limit: 3, used: 3 } })

    const ent = await json<Entitlements>(await u.request('/api/entitlements'), 200)
    expect(ent.usage.templates).toBe(3)

    // Deleting one frees a slot.
    const list = await json<{ items: TemplateSummary[] }>(await u.request('/api/templates'), 200)
    expect((await u.request(`/api/templates/${list.items[0]!.id}`, { method: 'DELETE' })).status).toBe(204)
    await createTemplate(u, { title: 'Template 4' })

    await setSubscription(t.deps, u.workspaceId, { plan: 'pro', provider: 'manual' })
    for (let i = 5; i <= 6; i++) await createTemplate(u, { title: `Template ${i}` })
    expect((await json<{ items: TemplateSummary[] }>(await u.request('/api/templates'), 200)).items).toHaveLength(5)
  })

  it('self-host community has no template limit', async () => {
    for (let i = 1; i <= 5; i++) await createTemplate(dana, { title: `Template ${i}` })
    const ent = await json<Entitlements>(await dana.request('/api/entitlements'), 200)
    expect(ent.limits.templates).toBeNull()
    expect(ent.usage.templates).toBe(5)
  })
})

describe('template envelopes: access-code verifiers cannot come from a request body (task #231)', () => {
  it('ignores accessCodeHash / accessCodeHashes in the body (the internal pre-hashed option is not reachable)', async () => {
    const tpl = await leaseTemplate(dana)
    const forged = await hashPassword('PWNED-1')
    const byRole = Object.fromEntries(tpl.roles.map((r) => [r.id, forged]))
    const env = await json<Envelope>(
      await dana.request(`/api/templates/${tpl.id}/envelopes`, {
        method: 'POST',
        json: { recipients: assignments(tpl, PEOPLE).map((r) => ({ ...r, accessCodeHash: forged })), accessCodeHashes: byRole },
      }),
      201,
    )
    expect(env.recipients.map((r) => r.hasAccessCode)).toEqual([false, false, false])
  })
})
