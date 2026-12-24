// Test-only: a realistic CertificateInput with a genuine hash chain (used by tests and the preview script).
import type { AuditEvent, AuditEventType } from '../api/audit'
import type { CertificateInput } from '../api/certificate'
import type { ActorType, JsonValue } from '../api/common'
import { GENESIS_HASH, hashAuditEvent } from '../audit'
import { CONSENT_DISCLOSURE } from '../consent'
import { makePng } from './render'

export const SAMPLE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'
export const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** A signature-like squiggle PNG (dark strokes on transparency). */
export function signaturePng(): Uint8Array {
  const w = 300
  const h = 90
  return makePng(w, h, (x, y) => {
    const curve = 45 + 25 * Math.sin(x / 18) * Math.cos(x / 53)
    return Math.abs(y - curve) < 2.2 ? [20, 24, 60, 255] : [0, 0, 0, 0]
  })
}

interface EventSpec { type: AuditEventType; actor: [ActorType, string | null, string]; ip?: string; ua?: string; data?: Record<string, JsonValue>; at: string }

export async function chain(envelopeId: string, specs: EventSpec[]): Promise<AuditEvent[]> {
  const out: AuditEvent[] = []
  let prev = GENESIS_HASH
  for (const [i, s] of specs.entries()) {
    const seq = i + 1
    const payload = {
      envelopeId, seq, type: s.type, actorType: s.actor[0], actorId: s.actor[1], actorLabel: s.actor[2],
      ip: s.ip ?? null, userAgent: s.ua ?? null, data: s.data ?? {}, createdAt: s.at,
    }
    const hash = await hashAuditEvent(prev, payload)
    out.push({
      id: `evt_${seq}`, seq, type: s.type, actor: { type: s.actor[0], id: s.actor[1], label: s.actor[2] },
      ip: payload.ip, userAgent: payload.userAgent, data: payload.data, createdAt: s.at, prevHash: prev, hash,
    })
    prev = hash
  }
  return out
}

export async function sampleCertificateInput(opts: { extraEvents?: number } = {}): Promise<CertificateInput> {
  const envelopeId = 'env_01jgk7w3m9x2c4v8b6n5t0q1rz'
  const sender: [ActorType, string, string] = ['user', 'usr_alex', 'Alex Rivera <alex@rivera-homes.test>']
  const dana: [ActorType, string, string] = ['recipient', 'rcp_dana', 'Dana Okafor <dana@okafor.test>']
  const eleni: [ActorType, string, string] = ['recipient', 'rcp_eleni', 'Ελένη Παπαδοπούλου <eleni@example.test>']
  const sys: [ActorType, null, string] = ['system', null, 'Quillsign']
  const specs: EventSpec[] = [
    { type: 'envelope.created', actor: sender, ip: '198.51.100.20', ua: DESKTOP_UA, at: '2027-01-02T09:12:03.120Z' },
    { type: 'envelope.sent', actor: sender, ip: '198.51.100.20', ua: DESKTOP_UA, at: '2027-01-02T09:14:41.004Z', data: { documentSha256s: ['3a7b'] } },
    { type: 'recipient.invited', actor: sys, at: '2027-01-02T09:14:41.010Z', data: { recipientName: 'Dana Okafor', email: 'dana@okafor.test' } },
    { type: 'recipient.viewed', actor: dana, ip: '203.0.113.7', ua: SAMPLE_UA, at: '2027-01-03T16:30:00.000Z' },
    { type: 'recipient.consented', actor: dana, ip: '203.0.113.7', ua: SAMPLE_UA, at: '2027-01-03T16:31:10.000Z', data: { disclosureVersion: CONSENT_DISCLOSURE.version, disclosureSha256: CONSENT_DISCLOSURE.sha256 } },
    { type: 'recipient.signed', actor: dana, ip: '203.0.113.7', ua: SAMPLE_UA, at: '2027-01-03T16:38:22.000Z' },
    { type: 'recipient.invited', actor: sys, at: '2027-01-03T16:38:22.010Z', data: { recipientName: 'Ελένη Παπαδοπούλου', email: 'eleni@example.test' } },
    { type: 'recipient.viewed', actor: eleni, ip: '2001:db8:85a3::8a2e:370:7334', ua: DESKTOP_UA, at: '2027-01-03T16:39:00.000Z' },
    { type: 'recipient.consented', actor: eleni, ip: '2001:db8:85a3::8a2e:370:7334', ua: DESKTOP_UA, at: '2027-01-03T16:39:30.000Z' },
    { type: 'recipient.signed', actor: eleni, ip: '2001:db8:85a3::8a2e:370:7334', ua: DESKTOP_UA, at: '2027-01-03T16:40:12.000Z' },
  ]
  for (let i = 0; i < (opts.extraEvents ?? 0); i++) {
    specs.push({ type: 'document.downloaded', actor: sender, ip: '198.51.100.20', ua: DESKTOP_UA, at: `2027-01-04T10:${String(i % 60).padStart(2, '0')}:00.000Z`, data: { filename: 'Lease renewal 2027.pdf' } })
  }
  const events = await chain(envelopeId, specs)
  const consent = (at: string) => ({ at, disclosureVersion: CONSENT_DISCLOSURE.version, disclosureSha256: CONSENT_DISCLOSURE.sha256 })
  return {
    envelope: { id: envelopeId, title: 'Lease renewal 2027', createdAt: '2027-01-02T09:12:03.120Z', sentAt: '2027-01-02T09:14:41.004Z', completedAt: '2027-01-03T16:40:13.000Z' },
    sender: { id: 'usr_alex', name: 'Alex Rivera', email: 'alex@rivera-homes.test' },
    documents: [
      { filename: 'Lease renewal 2027.pdf', pageCount: 4, sha256: '3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b' },
      { filename: 'Pet addendum.pdf', pageCount: 1, sha256: 'c01d1b4fd2b0e4f8a1b5c9e3f7a2d6c0b4e8f2a6d0c4b8e2f6a0d4c8b2e6f0a4' },
    ],
    completedSha256: null,
    recipients: [
      {
        name: 'Dana Okafor', email: 'dana@okafor.test', role: 'signer', routingOrder: 1, authentication: ['email_link', 'access_code'],
        consent: consent('2027-01-03T16:31:10.000Z'), viewedAt: '2027-01-03T16:30:00.000Z', signedAt: '2027-01-03T16:38:22.000Z', declinedAt: null,
        ip: '203.0.113.7', userAgent: SAMPLE_UA, signaturePng: signaturePng(),
      },
      {
        name: 'Ελένη Παπαδοπούλου', email: 'eleni@example.test', role: 'signer', routingOrder: 2, authentication: ['email_link'],
        consent: consent('2027-01-03T16:39:30.000Z'), viewedAt: '2027-01-03T16:39:00.000Z', signedAt: '2027-01-03T16:40:12.000Z', declinedAt: null,
        ip: '2001:db8:85a3::8a2e:370:7334', userAgent: DESKTOP_UA, signaturePng: signaturePng(),
      },
      {
        name: 'Sam Lee', email: 'sam@rivera-homes.test', role: 'cc', routingOrder: 1, authentication: [],
        consent: null, viewedAt: null, signedAt: null, declinedAt: null, ip: null, userAgent: null, signaturePng: null,
      },
    ],
    events,
    auditHeadHash: events.at(-1)!.hash,
    verifyUrl: 'https://sign.example.test/verify',
    branding: null,
  }
}
