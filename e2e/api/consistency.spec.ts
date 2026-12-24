import { expect, test } from '@playwright/test'
import type { Envelope } from '@quillsign/core'
import { expectJson, fixture, getEnv, http, PASSWORD, signup, uniq, upload } from './lib'

test.describe('read-your-writes and concurrency', () => {
  test('PUT recipients / PUT fields responses reflect the write (20 rounds)', async () => {
    const u = await signup('Rory Readback')
    const stale: string[] = []
    for (let i = 0; i < 20; i++) {
      const env = await expectJson<Envelope>(await u.req('/api/envelopes', { json: { title: `rw ${i}` } }), 201)
      const doc = await expectJson<any>(await upload(u, env.id, await fixture()), 201)
      const put = await expectJson<Envelope>(
        await u.req(`/api/envelopes/${env.id}/recipients`, { method: 'PUT', json: { recipients: [{ name: 'R', email: uniq('rw'), role: 'signer', routingOrder: 1 }] } }),
        200,
      )
      if (put.recipients.length !== 1) stale.push(`round ${i}: PUT recipients returned ${put.recipients.length} recipients`)
      if (put.documents.length !== 1) stale.push(`round ${i}: PUT recipients returned ${put.documents.length} documents`)
      const rid = (await getEnv(u, env.id)).recipients[0]!.id
      const f = await expectJson<Envelope>(
        await u.req(`/api/envelopes/${env.id}/fields`, { method: 'PUT', json: { fields: [{ recipientId: rid, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60, w: 180, h: 48 }] } }),
        200,
      )
      if (f.fields.length !== 1 || f.recipients.length !== 1) stale.push(`round ${i}: PUT fields returned ${f.fields.length} fields / ${f.recipients.length} recipients`)
    }
    expect(stale, stale.join('\n')).toEqual([])
  })

  test('12 concurrent signups + envelope creates never return 500', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        const r = await http('/api/auth/signup', { json: { name: `Conc ${i}`, email: uniq(`conc${i}`), password: PASSWORD } })
        return r.status
      }),
    )
    expect(results.filter((s) => s >= 500), `statuses: ${results.join(',')}`).toEqual([])
    const u = await signup('Cora Concurrent', undefined, { verify: false })
    const creates = await Promise.all(Array.from({ length: 12 }, (_, i) => u.req('/api/envelopes', { json: { title: `c${i}` } }).then((r) => r.status)))
    expect(creates.filter((s) => s >= 500), `statuses: ${creates.join(',')}`).toEqual([])
  })
})
