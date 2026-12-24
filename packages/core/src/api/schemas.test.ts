import { describe, expect, it } from 'vitest'
import { encodePngDataUrl } from '../png'
import { makePng } from '../testing/render'
import {
  accessCodeRequestSchema, adoptedMarkSchema, assignPlanRequestSchema, changePasswordRequestSchema, consentRequestSchema,
  correctRecipientRequestSchema, createApiKeyRequestSchema, createEnvelopeRequestSchema, createWorkspaceRequestSchema,
  declineRequestSchema, listEnvelopesQuerySchema, loginRequestSchema, passwordResetConfirmSchema, passwordResetRequestSchema,
  putFieldsRequestSchema, putRecipientsRequestSchema, sendEnvelopeRequestSchema, signupRequestSchema, submitSigningRequestSchema,
  updateBrandingRequestSchema, updateDocumentRequestSchema, updateEnvelopeRequestSchema, updateMeRequestSchema,
  verifyEmailRequestSchema, verifyRequestSchema, voidEnvelopeRequestSchema,
} from './schemas'

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => expect(schema.safeParse(v).success, JSON.stringify(v)?.slice(0, 120)).toBe(true)
const bad = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => expect(schema.safeParse(v).success, JSON.stringify(v)?.slice(0, 120)).toBe(false)

const png = encodePngDataUrl(makePng(4, 2, () => [0, 0, 0, 255]))
const field = { recipientId: 'rcp_1', documentId: 'doc_1', kind: 'signature', page: 0, x: 10, y: 20, w: 100, h: 30 }

describe('auth schemas', () => {
  it('signup normalizes email and enforces the password policy', () => {
    expect(signupRequestSchema.parse({ name: '  Dana ', email: ' Dana@Example.TEST ', password: 'correct horse battery' })).toEqual({
      name: 'Dana', email: 'dana@example.test', password: 'correct horse battery',
    })
    bad(signupRequestSchema, { name: 'Dana', email: 'dana@example.test', password: 'short' })
    bad(signupRequestSchema, { name: 'Dana', email: 'dana@example.test', password: 'x'.repeat(257) })
    bad(signupRequestSchema, { name: 'Dana', email: 'dana@example.test', password: 'DANA@example.test' })
    bad(signupRequestSchema, { name: '', email: 'dana@example.test', password: 'correct horse battery' })
    bad(signupRequestSchema, { name: 'Dana', email: 'not-an-email', password: 'correct horse battery' })
  })
  it('login / reset / verify / me / password / workspace', () => {
    ok(loginRequestSchema, { email: 'a@b.test', password: 'x' })
    bad(loginRequestSchema, { email: 'a@b.test', password: '' })
    ok(passwordResetRequestSchema, { email: 'a@b.test' })
    ok(passwordResetConfirmSchema, { token: 'A'.repeat(43), password: 'a long enough pass' })
    bad(passwordResetConfirmSchema, { token: 'short', password: 'a long enough pass' })
    ok(verifyEmailRequestSchema, { token: 'A'.repeat(43) })
    ok(updateMeRequestSchema, {})
    bad(updateMeRequestSchema, { name: '   ' })
    ok(changePasswordRequestSchema, { currentPassword: 'old', newPassword: 'a long enough pass' })
    bad(changePasswordRequestSchema, { currentPassword: 'old', newPassword: 'short' })
    ok(createWorkspaceRequestSchema, { name: 'Acme' })
  })
})

