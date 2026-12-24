// DEV ONLY. In-browser stand-in for the signer API (docs/ARCHITECTURE.md §10.5) so the signing flow can be built,
// tried and screenshotted before the backend lands. Loaded only when import.meta.env.DEV and the token starts with
// "demo" (see signerApi.ts); production builds drop it. Everything here is example data.
//
// Tokens:  demo (consent first) · demo-ready (consented) · demo-last (last signer → completes) · demo-code (access
// code 2468) · demo-brand (custom branding) · demo-turn · demo-signed · demo-completed · demo-voided · demo-expired ·
// demo-declined · demo-invalid · demo-link-expired · demo-sms (text-message code 246810, #128) · demo-sms-locked ·
// demo-purged (completed, files removed by retention, #162) · demo-accent (brand accent, no logo)
import type {
  Branding, DocumentInfo, SignerField, SignerState, SignerView, SmsVerificationView, SubmitSigningResponse,
} from '@quillsign/core'
import { CONSENT_DISCLOSURE, getDisclosure } from '@quillsign/core/consent'
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import { ApiClientError } from '../../../lib/api'
import type { SignerApi } from '../signerApi'

const ME = { id: 'rcp_demo_me', name: 'Jordan Lee', email: 'jordan.lee@example.com' }
const OTHER = { id: 'rcp_demo_other', name: 'Dana Okafor' }
const SENDER = { name: 'Alex Rivera', email: 'alex.rivera@example.com' }
const DOC_ID = 'doc_demo_agreement'
const W = 612
const H = 792

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ---------- the example PDF ----------

let pdfBytes: Promise<Uint8Array> | null = null

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (font.widthOfTextAtSize(next, size) > width && line) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

async function buildPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const serif = await doc.embedFont(StandardFonts.TimesRoman)
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold)
  const sans = await doc.embedFont(StandardFonts.Helvetica)
  const ink = rgb(0.1, 0.1, 0.12)
  const grey = rgb(0.42, 0.42, 0.45)

  // y is measured from the top, like the field coordinates.
  const text = (p: PDFPage, s: string, x: number, y: number, size = 11, font = serif, color = ink) =>
    p.drawText(s, { x, y: H - y - size, size, font, color })
  const para = (p: PDFPage, s: string, y: number, size = 11) => {
    for (const l of wrap(s, serif, size, W - 144)) {
      text(p, l, 72, y, size)
      y += size * 1.45
    }
    return y + 8
  }
  const rule = (p: PDFPage, x: number, y: number, w: number) =>
    p.drawLine({ start: { x, y: H - y }, end: { x: x + w, y: H - y }, thickness: 0.6, color: grey })

  const p1 = doc.addPage([W, H])
  text(p1, 'CONSULTING SERVICES AGREEMENT', 72, 72, 16, serifBold)
  text(p1, 'Agreement no. CSA-2027-014  ·  Example document for development', 72, 96, 9, sans, grey)
  let y = 130
  y = para(p1, 'This agreement is made between Harbor & Pine Studio ("the Client") and Jordan Lee ("the Consultant"). It sets out the terms on which the Consultant provides product design services to the Client.', y)
  const sections: [string, string][] = [
    ['1. Services', 'The Consultant will deliver the design work described in the statement of work attached to this agreement, including research, interface design and handover documentation. Changes to scope are agreed in writing by both parties.'],
    ['2. Term', 'The agreement starts on 4 January 2027 and continues for six months unless ended earlier under section 8. Either party may propose an extension in writing no later than thirty days before the end date.'],
    ['3. Fees and invoicing', 'The Client pays a fixed monthly fee of 6,500 USD. The Consultant invoices on the last working day of each month and the Client pays within fifteen days of receiving a correct invoice.'],
    ['4. Expenses', 'Reasonable travel expenses agreed in advance are reimbursed at cost against receipts. No other expenses are payable without the Client\u2019s written approval.'],
    ['5. Intellectual property', 'On payment of each invoice, the Consultant assigns to the Client all rights in the work delivered in that month. The Consultant may show the work in a portfolio once it is public.'],
  ]
  for (const [h, body] of sections) {
    text(p1, h, 72, y, 12, serifBold)
    y = para(p1, body, y + 20)
  }
  text(p1, 'Initials', 470, 742, 8, sans, grey)
  rule(p1, 500, 764, 72)
  text(p1, 'CSA-2027-014  ·  1 / 2', W / 2 - 40, 762, 8, sans, grey)

  const p2 = doc.addPage([W, H])
  y = 72
  const more: [string, string][] = [
    ['6. Data processing', 'Where the Consultant handles personal data on the Client\u2019s behalf, the Consultant processes it only on the Client\u2019s documented instructions, keeps it confidential and deletes it at the end of the engagement.'],
    ['7. Confidentiality', 'Each party keeps the other party\u2019s confidential information secret during the agreement and for three years after it ends, except where disclosure is required by law.'],
    ['8. Ending the agreement', 'Either party may end this agreement with thirty days\u2019 written notice. Fees for work delivered up to the end date remain payable.'],
  ]
  for (const [h, body] of more) {
    text(p2, h, 72, y, 12, serifBold)
    y = para(p2, body, y + 20)
  }
  text(p2, 'I have read and accept the data processing terms in section 6.', 96, 352, 10.5, serif)

  text(p2, 'CONSULTANT', 72, 410, 9, sans, grey)
  text(p2, 'CLIENT', 340, 410, 9, sans, grey)
  for (const x of [72, 340]) {
    rule(p2, x, 492, 200)
    text(p2, 'Signature', x, 496, 8, sans, grey)
    rule(p2, x, 530, 200)
    text(p2, 'Name', x, 534, 8, sans, grey)
  }
  rule(p2, 72, 568, 200)
  text(p2, 'Job title', 72, 572, 8, sans, grey)
  rule(p2, 72, 606, 200)
  text(p2, 'Date', 72, 610, 8, sans, grey)
  rule(p2, 72, 644, 200)
  text(p2, 'Company registration number (if any)', 72, 648, 8, sans, grey)
  text(p2, 'CSA-2027-014  ·  2 / 2', W / 2 - 40, 762, 8, sans, grey)

  return doc.save()
}

