import { createHash, generateKeyPairSync, verify as cryptoVerify, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { PDFDocument } from 'pdf-lib'
import { extractSeal, SEAL_CMS_MAX_BYTES } from '@quillsign/core/pdf/signature'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, type TestApp } from '../../testing/index'
import { credentialsFromP12, generateSelfSignedSeal, sealIdentity } from './keys'
import { checkSealCms, sealPdf, type SealCheck, type SealCredentials } from './pades'

const info = { name: 'Quillsign', reason: 'Sealed by Quillsign: document integrity', location: 'https://sign.example.com', contactInfo: 'https://sign.example.com/verify' }
let creds: SealCredentials
let sealed: Uint8Array

async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([200, 200]).drawText('hello', { x: 20, y: 100 })
  return doc.save()
}

/** Independent check (no code from pades.ts): forge parses the CMS, node:crypto checks digest and signature. */
function verifyIndependently(pdf: Uint8Array, certPem: string): boolean {
  const text = Buffer.from(pdf).toString('latin1')
  const m = [...text.matchAll(/\/ByteRange\s*\[\s*(\d+) (\d+) (\d+) (\d+)\s*\]/g)].at(-1)!
  const [a, b, c, d] = m.slice(1, 5).map(Number) as [number, number, number, number]
  const signedBytes = Buffer.concat([Buffer.from(pdf.subarray(a, a + b)), Buffer.from(pdf.subarray(c, c + d))])
  const hex = text.slice(b + 1, c - 1)
  const p7 = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(Buffer.from(hex, 'hex').toString('binary'), { parseAllBytes: false } as unknown as boolean)) as unknown as {
    rawCapture: { authenticatedAttributes: forge.asn1.Asn1[]; signature: string }
  }
  const attrs = p7.rawCapture.authenticatedAttributes
  const md = attrs.find((x) => forge.asn1.derToOid((x.value as forge.asn1.Asn1[])[0]!.value as string) === forge.pki.oids.messageDigest)!
  const mdValue = ((md.value as forge.asn1.Asn1[])[1]!.value as forge.asn1.Asn1[])[0]!.value as string
  if (!Buffer.from(mdValue, 'binary').equals(createHash('sha256').update(signedBytes).digest())) return false
  const set = Buffer.from(forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs)).getBytes(), 'binary')
  return cryptoVerify('sha256', set, new X509Certificate(certPem).publicKey, Buffer.from(p7.rawCapture.signature, 'binary'))
}

/** The verify page's path: extract on the "device" (core), then check the CMS + digest (server). */
async function checkSeal(pdf: Uint8Array, certPem: string | null): Promise<SealCheck> {
  const x = await extractSeal(pdf)
  if (x.kind !== 'signature') return { verdict: x.kind, signer: null, certificateSha256: null }
  return checkSealCms({ cms: Buffer.from(x.request.cms, 'base64'), digest: x.request.digest, coversWholeFile: x.request.coversWholeFile }, certPem)
}

beforeAll(async () => {
  creds = await generateSelfSignedSeal(new Date())
  sealed = await sealPdf(await samplePdf(), { credentials: creds, info, signingTime: new Date('2026-12-25T10:00:00Z') })
})

