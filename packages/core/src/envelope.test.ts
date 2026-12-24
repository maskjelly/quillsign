import { describe, expect, it } from 'vitest'
import type { EnvelopeStatus, RecipientRole, RecipientStatus } from './api/common'
import {
  ENVELOPE_STATUSES, EnvelopeStateError, afterRecipientSigned, assertEditable, assertTransition, canTransition,
  currentRoutingOrder, expiresAtFor, formatDateSigned, invitableRecipients, isEditable, isFieldInPage, isPastExpiry,
  isSigningComplete, isTerminal, nextColorIndex, signerTurn, validateForSend, type RoutingRecipient, type SendCheckInput,
} from './envelope'

const r = (id: string, routingOrder: number, status: RecipientStatus = 'pending', role: RecipientRole = 'signer'): RoutingRecipient => ({ id, role, status, routingOrder })
const ids = (rs: RoutingRecipient[]) => rs.map((x) => x.id)

describe('envelope transitions', () => {
  it('allows exactly the §4.1 graph', () => {
    const allowed = new Set(['draft>sent', 'sent>completed', 'sent>declined', 'sent>voided', 'sent>expired'])
    for (const from of ENVELOPE_STATUSES) {
      for (const to of ENVELOPE_STATUSES) expect(canTransition(from, to), `${from}>${to}`).toBe(allowed.has(`${from}>${to}`))
    }
  })

  it('assertTransition / assertEditable throw invalid_state errors', () => {
    expect(() => assertTransition('draft', 'sent')).not.toThrow()
    expect(() => assertTransition('completed', 'voided')).toThrow(EnvelopeStateError)
    try {
      assertEditable('sent')
    } catch (e) {
      expect(e).toBeInstanceOf(EnvelopeStateError)
      expect((e as EnvelopeStateError).code).toBe('invalid_state')
    }
    expect(() => assertEditable('draft')).not.toThrow()
  })

  it('terminal and editable sets', () => {
    expect(ENVELOPE_STATUSES.filter(isTerminal)).toEqual(['completed', 'declined', 'voided', 'expired'])
    expect(ENVELOPE_STATUSES.filter(isEditable)).toEqual(['draft'])
  })
})

describe('routing', () => {
  it('sequential: one step at a time', () => {
    let rs = [r('a', 1), r('b', 2), r('c', 3)]
    expect(currentRoutingOrder(rs)).toBe(1)
    expect(ids(invitableRecipients(rs))).toEqual(['a'])
    rs = rs.map((x) => (x.id === 'a' ? { ...x, status: 'sent' } : x))
    expect(invitableRecipients(rs)).toEqual([]) // already invited
    const step = afterRecipientSigned(rs, 'a')
    expect(step.complete).toBe(false)
    expect(ids(step.toInvite)).toEqual(['b'])
    const step2 = afterRecipientSigned(step.recipients.map((x) => (x.id === 'b' ? { ...x, status: 'viewed' as const } : x)), 'b')
    expect(ids(step2.toInvite)).toEqual(['c'])
    const done = afterRecipientSigned(step2.recipients.map((x) => (x.id === 'c' ? { ...x, status: 'sent' as const } : x)), 'c')
    expect(done).toMatchObject({ complete: true, toInvite: [] })
    expect(isSigningComplete(done.recipients)).toBe(true)
  })

  it('parallel: everyone with the same order is invited together and completion waits for all', () => {
    const rs = [r('a', 1), r('b', 1), r('c', 1)]
    expect(ids(invitableRecipients(rs))).toEqual(['a', 'b', 'c'])
    const sent = rs.map((x) => ({ ...x, status: 'sent' as const }))
    const s1 = afterRecipientSigned(sent, 'b')
    expect(s1).toMatchObject({ complete: false, toInvite: [] })
    const s2 = afterRecipientSigned(s1.recipients, 'a')
    expect(s2.complete).toBe(false)
    expect(afterRecipientSigned(s2.recipients, 'c').complete).toBe(true)
  })

  it('mixed: orders with gaps, parallel groups, cc ignored', () => {
    const rs = [r('cc1', 1, 'pending', 'cc'), r('a', 2), r('b', 2), r('c', 5), r('cc2', 9, 'pending', 'cc')]
    expect(currentRoutingOrder(rs)).toBe(2)
    expect(ids(invitableRecipients(rs))).toEqual(['a', 'b'])
    const sent = rs.map((x) => (x.role === 'signer' && x.routingOrder === 2 ? { ...x, status: 'sent' as const } : x))
    const s1 = afterRecipientSigned(sent, 'a')
    expect(s1.toInvite).toEqual([])
    const s2 = afterRecipientSigned(s1.recipients, 'b')
    expect(ids(s2.toInvite)).toEqual(['c'])
    const s3 = afterRecipientSigned(s2.recipients.map((x) => (x.id === 'c' ? { ...x, status: 'sent' as const } : x)), 'c')
    expect(s3.complete).toBe(true) // cc recipients never block completion
    expect(s3.recipients.find((x) => x.id === 'cc1')!.status).toBe('pending')
  })

  it('no signers: no step, never complete', () => {
    const rs = [r('cc', 1, 'pending', 'cc')]
    expect(currentRoutingOrder(rs)).toBeNull()
    expect(invitableRecipients(rs)).toEqual([])
    expect(isSigningComplete(rs)).toBe(false)
    expect(isSigningComplete([])).toBe(false)
  })

  it('decline stops further invitations', () => {
    const rs = [r('a', 1, 'declined'), r('b', 1, 'pending'), r('c', 2)]
    expect(invitableRecipients(rs)).toEqual([])
    expect(isSigningComplete(rs)).toBe(false)
  })

  it('afterRecipientSigned rejects unknown recipients', () => {
    expect(() => afterRecipientSigned([r('a', 1)], 'zzz')).toThrow(RangeError)
  })
})