// ---------- the example envelope ----------

const DOCUMENT: DocumentInfo = {
  id: DOC_ID, filename: 'Consulting services agreement.pdf', position: 0, sizeBytes: 48_213,
  sha256: '3f6c1d0a9e2b47c58d7e6a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abc', pageCount: 2,
  pages: [{ width: W, height: H, rotation: 0 }, { width: W, height: H, rotation: 0 }],
  createdAt: '2026-12-20T09:12:00.000Z',
}

function field(id: string, partial: Partial<SignerField> & Pick<SignerField, 'kind' | 'page' | 'x' | 'y' | 'w' | 'h'>): SignerField {
  return {
    id, recipientId: ME.id, documentId: DOC_ID, required: true, label: null, fontSize: 11,
    mine: true, recipientName: ME.name, prefill: null, value: null, imageDataUrl: null, ...partial,
  }
}

const FIELDS: SignerField[] = [
  field('fld_initials', { kind: 'initials', page: 0, x: 504, y: 728, w: 64, h: 34 }),
  field('fld_check', { kind: 'checkbox', page: 1, x: 72, y: 350, w: 16, h: 16, label: 'Data processing terms' }),
  field('fld_sig', { kind: 'signature', page: 1, x: 72, y: 442, w: 200, h: 48 }),
  field('fld_name', { kind: 'name', page: 1, x: 72, y: 512, w: 200, h: 17, prefill: ME.name }),
  field('fld_title', { kind: 'text', page: 1, x: 72, y: 550, w: 200, h: 17, label: 'Job title' }),
  field('fld_date', { kind: 'date_signed', page: 1, x: 72, y: 588, w: 200, h: 17, prefill: new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date()) }),
  field('fld_company', { kind: 'text', page: 1, x: 72, y: 626, w: 200, h: 17, required: false, label: 'Company registration number' }),
  field('fld_other_sig', { kind: 'signature', page: 1, x: 340, y: 442, w: 200, h: 48, mine: false, recipientId: OTHER.id, recipientName: OTHER.name }),
  field('fld_other_name', { kind: 'name', page: 1, x: 340, y: 512, w: 200, h: 17, mine: false, recipientId: OTHER.id, recipientName: OTHER.name }),
]

