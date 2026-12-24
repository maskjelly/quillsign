import { describe, expect, it } from 'vitest'
import type { AuditEvent } from './api/audit'
import { GENESIS_HASH, auditPayloadOf, hashAuditEvent, hashDocument, verifyChain } from './audit'
import { actorName, describeAuditEvent } from './audit-text'
import { canonicalJson, sha256Hex } from './hash'
import { sampleCertificateInput } from './testing/certificate-input'

const ENV = 'env_01jgk7w3m9x2c4v8b6n5t0q1rz'
const fresh = async () => structuredClone((await sampleCertificateInput()).events)

describe('audit hash formula (ARCHITECTURE §7)', () => {
  it('hash = sha256(prevHash + "\\n" + canonicalJson(payload)) with exactly the binding keys', async () => {
    const [first] = await fresh()
    const payload = auditPayloadOf(ENV, first!)
    expect(Object.keys(payload).sort()).toEqual(['actorId', 'actorLabel', 'actorType', 'createdAt', 'data', 'envelopeId', 'ip', 'seq', 'type', 'userAgent'])
    expect(first!.prevHash).toBe(GENESIS_HASH)
    expect(first!.hash).toBe(await sha256Hex(`${GENESIS_HASH}\n${canonicalJson(payload)}`))
    // Extra keys on the input are ignored, so callers cannot accidentally change the formula.
    expect(await hashAuditEvent(GENESIS_HASH, { ...payload, extra: 1 } as never)).toBe(first!.hash)
  })

  it('is stable for a known vector', async () => {
    const h = await hashAuditEvent(GENESIS_HASH, {
      envelopeId: 'env_1', seq: 1, type: 'envelope.created', actorType: 'system', actorId: null, actorLabel: 'Quillsign',
      ip: null, userAgent: null, data: { b: 2, a: [1, { d: null, c: 'x' }] }, createdAt: '2026-12-24T10:00:00.000Z',
    })
    expect(h).toBe(await sha256Hex(`${GENESIS_HASH}\n{"actorId":null,"actorLabel":"Quillsign","actorType":"system","createdAt":"2026-12-24T10:00:00.000Z","data":{"a":[1,{"c":"x","d":null}],"b":2},"envelopeId":"env_1","ip":null,"seq":1,"type":"envelope.created","userAgent":null}`))
  })
})

describe('verifyChain detects any tampering', () => {
  it('accepts the untouched chain in any order of delivery', async () => {
    const events = await fresh()
    const ok = await verifyChain(ENV, [...events].reverse())
    expect(ok).toEqual({ valid: true, brokenAtSeq: null, headHash: events.at(-1)!.hash })
  })

  const mutations: [string, (e: AuditEvent) => void][] = [
    ['type', (e) => { e.type = 'recipient.declined' }],
    ['actor.type', (e) => { e.actor.type = e.actor.type === 'api_key' ? 'user' : 'api_key' }],
    ['actor.id', (e) => { e.actor.id = 'rcp_other' }],
    ['actor.label', (e) => { e.actor.label = 'Mallory <m@x.test>' }],
    ['ip', (e) => { e.ip = '192.0.2.1' }],
    ['userAgent', (e) => { e.userAgent = 'curl/8' }],
    ['data', (e) => { e.data = { ...e.data, injected: true } }],
    ['createdAt', (e) => { e.createdAt = '2027-01-03T16:30:00.001Z' }],
    ['hash', (e) => { e.hash = 'f'.repeat(64) }],
    ['prevHash', (e) => { e.prevHash = 'e'.repeat(64) }],
  ]
  for (const [name, mutate] of mutations) {
    it(`edited ${name}`, async () => {
      for (const target of [0, 3, 9]) {
        const events = await fresh()
        mutate(events[target]!)
        const res = await verifyChain(ENV, events)
        expect(res.valid).toBe(false)
        expect(res.brokenAtSeq).toBe(target + 1)
      }
    })
  }

  it('a different envelope id', async () => {
    expect((await verifyChain('env_other', await fresh())).brokenAtSeq).toBe(1)
  })

  it('deleted event', async () => {
    const events = await fresh()
    events.splice(4, 1)
    expect(await verifyChain(ENV, events)).toMatchObject({ valid: false, brokenAtSeq: 6 })
  })

  it('deleted tail is only detectable against the recorded head hash', async () => {
    const events = await fresh()
    const head = events.at(-1)!.hash
    const truncated = await verifyChain(ENV, events.slice(0, -1))
    expect(truncated.valid).toBe(true)
    expect(truncated.headHash).not.toBe(head) // why the certificate prints the head hash
  })

  it('inserted and duplicated events', async () => {
    const events = await fresh()
    const dup = { ...events[2]!, id: 'evt_dup' }
    expect((await verifyChain(ENV, [...events, dup])).valid).toBe(false)
    const shifted = events.map((e) => (e.seq >= 5 ? { ...e, seq: e.seq + 1 } : e))
    expect(await verifyChain(ENV, shifted)).toMatchObject({ valid: false, brokenAtSeq: 6 })
  })

  it('swapped events (re-sequenced)', async () => {
    const events = await fresh()
    const a = events[3]!
    const b = events[4]!
    ;[a.seq, b.seq] = [b.seq, a.seq]
    expect(await verifyChain(ENV, events)).toMatchObject({ valid: false, brokenAtSeq: 4 })
  })

  it('empty chain is valid with the genesis head', async () => {
    expect(await verifyChain(ENV, [])).toEqual({ valid: true, brokenAtSeq: null, headHash: GENESIS_HASH })
  })
})