describe('PAdES seal', () => {
  it('self-signed seal certificate: CN Quillsign Document Seal, RSA-3072', () => {
    const x = new X509Certificate(creds.certPem)
    expect(x.subject).toContain('CN=Quillsign Document Seal')
    expect(x.publicKey.asymmetricKeyDetails?.modulusLength).toBe(3072)
  })

  it('adds an invisible ETSI.CAdES.detached signature with /ByteRange and /Contents covering the whole file', () => {
    const text = Buffer.from(sealed).toString('latin1')
    expect(text).toMatch(/\/ByteRange \[0 \d+ \d+ \d+\]/)
    expect(text).toContain('/Contents <')
    expect(text).toContain('/SubFilter /ETSI.CAdES.detached')
    expect(text).toMatch(/\/Rect \[\s*0 0 0 0\s*\]/)
    expect(text).toContain('Sealed by Quillsign: document integrity')
    const [, , start2, len2] = text.match(/\/ByteRange \[(\d+) (\d+) (\d+) (\d+)\]/)!.slice(1).map(Number)
    expect(start2! + len2!).toBe(sealed.length)
  })

  it('the PKCS#7 over the byte ranges verifies independently; one flipped byte fails', async () => {
    expect(verifyIndependently(sealed, creds.certPem)).toBe(true)
    expect((await checkSeal(sealed, creds.certPem)).verdict).toBe('sealed_intact')
    const tampered = Uint8Array.from(sealed)
    const at = Buffer.from(sealed).toString('latin1').indexOf('hello') // inside the signed range
    tampered[at > 0 ? at : 20]! ^= 0x01
    expect(verifyIndependently(tampered, creds.certPem)).toBe(false)
    expect((await checkSeal(tampered, creds.certPem)).verdict).toBe('sealed_modified')
  })

  it('another certificate is reported as signed_by_other; an unsigned PDF as not_sealed; appended bytes as modified', async () => {
    const other = await generateSelfSignedSeal(new Date())
    expect((await checkSeal(sealed, other.certPem)).verdict).toBe('signed_by_other')
    expect((await checkSeal(await samplePdf(), creds.certPem)).verdict).toBe('not_sealed')
    const appended = Buffer.concat([Buffer.from(sealed), Buffer.from('\n% incremental update\n')])
    expect((await checkSeal(appended, creds.certPem)).verdict).toBe('sealed_modified')
  })

  it('pdf-lib still opens the sealed PDF', async () => {
    expect((await PDFDocument.load(sealed)).getPageCount()).toBe(1)
  })

  it('EC keys sign too (operator-supplied credentials)', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    // Self-signed EC cert via forge is not possible; sign with EC key + RSA cert is invalid, so only check the CMS builds.
    const ec = { ...creds, keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
    const out = await sealPdf(await samplePdf(), { credentials: ec, info, signingTime: new Date() })
    // #247: the signature does not verify under the RSA cert, so no authorship (and no "modified") is claimed.
    expect((await checkSeal(out, creds.certPem)).verdict).toBe('invalid')
  })

  it('reads an RSA PKCS#12 (QUILLSIGN_SEAL_P12)', () => {
    const p12 = forge.pkcs12.toPkcs12Asn1(forge.pki.privateKeyFromPem(creds.keyPem), [forge.pki.certificateFromPem(creds.certPem)], 'pw', { algorithm: '3des' })
    const der = Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary')
    const back = credentialsFromP12(der, 'pw')
    expect(new X509Certificate(back.certPem).fingerprint256).toBe(new X509Certificate(creds.certPem).fingerprint256)
    expect(back.chainPem).toEqual([])
  })

  it('extractSeal: CMS without its zero padding, SHA-256 of exactly the ByteRange, coverage of the whole file', async () => {
    const x = await extractSeal(sealed)
    if (x.kind !== 'signature') throw new Error(x.kind)
    const text = Buffer.from(sealed).toString('latin1')
    const [a, b, c, d] = [...text.matchAll(/\/ByteRange \[(\d+) (\d+) (\d+) (\d+)\]/g)].at(-1)!.slice(1).map(Number) as [number, number, number, number]
    const covered = Buffer.concat([Buffer.from(sealed.subarray(a, a + b)), Buffer.from(sealed.subarray(c, c + d))])
    expect(x.request.digest).toBe(createHash('sha256').update(covered).digest('hex'))
    expect(x.request.coversWholeFile).toBe(true)
    const cms = Buffer.from(x.request.cms, 'base64')
    expect(cms.length).toBeLessThan(8192)
    expect(forge.asn1.fromDer(cms.toString('binary')).type).toBe(forge.asn1.Type.SEQUENCE) // parseAllBytes: no padding left
  })

  it('extractSeal rejects a malformed ByteRange or /Contents hole as invalid, locally', async () => {
    const text = Buffer.from(sealed).toString('latin1')
    const br = text.lastIndexOf('/ByteRange')
    const past = Buffer.from(sealed)
    past.write('/ByteRange [0 1 2 999999999]', br, 'latin1') // overwrite: points past EOF (and garbles the rest)
    expect((await extractSeal(past)).kind).toBe('invalid')
    const hole = Buffer.from(sealed)
    hole[text.indexOf('<', text.indexOf('/Contents <', br)) + 1] = 0x7a // a non-hex byte inside /Contents
    expect((await extractSeal(hole)).kind).toBe('invalid')
  })

  it('checkSealCms: garbage, oversized, wrong-digest-format and foreign-modified input', async () => {
    const x = await extractSeal(sealed)
    if (x.kind !== 'signature') throw new Error(x.kind)
    const cms = Buffer.from(x.request.cms, 'base64')
    const ok = { cms, digest: x.request.digest, coversWholeFile: true }
    expect(checkSealCms(ok, creds.certPem).verdict).toBe('sealed_intact')
    expect(checkSealCms({ ...ok, cms: Buffer.from('not a cms at all') }, creds.certPem).verdict).toBe('invalid')
    expect(checkSealCms({ ...ok, cms: Buffer.alloc(SEAL_CMS_MAX_BYTES + 1, 0x30) }, creds.certPem).verdict).toBe('invalid')
    expect(checkSealCms({ ...ok, digest: 'ZZ' }, creds.certPem).verdict).toBe('invalid')
    expect(checkSealCms({ ...ok, coversWholeFile: false }, creds.certPem).verdict).toBe('sealed_modified')
    const other = await generateSelfSignedSeal(new Date())
    expect(checkSealCms({ ...ok, digest: '0'.repeat(64) }, other.certPem).verdict).toBe('invalid') // not ours, not intact
    // A flipped byte inside the signature value: never "modified", even with our certificate (#247).
    const forged = Buffer.from(cms)
    forged[cms.length - 5]! ^= 0x01 // the signature value is the CMS's last OCTET STRING
    expect(checkSealCms({ ...ok, cms: forged, digest: '0'.repeat(64) }, creds.certPem).verdict).toBe('invalid')
    expect(checkSealCms({ ...ok, cms: forged }, creds.certPem).verdict).toBe('invalid')
  })
})

