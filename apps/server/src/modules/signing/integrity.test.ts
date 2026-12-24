import { crc32, deflateSync } from 'node:zlib'
import type { ApiError, Envelope, SignerView, SubmitSigningResponse } from '@quillsign/core'
import { CONSENT_DISCLOSURE } from '@quillsign/core/consent'
import { decodePngDataUrl, encodePngDataUrl } from '@quillsign/core/png'
import { and, eq, like } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { hashPassword } from '../../platform/crypto'
import { createTestApp, type TestApp } from '../../testing/index'
import { auditEvents } from '../audit/schema'
import { fields as fieldsTable, recipients as recipientsTable } from '../envelopes/schema'
import { getEnvelopeRow } from '../envelopes/load'
import { createDraft, json, putFields, putRecipients, readyDraft, send, signer, TINY_PNG, tokenFor, uploadFixture } from '../envelopes/test-support'
import { files } from '../files/schema'
import type { SignerContext } from './resolve'
import { consents, signatures, signerSessions, signingTokens } from './schema'
import { checkAccessCode, declineSigning, giveConsent } from './service'
import { hashToken } from './tokens'

// Regression tests for the signing review findings: commit-time revalidation (#62, #82), full mark decoding
// (#68/#86), staged-mark cleanup (#69), idempotent consent (#71), retried final submit (#72), one signing
// instant for date_signed (#75), locked completed view (#78) and atomic access-code attempts (#91).

let t: TestApp
let dana: SignedInUser

beforeEach(async () => {
  t = await createTestApp()
  dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
})
afterEach(async () => {
  await t.close()
})

const consent = (token: string, cookie?: string) =>
  signer(t, token, '/consent', { json: { agreed: true, disclosureVersion: CONSENT_DISCLOSURE.version }, ...(cookie ? { cookie } : {}) })

function submitBody(view: SignerView, opts: { png?: string; initials?: string } = {}) {
  const values = view.fields
    .filter((f) => f.mine && (f.kind === 'text' || f.kind === 'checkbox' || f.kind === 'name'))
    .map((f) => ({ fieldId: f.id, value: f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? '') : 'ok' }))
  return {
    values,
    signature: { method: 'draw', imagePng: opts.png ?? TINY_PNG },
    ...(opts.initials ? { initials: { method: 'draw', imagePng: opts.initials } } : {}),
    timeZone: 'America/New_York',
  }
}

async function readyToSign(token: string): Promise<SignerView> {
  return json<SignerView>(await consent(token), 200)
}

/** Run `during` once, at the first mark write: after the request's checks, before its transaction. */
function duringMarkStorage(during: () => Promise<void>) {
  const put = t.deps.storage.put.bind(t.deps.storage)
  let fired = false
  t.deps.storage.put = async (key, bytes, type) => {
    if (!fired && key.startsWith('signatures/')) {
      fired = true
      await during()
    }
    return put(key, bytes, type)
  }
}

/** A SignerContext as a request would have resolved it now: later changes make it stale. */
async function snapshot(token: string, envelopeId: string, email = 'ana@example.com'): Promise<SignerContext> {
  const [tok] = await t.deps.db.select().from(signingTokens).where(eq(signingTokens.tokenHash, hashToken(token)))
  const rs = await t.deps.db.select().from(recipientsTable).where(eq(recipientsTable.envelopeId, envelopeId))
  const recipient = rs.find((r) => r.email === email)!
  return {
    tokenId: tok!.id,
    scope: 'sign',
    envelope: await getEnvelopeRow(t.deps.db, envelopeId),
    recipient,
    recipients: rs,
    accessCodePassed: false,
    verification: null,
    unlocked: false,
    embedded: false,
  } as unknown as SignerContext
}
const meta = { ip: null, userAgent: null }

async function recipientRow(email: string) {
  const [row] = await t.deps.db.select().from(recipientsTable).where(eq(recipientsTable.email, email))
  return row!
}

async function signatureFiles(envelopeId: string) {
  return t.deps.db.select().from(files).where(like(files.storageKey, `signatures/${envelopeId}/%`))
}

async function blobExists(key: string): Promise<boolean> {
  return t.deps.storage.get(key).then(
    () => true,
    () => false,
  )
}

async function eventTypes(envelopeId: string) {
  return (await t.deps.db.select({ type: auditEvents.type }).from(auditEvents).where(eq(auditEvents.envelopeId, envelopeId))).map((e) => e.type)
}