describe('hashDocument', () => {
  it('is SHA-256 of the bytes', async () => {
    expect(await hashDocument(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(await hashDocument(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
})

describe('describeAuditEvent', () => {
  const ev = (type: AuditEvent['type'], data: Record<string, unknown> = {}, label = 'Dana Okafor <dana@x.test>') => ({ type, actor: { type: 'recipient' as const, id: 'r', label }, data })
  it('writes plain sentences for every event type', () => {
    expect(describeAuditEvent(ev('recipient.signed'))).toBe('Dana Okafor signed.')
    expect(describeAuditEvent(ev('recipient.signed', { authentication: 'account_session' }))).toBe('Dana Okafor signed from their Quillsign account.')
    expect(describeAuditEvent(ev('recipient.viewed', { authentication: 'account_session' }))).toBe('Dana Okafor opened the document from their Quillsign account.')
    expect(describeAuditEvent(ev('recipient.signed', { authentication: 'embedded' }))).toBe('Dana Okafor signed.')
    expect(describeAuditEvent(ev('recipient.declined', { reason: 'Wrong amount' }))).toBe('Dana Okafor declined to sign. Reason: “Wrong amount”.')
    expect(describeAuditEvent(ev('recipient.invited', { recipientName: 'Sam' }, 'Quillsign'))).toBe('Sam was invited to sign.')
    expect(describeAuditEvent(ev('envelope.voided', { reason: 'Typo' }, 'Alex <a@x.test>'))).toBe('Alex voided the envelope. Reason: “Typo”.')
    expect(describeAuditEvent(ev('recipient.corrected', { recipientName: 'Sam', oldEmail: 'a@x.test', newEmail: 'b@x.test' }, 'Alex <a@x.test>'))).toBe('Alex corrected the details of Sam (email a@x.test → b@x.test).')
    expect(describeAuditEvent(ev('document.downloaded', { filename: 'Lease.pdf' }))).toBe('Dana Okafor downloaded Lease.pdf.')
    const all: AuditEvent['type'][] = ['envelope.created', 'envelope.sent', 'recipient.invited', 'recipient.email_failed', 'recipient.viewed', 'recipient.consented', 'recipient.access_code_passed', 'recipient.access_code_failed', 'recipient.signed', 'recipient.declined', 'recipient.reminded', 'recipient.corrected', 'envelope.completed', 'envelope.voided', 'envelope.expired', 'document.downloaded', 'recipient.sms_sent', 'recipient.sms_verified', 'recipient.sms_failed']
    for (const t of all) expect(describeAuditEvent(ev(t))).toMatch(/\.$/)
  })
  it('actorName strips the email', () => {
    expect(actorName('Dana Okafor <dana@x.test>')).toBe('Dana Okafor')
    expect(actorName('<dana@x.test>')).toBe('<dana@x.test>')
    expect(actorName('Quillsign')).toBe('Quillsign')
  })
  it('never names Quillsign as the system actor under white label (#219)', () => {
    expect(actorName('Quillsign', { whiteLabel: true, brandName: ' Acme Legal ' })).toBe('Acme Legal')
    expect(actorName('Quillsign', { whiteLabel: true })).toBe('System')
    expect(actorName('Quillsign', { whiteLabel: true, brandName: '  ' })).toBe('System')
    expect(actorName('Quillsign', { whiteLabel: false, brandName: 'Acme Legal' })).toBe('Quillsign')
    expect(actorName('Dana Okafor <dana@x.test>', { whiteLabel: true, brandName: 'Acme Legal' })).toBe('Dana Okafor')
    const system = { type: 'envelope.voided' as const, actor: { type: 'system' as const, id: null, label: 'Quillsign' }, data: {} }
    expect(describeAuditEvent(system, { whiteLabel: true, brandName: 'Acme Legal' })).toBe('Acme Legal voided the envelope.')
    expect(describeAuditEvent(system, { whiteLabel: true })).toBe('System voided the envelope.')
    expect(describeAuditEvent(system)).toBe('Quillsign voided the envelope.')
  })
})