describe('envelope schemas', () => {
  it('create / update: title 1..200, message ≤ 2000, expiry 1..365', () => {
    ok(createEnvelopeRequestSchema, { title: 'Lease' })
    ok(createEnvelopeRequestSchema, { title: 'Lease', subject: null, message: 'm'.repeat(2000), expiryDays: 365 })
    bad(createEnvelopeRequestSchema, { title: '   ' })
    bad(createEnvelopeRequestSchema, { title: 't'.repeat(201) })
    bad(createEnvelopeRequestSchema, { title: 'Lease', message: 'm'.repeat(2001) })
    bad(createEnvelopeRequestSchema, { title: 'Lease', expiryDays: 0 })
    bad(createEnvelopeRequestSchema, { title: 'Lease', expiryDays: 1.5 })
    ok(updateEnvelopeRequestSchema, {})
    bad(updateEnvelopeRequestSchema, { expiryDays: 366 })
    ok(updateDocumentRequestSchema, { filename: 'a.pdf', position: 0 })
    bad(updateDocumentRequestSchema, { position: -1 })
  })

  it('recipients: roles, routing order, access codes, duplicate ids', () => {
    const rec = { name: 'Dana', email: 'dana@x.test', role: 'signer', routingOrder: 1 }
    ok(putRecipientsRequestSchema, { recipients: [] })
    ok(putRecipientsRequestSchema, { recipients: [{ ...rec, id: 'rcp_1', accessCode: '1234', colorIndex: 7 }, { ...rec, role: 'cc', accessCode: null }] })
    bad(putRecipientsRequestSchema, { recipients: [{ ...rec, role: 'approver' }] })
    bad(putRecipientsRequestSchema, { recipients: [{ ...rec, routingOrder: 0 }] })
    bad(putRecipientsRequestSchema, { recipients: [{ ...rec, accessCode: '123' }] })
    bad(putRecipientsRequestSchema, { recipients: [{ ...rec, accessCode: 'x'.repeat(33) }] })
    bad(putRecipientsRequestSchema, { recipients: [{ ...rec, colorIndex: 8 }] })
    bad(putRecipientsRequestSchema, { recipients: [{ ...rec, id: 'rcp_1' }, { ...rec, id: 'rcp_1' }] })
  })

  it('fields: kinds, finite non-negative coordinates, max 500', () => {
    ok(putFieldsRequestSchema, { fields: [field, { ...field, kind: 'checkbox', required: false, label: null, fontSize: null }] })
    bad(putFieldsRequestSchema, { fields: [{ ...field, kind: 'stamp' }] })
    bad(putFieldsRequestSchema, { fields: [{ ...field, x: -1 }] })
    bad(putFieldsRequestSchema, { fields: [{ ...field, w: 0 }] })
    bad(putFieldsRequestSchema, { fields: [{ ...field, page: 1.5 }] })
    // JSON cannot carry NaN/Infinity, but a direct caller can.
    bad(putFieldsRequestSchema, { fields: [{ ...field, y: Number.POSITIVE_INFINITY }] })
    ok(putFieldsRequestSchema, { fields: Array.from({ length: 500 }, () => field) })
    bad(putFieldsRequestSchema, { fields: Array.from({ length: 501 }, () => field) })
    bad(putFieldsRequestSchema, { fields: [{ ...field, id: 'f' }, { ...field, id: 'f' }] })
  })

  it('send / void / correct', () => {
    ok(sendEnvelopeRequestSchema, {})
    ok(voidEnvelopeRequestSchema, { reason: 'Wrong file' })
    bad(voidEnvelopeRequestSchema, { reason: '  ' })
    bad(voidEnvelopeRequestSchema, { reason: 'r'.repeat(501) })
    ok(correctRecipientRequestSchema, { email: 'new@x.test' })
    ok(correctRecipientRequestSchema, { accessCode: null })
    bad(correctRecipientRequestSchema, {})
  })

  it('list query coerces strings from the URL', () => {
    expect(listEnvelopesQuerySchema.parse({ view: 'drafts', limit: '50', q: ' lease ', cursor: '' })).toEqual({ view: 'drafts', limit: 50, q: 'lease' })
    expect(listEnvelopesQuerySchema.parse({})).toEqual({})
    bad(listEnvelopesQuerySchema, { limit: '0' })
    bad(listEnvelopesQuerySchema, { limit: '101' })
    bad(listEnvelopesQuerySchema, { limit: 'ten' })
    bad(listEnvelopesQuerySchema, { view: 'trash' })
  })

  it('list query accepts sentAfter (ISO date or date-time) and sender (me, others or a user id)', () => {
    expect(listEnvelopesQuerySchema.parse({ sentAfter: '2026-12-01T00:00:00.000Z', sender: 'me' })).toEqual({ sentAfter: '2026-12-01T00:00:00.000Z', sender: 'me' })
    expect(listEnvelopesQuerySchema.parse({ sentAfter: '2026-12-01T09:30:00+05:30', sender: 'usr_01jfk3xyz' })).toMatchObject({ sender: 'usr_01jfk3xyz' })
    expect(listEnvelopesQuerySchema.parse({ sentAfter: '2026-12-01', sender: 'others' })).toEqual({ sentAfter: '2026-12-01', sender: 'others' })
    expect(listEnvelopesQuerySchema.parse({ sentAfter: '', sender: '' })).toEqual({})
    bad(listEnvelopesQuerySchema, { sentAfter: 'yesterday' })
    bad(listEnvelopesQuerySchema, { sentAfter: '2026-13-01' })
    bad(listEnvelopesQuerySchema, { sender: 'everyone' })
    bad(listEnvelopesQuerySchema, { sender: "usr_x' or 1=1" })
  })
})