describe('POST /api/verify/seal (JSON: cms + digest, never the PDF)', () => {
  let t: TestApp
  let ours: Uint8Array
  beforeAll(async () => {
    t = await createTestApp()
    const identity = await sealIdentity(t.deps)
    ours = await sealPdf(await samplePdf(), { credentials: identity!.credentials, info, signingTime: new Date() })
  })
  afterAll(async () => {
    await t.close()
  })

  const post = (body: unknown, type = 'application/json') =>
    t.request('/api/verify/seal', { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body) })
  const requestFor = async (pdf: Uint8Array) => {
    const x = await extractSeal(pdf)
    if (x.kind !== 'signature') throw new Error(x.kind)
    return x.request
  }

  it('intact; one flipped byte (digest computed client-side) is modified; another signer is foreign; garbage is invalid', async () => {
    const intact = await post(await requestFor(ours))
    expect(intact.status).toBe(200)
    expect(await intact.json()).toMatchObject({ verdict: 'sealed_intact', signer: 'Quillsign Document Seal', message: 'Sealed by Quillsign — intact' })

    const flipped = Uint8Array.from(ours)
    flipped[20]! ^= 0x01 // inside the first signed range
    expect(await (await post(await requestFor(flipped))).json()).toMatchObject({ verdict: 'sealed_modified' })

    expect(await (await post(await requestFor(sealed))).json()).toMatchObject({ verdict: 'signed_by_other' }) // creds: another key

    const garbage = { cms: Buffer.from('garbage garbage').toString('base64'), digest: 'a'.repeat(64), coversWholeFile: true }
    expect(await (await post(garbage)).json()).toMatchObject({ verdict: 'invalid', signer: null })
  })

  it('rejects the raw PDF, malformed JSON fields, and bodies over the limit before parsing', async () => {
    expect((await post(ours, 'application/pdf')).status).toBe(415)
    expect((await post({ cms: '!!', digest: 'x', coversWholeFile: 'yes' })).status).toBe(422)
    const big = await post({ cms: 'A'.repeat(200 * 1024), digest: 'a'.repeat(64), coversWholeFile: true })
    expect(big.status).toBe(413)
  })
})
