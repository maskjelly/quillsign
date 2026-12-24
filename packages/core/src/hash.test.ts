import { describe, expect, it } from 'vitest'
import { GENESIS_HASH, hashAuditEvent, verifyChain, type AuditPayload } from './audit'
import type { AuditEvent } from './api/audit'
import { canonicalJson, sha256Hex } from './hash'
import { base32Crockford, newId, randomToken } from './ids'

describe('hashing', () => {
  it('sha256Hex matches the known vector', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('canonicalJson sorts keys at every depth and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined }, e: null })).toBe(
      '{"a":{"d":[1,{"y":2,"z":1}]},"b":1,"e":null}',
    )
  })

  it('verifyChain accepts a valid chain and pinpoints tampering', async () => {
    const base = { envelopeId: 'env_1', actorType: 'system' as const, actorId: null, actorLabel: 'Quillsign', ip: null, userAgent: null }
    const e1: AuditPayload = { ...base, seq: 1, type: 'envelope.created' as const, data: {}, createdAt: '2026-12-24T10:00:00.000Z' }
    const h1 = await hashAuditEvent(GENESIS_HASH, e1)
    const e2: AuditPayload = { ...base, seq: 2, type: 'envelope.sent' as const, data: { n: 1 }, createdAt: '2026-12-24T10:01:00.000Z' }
    const h2 = await hashAuditEvent(h1, e2)
    const toEvent = (e: AuditPayload, prevHash: string, hash: string): AuditEvent => ({
      id: `evt_${e.seq}`, seq: e.seq, type: e.type, actor: { type: e.actorType, id: e.actorId, label: e.actorLabel },
      ip: null, userAgent: null, data: e.data as Record<string, unknown>, createdAt: e.createdAt, prevHash, hash,
    })
    const events = [toEvent(e1, GENESIS_HASH, h1), toEvent(e2, h1, h2)]
    expect(await verifyChain('env_1', events)).toEqual({ valid: true, brokenAtSeq: null, headHash: h2 })
    events[1]!.data = { n: 2 }
    expect(await verifyChain('env_1', events)).toMatchObject({ valid: false, brokenAtSeq: 2 })
  })
})

describe('ids', () => {
  it('newId is prefix_ + 26 Crockford base32 chars', () => {
    expect(newId('env')).toMatch(/^env_[0-9a-hjkmnp-tv-z]{26}$/)
  })
  it('base32Crockford encodes 16 bytes into 26 chars', () => {
    expect(base32Crockford(new Uint8Array(16))).toBe('0'.repeat(26))
  })
  it('randomToken is 43 base64url chars', () => {
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})