describe('signer schemas', () => {
  it('access code / consent / decline', () => {
    ok(accessCodeRequestSchema, { code: '12' })
    bad(accessCodeRequestSchema, { code: '' })
    ok(consentRequestSchema, { agreed: true, disclosureVersion: '2026-12-v1' })
    bad(consentRequestSchema, { agreed: false, disclosureVersion: '2026-12-v1' })
    bad(consentRequestSchema, { agreed: 'yes', disclosureVersion: '2026-12-v1' })
    ok(declineRequestSchema, { reason: 'Not mine' })
    bad(declineRequestSchema, {})
  })

  it('adopted marks must be small PNG data URLs', () => {
    ok(adoptedMarkSchema, { method: 'draw', imagePng: png })
    bad(adoptedMarkSchema, { method: 'stamp', imagePng: png })
    bad(adoptedMarkSchema, { method: 'type', imagePng: 'data:image/jpeg;base64,/9j/4AAQ' })
    bad(adoptedMarkSchema, { method: 'type', imagePng: 'data:image/png;base64,bm90IGEgcG5n' })
    bad(adoptedMarkSchema, { method: 'upload', imagePng: encodePngDataUrl(makePng(2001, 1, () => [0, 0, 0, 255])) })
  })

  it('submit: values ≤ 1000 chars, unique fields, valid time zone', () => {
    ok(submitSigningRequestSchema, { values: [{ fieldId: 'fld_1', value: 'true' }], signature: { method: 'draw', imagePng: png }, timeZone: 'Europe/Berlin' })
    ok(submitSigningRequestSchema, { values: [] })
    bad(submitSigningRequestSchema, { values: [{ fieldId: 'fld_1', value: 'x'.repeat(1001) }] })
    bad(submitSigningRequestSchema, { values: [{ fieldId: 'fld_1', value: 'a' }, { fieldId: 'fld_1', value: 'b' }] })
    bad(submitSigningRequestSchema, { values: [], timeZone: 'Mars/Olympus' })
    bad(submitSigningRequestSchema, { values: [], initials: { method: 'draw', imagePng: 'nope' } })
  })
})

describe('other schemas', () => {
  it('verify accepts 64 hex chars and lowercases them', () => {
    expect(verifyRequestSchema.parse({ sha256: 'AB'.repeat(32) })).toEqual({ sha256: 'ab'.repeat(32) })
    bad(verifyRequestSchema, { sha256: 'ab'.repeat(31) })
    bad(verifyRequestSchema, { sha256: 'zz'.repeat(32) })
  })
  it('plans, api keys, branding', () => {
    ok(assignPlanRequestSchema, { plan: 'team', seats: 5 })
    bad(assignPlanRequestSchema, { plan: 'platinum' })
    ok(createApiKeyRequestSchema, { name: 'CI' })
    bad(createApiKeyRequestSchema, { name: '' })
    expect(updateBrandingRequestSchema.parse({ accentColor: '#1C2F8F' })).toEqual({ accentColor: '#1c2f8f' })
    ok(updateBrandingRequestSchema, { accentColor: null })
    bad(updateBrandingRequestSchema, { accentColor: 'blue' })
  })
})