const BRAND_LOGO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="168" height="32" viewBox="0 0 168 32"><rect width="32" height="32" rx="6" fill="#0f766e"/><path d="M9 23V9l7 8 7-8v14" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><text x="42" y="22" font-family="Georgia, serif" font-size="17" fill="#0f3d3a">Harbor &amp; Pine</text></svg>',
)}`

interface MockState {
  view: SignerView
  failures: number
  /** Wrong entries against the current text-message code. */
  codeFailures: number
}

const SMS_CODE = '246810'
const MINUTE = 60_000

function smsView(locked: boolean): SmsVerificationView {
  return {
    method: 'sms', verified: false, phoneMasked: '+1 ••••••0123', codeSent: false, codeExpiresAt: null,
    resendAvailableAt: null, sendsLeft: 5, attemptsLeft: locked ? 0 : 10, locked,
  }
}

const store = new Map<string, MockState>()

function initialView(token: string): SignerView {
  const scenario = token.replace(/^demo-?/, '') || 'consent'
  const stateByScenario: Record<string, SignerState> = {
    consent: 'consent_required', ready: 'ready', last: 'ready', code: 'access_code_required', brand: 'consent_required',
    accent: 'consent_required',
    turn: 'not_your_turn', signed: 'signed', completed: 'envelope_completed', voided: 'envelope_voided',
    expired: 'envelope_expired', declined: 'envelope_declined', sms: 'verification_required',
    'sms-locked': 'verification_required', purged: 'envelope_completed',
  }
  const state = stateByScenario[scenario] ?? 'consent_required'
  const terminal = ['envelope_voided', 'envelope_expired', 'envelope_declined', 'access_code_required', 'verification_required'].includes(state)
  const purged = scenario === 'purged'
  const branding: Branding | null =
    scenario === 'brand' ? { accentColor: '#14b8a6', logoUrl: BRAND_LOGO } : scenario === 'accent' ? { accentColor: '#14b8a6', logoUrl: null } : null
  const status = state === 'envelope_completed' ? 'completed'
    : state === 'envelope_voided' ? 'voided'
    : state === 'envelope_expired' ? 'expired'
    : state === 'envelope_declined' ? 'declined' : 'sent'
  return {
    state,
    envelope: {
      id: 'env_demo', title: 'Consulting services agreement',
      message: 'Hi Jordan, here is the consulting agreement we discussed on Thursday. Section 3 has the updated monthly fee. Shout if anything looks off before you sign.',
      status, expiresAt: '2027-01-23T09:12:00.000Z',
    },
    sender: SENDER,
    recipient: {
      id: ME.id, name: ME.name, email: ME.email, role: 'signer',
      status: state === 'signed' || state === 'envelope_completed' ? 'signed' : 'viewed',
      consentedAt: state === 'ready' || state === 'signed' ? '2026-12-24T10:00:00.000Z' : null,
    },
    documents: terminal ? [] : [DOCUMENT],
    fields: terminal ? [] : FIELDS,
    disclosure: CONSENT_DISCLOSURE,
    downloads: { completed: state === 'envelope_completed' && !purged, certificate: state === 'envelope_completed' && !purged },
    filesPurgedAt: purged ? '2027-12-21T03:00:00.000Z' : null,
    branding,
    accessCodeAttemptsLeft: state === 'access_code_required' ? 5 : null,
    verification: state === 'verification_required' ? smsView(scenario === 'sms-locked') : null,
  }
}

function stateFor(token: string): MockState {
  if (token === 'demo-invalid') throw new ApiClientError(404, 'token_invalid', 'This link is not valid.')
  if (token === 'demo-link-expired') throw new ApiClientError(410, 'token_expired', 'This link has expired.')
  let s = store.get(token)
  if (!s) {
    s = { view: initialView(token), failures: 0, codeFailures: 0 }
    store.set(token, s)
  }
  return s
}

const clone = <T,>(v: T): T => structuredClone(v)

export function createMockSignerApi(token: string): SignerApi {
  return {
    async view() {
      await sleep(250)
      return clone(stateFor(token).view)
    },
    async accessCode({ code }) {
      await sleep(400)
      const s = stateFor(token)
      if (s.failures >= 5) throw new ApiClientError(423, 'access_code_locked', 'Too many attempts.')
      if (code.trim() !== '2468') {
        s.failures++
        if (s.failures >= 5) throw new ApiClientError(423, 'access_code_locked', 'Too many attempts.')
        s.view.accessCodeAttemptsLeft = 5 - s.failures
        throw new ApiClientError(403, 'access_code_required', 'That code is not right.', { attemptsLeft: 5 - s.failures })
      }
      s.view = { ...initialView('demo'), accessCodeAttemptsLeft: null }
      return clone(s.view)
    },
    async smsSend() {
      await sleep(500)
      const s = stateFor(token)
      const v = s.view.verification
      if (!v) throw new ApiClientError(404, 'not_found', 'Text-message verification is not set up for this signing link.')
      if (v.locked) throw new ApiClientError(423, 'verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: 'sms' })
      const now = Date.now()
      const wait = v.resendAvailableAt ? Math.ceil((Date.parse(v.resendAvailableAt) - now) / 1000) : 0
      if (wait > 0) throw new ApiClientError(429, 'rate_limited', 'A code was just sent. Wait a moment before asking for another one.', { retryAfterSeconds: wait })
      if (v.sendsLeft <= 0) throw new ApiClientError(429, 'rate_limited', 'You have requested too many codes. Try again later or contact the sender.', { retryAfterSeconds: 3600 })
      s.codeFailures = 0
      Object.assign(v, {
        codeSent: true, codeExpiresAt: new Date(now + 10 * MINUTE).toISOString(), resendAvailableAt: new Date(now + MINUTE).toISOString(),
        sendsLeft: v.sendsLeft - 1,
      })
      return { verification: clone(v) }
    },
    async smsVerify({ code }) {
      await sleep(500)
      const s = stateFor(token)
      const v = s.view.verification
      if (!v) throw new ApiClientError(404, 'not_found', 'Text-message verification is not set up for this signing link.')
      if (v.locked) throw new ApiClientError(423, 'verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: 'sms' })
      if (!v.codeSent) throw new ApiClientError(409, 'invalid_state', 'This code has expired or was replaced. Request a new code.', { reason: 'code_expired' })
      if (code.replace(/\D/g, '') !== SMS_CODE) {
        s.codeFailures++
        v.attemptsLeft = Math.max(0, v.attemptsLeft - 1)
        if (v.attemptsLeft === 0) {
          v.locked = true
          throw new ApiClientError(423, 'verification_locked', 'Too many wrong codes. Ask the sender to send the document again.', { method: 'sms' })
        }
        const codeBurned = s.codeFailures >= 5
        if (codeBurned) Object.assign(v, { codeSent: false, codeExpiresAt: null })
        throw new ApiClientError(403, 'verification_required', codeBurned ? 'That code is not correct. Request a new code to try again.' : 'That code is not correct.', {
          method: 'sms', attemptsLeft: v.attemptsLeft, codeBurned,
        })
      }
      s.view = { ...initialView('demo'), verification: { ...v, verified: true, codeSent: false, codeExpiresAt: null } }
      return clone(s.view)
    },
    async consent({ disclosureVersion }) {
      await sleep(400)
      const s = stateFor(token)
      if (!getDisclosure(disclosureVersion)) throw new ApiClientError(422, 'validation_failed', 'Unknown disclosure version.')
      s.view.state = 'ready'
      s.view.recipient.consentedAt = new Date().toISOString()
      return clone(s.view)
    },
    async submit(body) {
      await sleep(900)
      const s = stateFor(token)
      if (s.view.state !== 'ready') throw new ApiClientError(409, 'invalid_state', 'Consent required')
      const own = s.view.fields.filter((f) => f.mine)
      const given = new Map(body.values.map((v) => [v.fieldId, v.value]))
      for (const f of own) {
        if (f.kind === 'signature' && !body.signature) throw new ApiClientError(422, 'validation_failed', 'Signature missing.')
        if (f.kind === 'initials' && !body.initials) throw new ApiClientError(422, 'validation_failed', 'Initials missing.')
        if (f.required && (f.kind === 'text' || f.kind === 'name') && !given.get(f.id)?.trim())
          throw new ApiClientError(422, 'validation_failed', `${f.label ?? f.kind} is required.`)
        if (f.required && f.kind === 'checkbox' && given.get(f.id) !== 'true')
          throw new ApiClientError(422, 'validation_failed', `${f.label ?? 'Checkbox'} is required.`)
      }
      const last = token === 'demo-last'
      s.view.state = last ? 'envelope_completed' : 'signed'
      s.view.recipient.status = 'signed'
      s.view.envelope.status = last ? 'completed' : 'sent'
      s.view.downloads = { completed: last, certificate: last }
      const res: SubmitSigningResponse = { recipientStatus: 'signed', envelopeStatus: s.view.envelope.status, view: clone(s.view) }
      return res
    },
    async decline({ reason }) {
      await sleep(500)
      const s = stateFor(token)
      if (!reason.trim()) throw new ApiClientError(422, 'validation_failed', 'A reason is required.')
      s.view.state = 'declined'
      s.view.recipient.status = 'declined'
      s.view.envelope.status = 'declined'
      return clone(s.view)
    },
    async documentBytes() {
      pdfBytes ??= buildPdf()
      return (await pdfBytes).slice()
    },
    completedUrl: '#demo-completed-pdf',
    certificateUrl: '#demo-certificate-pdf',
  }
}
