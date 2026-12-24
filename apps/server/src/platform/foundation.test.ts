import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../testing/index'
import { createOutboxMailer, readOutbox } from './mail/index'
import { createFsStorage } from './storage/index'
import { hashPassword, verifyPassword } from './crypto'
import { redactPath } from './logger'

describe('server foundation', () => {
  let t: TestApp
  beforeAll(async () => {
    t = await createTestApp()
  })
  afterAll(async () => {
    await t.close()
  })

  it('serves /api/health', async () => {
    const res = await t.request('/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, version: expect.any(String), mode: 'selfhost', adminSetupRequired: true })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('returns ApiError JSON for unknown API routes', async () => {
    const res = await t.request('/api/nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } })
  })

  it('creates every table on an empty DATA_DIR', async () => {
    const rows = await t.deps.db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)
    const names = rows.map((r) => r.name)
    for (const table of [
      'users', 'sessions', 'password_reset_tokens', 'email_verification_tokens', 'workspaces', 'memberships', 'files',
      'envelopes', 'documents', 'recipients', 'fields', 'signing_tokens', 'signer_sessions', 'consents', 'signatures',
      'audit_events', 'api_keys', 'subscriptions', 'entitlement_overrides',
    ]) {
      expect(names).toContain(table)
    }
  })

  it('serves the plan catalog', async () => {
    const res = await t.request('/api/plans')
    const body = (await res.json()) as { items: { id: string }[] }
    expect(body.items.map((p) => p.id)).toEqual(['community', 'free', 'pro', 'team', 'enterprise'])
  })

  it('ignores an unknown session cookie (anonymous request)', async () => {
    const res = await t.request('/api/health', { headers: { cookie: 'qs_session=not-a-real-token' } })
    expect(res.status).toBe(200)
  })
})

describe('adapters', () => {
  let dir: string
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'quillsign-adapters-'))
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('storage round-trips and rejects path traversal', async () => {
    const storage = createFsStorage(path.join(dir, 'files'))
    await storage.put('documents/env_1/doc_1.pdf', new Uint8Array([1, 2, 3]), 'application/pdf')
    expect([...(await storage.get('documents/env_1/doc_1.pdf'))]).toEqual([1, 2, 3])
    for (const bad of ['../x', 'documents/../../x', '/etc/passwd', 'Documents/x', 'a\\b', 'a/..', '']) {
      await expect(storage.put(bad, new Uint8Array(), 'x')).rejects.toThrow()
    }
    await expect(storage.get('documents/env_1/missing.pdf')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('outbox writes readable JSON with meta.links', async () => {
    const mailer = createOutboxMailer(dir, 'Quillsign <no-reply@localhost>')
    await mailer.send({
      to: 'Dana@Example.com',
      subject: 'Please sign',
      text: 'Sign here',
      html: '<p>Sign here</p>',
      attachments: [{ filename: 'a.pdf', contentType: 'application/pdf', content: new Uint8Array(10) }],
      meta: { kind: 'sign_request', envelopeId: 'env_1', links: { sign: 'http://localhost:5173/sign/abc' } },
    })
    const [mail] = await readOutbox(dir, { kind: 'sign_request', to: 'dana@example.com' })
    expect(mail?.meta.links.sign).toBe('http://localhost:5173/sign/abc')
    expect(mail?.attachments).toEqual([{ filename: 'a.pdf', contentType: 'application/pdf', size: 10 }])
  })

  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('correct horse battery')
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/)
    expect(await verifyPassword('correct horse battery', hash)).toBe(true)
    expect(await verifyPassword('wrong password!', hash)).toBe(false)
  })

  it('redacts signer tokens from logged paths', () => {
    expect(redactPath('/api/sign/abcDEF123/submit')).toBe('/api/sign/:token/submit')
    expect(redactPath('/reset?token=secret')).toBe('/reset?token=:redacted')
  })
})