describe('signerTurn', () => {
  const now = new Date('2027-01-10T00:00:00Z')
  const expiresAt = '2027-02-01T00:00:00.000Z'
  const recipients = [r('a', 1, 'signed'), r('b', 2, 'viewed'), r('c', 3, 'pending'), r('cc', 1, 'pending', 'cc')]
  const turn = (id: string, envelopeStatus: EnvelopeStatus = 'sent', at = now) =>
    signerTurn({ envelopeStatus, expiresAt, now: at, recipient: recipients.find((x) => x.id === id)!, recipients })

  it('the current step may act', () => expect(turn('b')).toEqual({ ok: true }))
  it('later steps are not_your_turn', () => expect(turn('c')).toMatchObject({ ok: false, code: 'not_your_turn' }))
  it('signed signers and cc cannot act', () => {
    expect(turn('a')).toMatchObject({ ok: false, code: 'invalid_state' })
    expect(turn('cc')).toMatchObject({ ok: false, code: 'invalid_state' })
  })
  it('non-sent envelopes are invalid_state', () => {
    for (const s of ['draft', 'completed', 'declined', 'voided', 'expired'] as const) expect(turn('b', s)).toMatchObject({ ok: false, code: 'invalid_state' })
  })
  it('past expiry is token_expired', () => expect(turn('b', 'sent', new Date('2027-02-01T00:00:00Z'))).toMatchObject({ ok: false, code: 'token_expired' }))
})

describe('expiry', () => {
  it('isPastExpiry only applies to sent envelopes', () => {
    const at = new Date('2027-01-01T00:00:00Z')
    expect(isPastExpiry('sent', '2026-12-31T23:59:59.999Z', at)).toBe(true)
    expect(isPastExpiry('sent', at, at)).toBe(true)
    expect(isPastExpiry('sent', '2027-01-01T00:00:00.001Z', at)).toBe(false)
    expect(isPastExpiry('completed', '2026-01-01T00:00:00Z', at)).toBe(false)
    expect(isPastExpiry('sent', null, at)).toBe(false)
  })
  it('expiresAtFor adds whole days, clamped to 1..365', () => {
    const sent = new Date('2027-01-01T12:00:00Z')
    expect(expiresAtFor(sent, 30).toISOString()).toBe('2027-01-31T12:00:00.000Z')
    expect(expiresAtFor(sent, 0).toISOString()).toBe('2027-01-02T12:00:00.000Z')
    expect(expiresAtFor(sent, 9999).getTime() - sent.getTime()).toBe(365 * 86_400_000)
  })
})