/** Nothing of a rejected submit may remain: recipient unsigned, no signature rows, files rows or blobs. */
async function expectNothingCommitted(envelopeId: string, email: string, staged: string[]) {
  expect((await recipientRow(email)).status).toBe('viewed')
  expect(await t.deps.db.select().from(signatures).where(eq(signatures.envelopeId, envelopeId))).toEqual([])
  expect(await signatureFiles(envelopeId)).toEqual([])
  for (const key of staged) expect(await blobExists(key)).toBe(false)
  expect(await eventTypes(envelopeId)).not.toContain('recipient.signed')
}

function recordKeys(): string[] {
  const keys: string[] = []
  const put = t.deps.storage.put.bind(t.deps.storage)
  t.deps.storage.put = async (key, bytes, type) => {
    if (key.startsWith('signatures/')) keys.push(key)
    return put(key, bytes, type)
  }
  return keys
}

describe('submit re-checks authority inside its transaction (#62, #82)', () => {
  it('a void during an in-flight submit rejects it and invites no next signer', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 2 },
    ])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const keys = recordKeys()
    duringMarkStorage(async () => {
      expect((await dana.request(`/api/envelopes/${envelope.id}/void`, { method: 'POST', json: { reason: 'Wrong file' } })).status).toBe(200)
    })
    const res = await json<ApiError>(await signer(t, token, '/submit', { json: submitBody(view) }), 410)
    expect(res.error).toMatchObject({ code: 'envelope_closed', message: 'The sender cancelled this document.' })
    await expectNothingCommitted(envelope.id, 'ana@example.com', keys)
    expect((await recipientRow('ben@example.com')).status).toBe('pending')
    expect(await t.outbox({ kind: 'sign_request', to: 'ben@example.com' })).toEqual([])
  })

  it('expiry during an in-flight submit rejects it', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`, { method: 'PATCH', json: { expiryDays: 1 } }), 200)
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    t.clock.advance(24 * 60 * 60 * 1000 - 1000)
    const keys = recordKeys()
    duringMarkStorage(async () => t.clock.advance(2000))
    const res = await signer(t, token, '/submit', { json: submitBody(view) })
    expect(res.status).toBe(410)
    await expectNothingCommitted(envelope.id, 'ana@example.com', keys)
  })

  it('a decline by another signer during an in-flight submit rejects it', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
    ])
    await send(dana, envelope.id)
    const ana = await tokenFor(t, 'ana@example.com')
    const ben = await tokenFor(t, 'ben@example.com')
    const view = await readyToSign(ana)
    const keys = recordKeys()
    duringMarkStorage(async () => {
      expect((await signer(t, ben, '/decline', { json: { reason: 'No' } })).status).toBe(200)
    })
    const res = await json<ApiError>(await signer(t, ana, '/submit', { json: submitBody(view) }), 410)
    expect(res.error.code).toBe('envelope_closed')
    await expectNothingCommitted(envelope.id, 'ana@example.com', keys)
  })

  it('a link revoked (as by a recipient correction) during an in-flight submit is refused', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const keys = recordKeys()
    duringMarkStorage(async () => {
      await t.deps.db.update(signingTokens).set({ revokedAt: t.clock() }).where(eq(signingTokens.tokenHash, hashToken(token)))
    })
    const res = await json<ApiError>(await signer(t, token, '/submit', { json: submitBody(view) }), 404)
    expect(res.error.code).toBe('token_invalid')
    await expectNothingCommitted(envelope.id, 'ana@example.com', keys)
  })

  it('a recipient identity changed during an in-flight submit is refused even with a live link', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const keys = recordKeys()
    duringMarkStorage(async () => {
      await t.deps.db.update(recipientsTable).set({ email: 'someone.else@example.com' })
    })
    expect((await json<ApiError>(await signer(t, token, '/submit', { json: submitBody(view) }), 404)).error.code).toBe('token_invalid')
    expect((await recipientRow('someone.else@example.com')).status).toBe('viewed')
    expect(await signatureFiles(envelope.id)).toEqual([])
    for (const key of keys) expect(await blobExists(key)).toBe(false)
  })

  it('consent and decline also refuse a link revoked after the request resolved it', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const ctx = await snapshot(token, envelope.id)
    await t.deps.db.update(signingTokens).set({ revokedAt: t.clock() }).where(eq(signingTokens.tokenHash, hashToken(token)))
    await expect(giveConsent(t.deps, ctx, meta, CONSENT_DISCLOSURE.version)).rejects.toMatchObject({ code: 'token_invalid' })
    await expect(declineSigning(t.deps, ctx, meta, 'x')).rejects.toMatchObject({ code: 'token_invalid' })
    expect(await t.deps.db.select().from(consents)).toEqual([])
    expect((await recipientRow('ana@example.com')).status).toBe('sent')
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)).status).toBe('sent')
  })
})

// ---- PNG builders for damaged-mark cases ----

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(Buffer.from(type, 'latin1'), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) >>> 0)
  return out
}

/** An 8-bit RGBA PNG; `idat` overrides the compressed pixel data, `claimHeight` the IHDR height. */
function rgbaPng(width: number, height: number, opts: { idat?: Uint8Array; claimHeight?: number } = {}): string {
  const ihdr = new Uint8Array(13)
  const v = new DataView(ihdr.buffer)
  v.setUint32(0, width)
  v.setUint32(4, opts.claimHeight ?? height)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const raw = new Uint8Array(height * (1 + width * 4))
  for (let y = 0; y < height; y++) raw.fill(0x40, y * (1 + width * 4) + 1, (y + 1) * (1 + width * 4))
  const idat = opts.idat ?? deflateSync(raw)
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return encodePngDataUrl(Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array())]))
}

describe('adopted marks are fully decoded before commit (#68)', () => {
  it('damaged images are a field error; nothing is stored and the signer can retry', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const keys = recordKeys()

    const good = deflateSync(new Uint8Array(10 * (1 + 10 * 4)))
    const corruptStream = Uint8Array.from(good)
    const mid = Math.floor(corruptStream.length / 2)
    corruptStream[mid] = corruptStream[mid]! ^ 0xff // valid CRC, broken zlib stream
    const badCrc = decodePngDataUrl(rgbaPng(10, 10))
    badCrc[30] = badCrc[30]! ^ 0x01 // inside IHDR: checksum mismatch
    const cases = {
      zlib: rgbaPng(10, 10, { idat: corruptStream }),
      truncatedRows: rgbaPng(10, 5, { claimHeight: 10 }), // header promises more rows than the data holds
      badFilter: rgbaPng(10, 10, { idat: deflateSync(new Uint8Array(10 * (1 + 10 * 4)).fill(9)) }),
      checksum: encodePngDataUrl(badCrc),
    }
    for (const [name, png] of Object.entries(cases)) {
      const res = await json<ApiError>(await signer(t, token, '/submit', { json: submitBody(view, { png }) }), 422)
      expect(res.error.code, name).toBe('validation_failed')
      expect((res.error.details as { path: string }[])[0]!.path, name).toBe('signature.imagePng')
    }
    await expectNothingCommitted(envelope.id, 'ana@example.com', keys)

    const ok = await json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: submitBody(view, { png: rgbaPng(10, 10) }) }), 200)
    expect(ok.envelopeStatus).toBe('completed')
    const env = await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)
    expect(env.completedSha256).toBeTruthy()
  })
})

async function draftWithInitials() {
  const env = await createDraft(dana)
  const doc = await uploadFixture(t, dana, env.id)
  const withRecipients = await putRecipients(dana, env.id, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
  const rid = withRecipients.recipients[0]!.id
  await putFields(dana, env.id, [
    { recipientId: rid, documentId: doc.id, kind: 'signature', page: 0, x: 72, y: 60, w: 180, h: 48 },
    { recipientId: rid, documentId: doc.id, kind: 'initials', page: 0, x: 300, y: 60, w: 60, h: 30 },
  ])
  await send(dana, env.id)
  return env
}

describe('staged mark writes are cleaned up on failure (#69)', () => {
  it('a failing second blob write leaves no first mark behind', async () => {
    const env = await draftWithInitials()
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const put = t.deps.storage.put.bind(t.deps.storage)
    let n = 0
    t.deps.storage.put = async (key, bytes, type) => {
      if (key.startsWith('signatures/') && ++n === 2) throw new Error('disk full')
      return put(key, bytes, type)
    }
    const keys = recordKeys()
    expect((await signer(t, token, '/submit', { json: submitBody(view, { initials: TINY_PNG }) })).status).toBe(500)
    expect(keys).toHaveLength(2)
    await expectNothingCommitted(env.id, 'ana@example.com', keys)
  })

  it('a failing files-row insert removes its blob and the earlier staged mark', async () => {
    const env = await draftWithInitials()
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const keys = recordKeys()
    const db = t.deps.db
    const insert = db.insert.bind(db)
    let n = 0
    db.insert = ((table: Parameters<typeof db.insert>[0]) => {
      if (table === files && ++n === 2) throw new Error('database unavailable')
      return insert(table)
    }) as typeof db.insert
    try {
      expect((await signer(t, token, '/submit', { json: submitBody(view, { initials: TINY_PNG }) })).status).toBe(500)
    } finally {
      db.insert = insert
    }
    expect(keys).toHaveLength(2)
    await expectNothingCommitted(env.id, 'ana@example.com', keys)
  })

  it('a transaction that fails after staging removes every staged mark', async () => {
    const env = await draftWithInitials()
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const keys = recordKeys()
    duringMarkStorage(async () => {
      await t.deps.db.delete(consents) // consent withdrawn underneath: the commit-time check refuses
    })
    const res = await json<ApiError>(await signer(t, token, '/submit', { json: submitBody(view, { initials: TINY_PNG }) }), 409)
    expect(res.error.message).toMatch(/Consent required/)
    await expectNothingCommitted(env.id, 'ana@example.com', keys)
  })
})

describe('consent is recorded once (#71)', () => {
  it('concurrent posts record one consent and one audit event per recipient', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 1 },
    ])
    await send(dana, envelope.id)
    const ana = await tokenFor(t, 'ana@example.com')
    const ben = await tokenFor(t, 'ben@example.com')
    const results = await Promise.all([consent(ana), consent(ben), consent(ana), consent(ben), consent(ana)])
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    const rows = await t.deps.db.select().from(consents)
    expect(rows.map((r) => r.recipientId).sort()).toEqual([(await recipientRow('ana@example.com')).id, (await recipientRow('ben@example.com')).id].sort())
    expect((await eventTypes(envelope.id)).filter((e) => e === 'recipient.consented')).toHaveLength(2)
  })

  it('the database refuses a second consent row for one recipient', async () => {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }])
    await send(dana, envelope.id)
    await json<SignerView>(await consent(await tokenFor(t, 'ana@example.com')), 200)
    const [row] = await t.deps.db.select().from(consents)
    await expect(t.deps.db.insert(consents).values({ ...row!, id: 'cns_duplicate' })).rejects.toThrow()
    expect(await t.deps.db.select().from(consents).where(eq(consents.envelopeId, envelope.id))).toHaveLength(1)
  })
})

describe('a retried final submit (#72)', () => {
  it('returns 409 invalid_state after completion; other closed cases keep 410', async () => {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Cy', email: 'cy@example.com', role: 'cc', routingOrder: 1 },
    ], { extraFields: false })
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    const body = submitBody(view)
    expect((await json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: body }), 200)).envelopeStatus).toBe('completed')
    // The final response was lost; the client retries with the same link (now download scope).
    const retry = await json<ApiError>(await signer(t, token, '/submit', { json: body }), 409)
    expect(retry.error.code).toBe('invalid_state')
    expect(await t.deps.db.select().from(signatures).where(eq(signatures.envelopeId, envelope.id))).toHaveLength(1)
    // A cc on the completed envelope never signed: the terminal response stays.
    const cy = await tokenFor(t, 'cy@example.com', 'completed')
    expect((await json<ApiError>(await signer(t, cy, '/submit', { json: body }), 410)).error.code).toBe('envelope_closed')
  })
})

describe('date signed uses the recorded signing instant (#75)', () => {
  it('crossing midnight in the signer time zone during submit stamps the commit day', async () => {
    t.clock.set('2026-12-25T04:00:00.000Z')
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Ben', email: 'ben@example.com', role: 'signer', routingOrder: 2 },
    ])
    await send(dana, envelope.id)
    const token = await tokenFor(t, 'ana@example.com')
    const view = await readyToSign(token)
    t.clock.set('2026-12-25T04:59:59.500Z') // 23:59:59.5 on Dec 24 in New York
    duringMarkStorage(async () => t.clock.advance(1000)) // commit happens at 00:00:00.5 on Dec 25
    await json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: submitBody(view) }), 200)

    const ana = await recipientRow('ana@example.com')
    expect(ana.signedAt!.toISOString()).toBe('2026-12-25T05:00:00.500Z')
    const [date] = await t.deps.db
      .select({ value: fieldsTable.value, filledAt: fieldsTable.filledAt })
      .from(fieldsTable)
      .where(and(eq(fieldsTable.recipientId, ana.id), eq(fieldsTable.kind, 'date_signed')))
    expect(date).toEqual({ value: 'December 25, 2026', filledAt: ana.signedAt })
  })
})

describe('access codes (#78, #91)', () => {
  async function codeEnvelope() {
    const { envelope } = await readyDraft(t, dana, [
      { name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1, accessCode: 'tulip-42' },
    ], { extraFields: false })
    await send(dana, envelope.id)
    return { envelope, token: await tokenFor(t, 'ana@example.com') }
  }


  it('a completed envelope asks for the code before showing signed values or marks', async () => {
    const { envelope, token } = await codeEnvelope()
    const unlock = await signer(t, token, '/access-code', { json: { code: 'tulip-42' } })
    const cookie = unlock.headers.getSetCookie().find((c) => c.startsWith('qs_signer='))!.split(';')[0]!
    await consent(token, cookie)
    const view = await json<SignerView>(await signer(t, token, '', { cookie }), 200)
    await json<SubmitSigningResponse>(await signer(t, token, '/submit', { json: submitBody(view), cookie }), 200)

    const download = await tokenFor(t, 'ana@example.com', 'completed')
    const locked = await json<SignerView>(await signer(t, download), 200)
    expect(locked).toMatchObject({ state: 'access_code_required', documents: [], fields: [], downloads: { completed: false, certificate: false } })
    expect(JSON.stringify(locked)).not.toContain('data:image/png')
    expect((await signer(t, download, '/completed')).status).toBe(403)

    const opened = await signer(t, download, '/access-code', { json: { code: 'tulip-42' } })
    const v = await json<SignerView>(opened, 200)
    expect(v.state).toBe('envelope_completed')
    expect(v.fields.find((f) => f.kind === 'signature')!.imageDataUrl).toMatch(/^data:image\/png;base64,/)
    expect((await json<Envelope>(await dana.request(`/api/envelopes/${envelope.id}`), 200)).status).toBe('completed')
  })

  it('a correct code checked against a stale snapshot cannot bypass a lockout', async () => {
    const { envelope, token } = await codeEnvelope()
    const ctx = await snapshot(token, envelope.id) // taken while 0 failures
    await t.deps.db.update(recipientsTable).set({ accessCodeFailures: 5 }) // locked meanwhile
    await expect(checkAccessCode(t.deps, ctx, meta, 'tulip-42')).rejects.toMatchObject({ code: 'access_code_locked' })
    expect(await t.deps.db.select().from(signerSessions)).toEqual([])
    expect((await recipientRow('ana@example.com')).accessCodeFailures).toBe(5)
  })

  it('the old code checked against a replaced credential opens nothing', async () => {
    const { envelope, token } = await codeEnvelope()
    const ctx = await snapshot(token, envelope.id)
    const other = await snapshot(token, envelope.id)
    // Replace the code hash underneath (as a correction would), keeping the token live to isolate the check.
    await t.deps.db.update(recipientsTable).set({ accessCodeHash: await hashPassword('new-code-7') })
    await expect(checkAccessCode(t.deps, ctx, meta, 'tulip-42')).rejects.toMatchObject({ code: 'access_code_required' })
    expect(await t.deps.db.select().from(signerSessions)).toEqual([])
    // And a revoked token refuses outright.
    await t.deps.db.update(signingTokens).set({ revokedAt: t.clock() })
    await expect(checkAccessCode(t.deps, other, meta, 'tulip-42')).rejects.toMatchObject({ code: 'token_invalid' })
  })

  it('concurrent wrong codes lock at exactly the limit', async () => {
    const { envelope, token } = await codeEnvelope()
    const ctxs = await Promise.all(Array.from({ length: 7 }, () => snapshot(token, envelope.id)))
    const outcomes = await Promise.allSettled(ctxs.map((c) => checkAccessCode(t.deps, c, meta, 'wrong')))
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(5)
    expect(outcomes.filter((o) => o.status === 'rejected').every((o) => (o as PromiseRejectedResult).reason.code === 'access_code_locked')).toBe(true)
    expect((await recipientRow('ana@example.com')).accessCodeFailures).toBe(5)
    expect((await eventTypes(envelope.id)).filter((e) => e === 'recipient.access_code_failed')).toHaveLength(5)
    // The right code is refused once locked, and creates no session.
    await expect(checkAccessCode(t.deps, ctxs[0]!, meta, 'tulip-42')).rejects.toMatchObject({ code: 'access_code_locked' })
    expect(await t.deps.db.select().from(signerSessions)).toEqual([])
  })
})