describe('validateForSend', () => {
  const page = { width: 612, height: 792, rotation: 0 as const }
  const good = (): SendCheckInput => ({
    documents: [{ id: 'd1', pages: [page, page] }],
    recipients: [{ id: 's1', role: 'signer' }, { id: 's2', role: 'signer' }, { id: 'c1', role: 'cc' }],
    fields: [
      { id: 'f1', recipientId: 's1', documentId: 'd1', kind: 'signature', page: 0, x: 10, y: 10, w: 100, h: 30 },
      { id: 'f2', recipientId: 's2', documentId: 'd1', kind: 'signature', page: 1, x: 512, y: 762, w: 100, h: 30 },
      { id: 'f3', recipientId: 's2', documentId: 'd1', kind: 'text', page: 1, x: 0, y: 0, w: 50, h: 15 },
    ],
  })

  it('accepts a complete draft (fields touching the edge are in bounds)', () => expect(validateForSend(good())).toEqual([]))

  it('reports every problem', () => {
    const input = good()
    input.fields[0]!.kind = 'text' // s1 has no signature field
    input.fields.push({ id: 'f4', recipientId: 's2', documentId: 'd1', kind: 'checkbox', page: 0, x: 600, y: 10, w: 20, h: 20 })
    input.fields.push({ id: 'f5', recipientId: 's2', documentId: 'd1', kind: 'checkbox', page: 7, x: 1, y: 1, w: 20, h: 20 })
    input.fields.push({ id: 'f6', recipientId: 'c1', documentId: 'd1', kind: 'text', page: 0, x: 1, y: 1, w: 20, h: 20 })
    input.fields.push({ id: 'f7', recipientId: 's2', documentId: 'gone', kind: 'text', page: 0, x: 1, y: 1, w: 20, h: 20 })
    input.limits = { signersPerEnvelope: 1, maxPages: 1 }
    input.emailVerified = false
    expect(validateForSend(input)).toEqual([
      { code: 'email_not_verified' },
      { code: 'too_many_signers', limit: 1, signers: 2 },
      { code: 'too_many_pages', limit: 1, pages: 2 },
      { code: 'signer_without_signature_field', recipientId: 's1' },
      { code: 'field_out_of_bounds', fieldId: 'f4' },
      { code: 'field_out_of_bounds', fieldId: 'f5' },
      { code: 'field_out_of_bounds', fieldId: 'f6' },
      { code: 'field_out_of_bounds', fieldId: 'f7' },
    ])
  })

  it('empty drafts: no documents, no signers', () => {
    expect(validateForSend({ documents: [], recipients: [{ id: 'c', role: 'cc' }], fields: [] })).toEqual([{ code: 'no_documents' }, { code: 'no_signers' }])
  })

  it('null limits mean unlimited', () => {
    expect(validateForSend({ ...good(), limits: { signersPerEnvelope: null, maxPages: null } })).toEqual([])
  })

  it('isFieldInPage rejects non-finite and empty boxes', () => {
    expect(isFieldInPage({ page: 0, x: Number.NaN, y: 0, w: 1, h: 1 }, page)).toBe(false)
    expect(isFieldInPage({ page: 0, x: 0, y: 0, w: 0, h: 1 }, page)).toBe(false)
    expect(isFieldInPage({ page: 0, x: -1, y: 0, w: 1, h: 1 }, page)).toBe(false)
  })
})

describe('helpers', () => {
  it('nextColorIndex fills the lowest free slot, then cycles', () => {
    expect(nextColorIndex([])).toBe(0)
    expect(nextColorIndex([0, 1, 3])).toBe(2)
    expect(nextColorIndex([0, 1, 2, 3, 4, 5, 6, 7])).toBe(0)
    expect(nextColorIndex([0, 1, 2, 3, 4, 5, 6, 7, 0])).toBe(1)
  })

  it('formatDateSigned uses en-US long dates in the signer zone, UTC otherwise', () => {
    const d = new Date('2027-01-01T03:00:00Z')
    expect(formatDateSigned(d)).toBe('January 1, 2027')
    expect(formatDateSigned(d, 'America/Los_Angeles')).toBe('December 31, 2026')
    expect(formatDateSigned(d, 'Not/AZone')).toBe('January 1, 2027')
  })
})
