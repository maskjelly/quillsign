import { createHash, createPrivateKey, sign as cryptoSign, verify as cryptoVerify, X509Certificate } from 'node:crypto'
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib'
import { SignPdf, Signer } from '@signpdf/signpdf'
import { SUBFILTER_ETSI_CADES_DETACHED } from '@signpdf/utils'
import forge from 'node-forge'
import { PDFDocument } from 'pdf-lib'

// PAdES-B (B-B level) invisible document seal (task: "PAdES digital seal on completed PDFs"). Pure functions with
// no Deps, so they run inside the completion render worker (completion-render.worker.ts) as the very last step
// before each PDF is hashed. Libraries: @signpdf/* (MIT) for the placeholder and ByteRange plumbing, node-forge
// (BSD-3-Clause) for ASN.1 encoding; both AGPL-compatible. Signing itself is node:crypto. (forge's own pkcs7
// signer cannot add the ESS signing-certificate-v2 attribute PAdES-B requires, so the CMS is assembled here.)
//
// The CMS is ETSI.CAdES.detached: signed attributes contentType, messageDigest and signing-certificate-v2
// (ESS, RFC 5035), no signing-time attribute (PAdES puts the time in the signature dictionary's /M).

export interface SealCredentials {
  /** PEM private key (PKCS#8 or PKCS#1): RSA or EC. */
  keyPem: string
  certPem: string
  /** Intermediate certificates, leaf excluded (CA-issued seals). */
  chainPem: string[]
}

export interface SealInfo {
  name: string
  reason: string
  location: string
  contactInfo: string
}

export interface SealRequest {
  credentials: SealCredentials
  info: SealInfo
  signingTime: Date
}

/** Room for the CMS (hex-encoded in /Contents): leaf + a few intermediates with RSA-4096 still fit. */
const SIGNATURE_LENGTH = 16_384
const OID_SIGNING_CERTIFICATE_V2 = '1.2.840.113549.1.9.16.2.47'
const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4'

const asn1 = forge.asn1
const { Class, Type } = forge.asn1
type Asn1 = forge.asn1.Asn1

const OID_SIGNED_DATA = '1.2.840.113549.1.7.2'
const OID_DATA = '1.2.840.113549.1.7.1'
const OID_CONTENT_TYPE = '1.2.840.113549.1.9.3'
const OID_SHA256 = '2.16.840.1.101.3.4.2.1'
const OID_RSA = '1.2.840.113549.1.1.1'
const OID_ECDSA_SHA256 = '1.2.840.10045.4.3.2'

const seq = (items: Asn1[]) => asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, items)
const set = (items: Asn1[]) => asn1.create(Class.UNIVERSAL, Type.SET, true, items)
const oid = (id: string) => asn1.create(Class.UNIVERSAL, Type.OID, false, asn1.oidToDer(id).getBytes())
const octets = (b: Buffer) => asn1.create(Class.UNIVERSAL, Type.OCTETSTRING, false, b.toString('binary'))
const int = (n: number) => asn1.create(Class.UNIVERSAL, Type.INTEGER, false, String.fromCharCode(n))
const nul = () => asn1.create(Class.UNIVERSAL, Type.NULL, false, '')
const ctx = (tag: number, items: Asn1[]) => asn1.create(Class.CONTEXT_SPECIFIC, tag, true, items)
const der = (node: Asn1) => Buffer.from(asn1.toDer(node).getBytes(), 'binary')
// Never decode BIT STRING contents: re-encoded certificates must stay byte-identical.
const DER_OPTIONS = { parseAllBytes: false, decodeBitStrings: false } as unknown as boolean // @types/node-forge lags the options form
const parse = (b: Buffer) => asn1.fromDer(forge.util.createBuffer(b.toString('binary')), DER_OPTIONS)
const attribute = (type: string, value: Asn1) => seq([oid(type), set([value])])

/** issuerAndSerialNumber of a certificate, straight from its DER (works for any key type). */
function issuerAndSerial(certDer: Buffer): Asn1 {
  const tbs = (parse(certDer).value as Asn1[])[0]!.value as Asn1[]
  const off = tbs[0]!.tagClass === Class.CONTEXT_SPECIFIC ? 1 : 0 // [0] version is optional
  return seq([tbs[off + 2]!, tbs[off]!])
}

/**
 * CMS SignedData (RFC 5652), detached, one signer, CAdES-B signed attributes: contentType, messageDigest and ESS
 * signing-certificate-v2 (RFC 5035; sha256 is its default hashAlgorithm, so it is omitted). Signed with
 * node:crypto, so RSA (PKCS#1 v1.5) and EC (ECDSA) keys both work.
 */
export function cadesDetached(content: Buffer, credentials: SealCredentials): Buffer {
  const leaf = new X509Certificate(credentials.certPem)
  const chain = credentials.chainPem.map((pem) => new X509Certificate(pem).raw)
  const key = createPrivateKey(credentials.keyPem)
  const digest = (b: Buffer) => createHash('sha256').update(b).digest()
  const sha256Alg = seq([oid(OID_SHA256), nul()])

  // DER: SET OF sorted by encoding.
  const attrs = [
    attribute(OID_CONTENT_TYPE, oid(OID_DATA)),
    attribute(OID_MESSAGE_DIGEST, octets(digest(content))),
    attribute(OID_SIGNING_CERTIFICATE_V2, seq([seq([seq([octets(digest(leaf.raw))])])])),
  ].sort((a, b) => Buffer.compare(der(a), der(b)))
  const signature = cryptoSign('sha256', der(set(attrs)), key)
  const sigAlg = key.asymmetricKeyType === 'ec' ? seq([oid(OID_ECDSA_SHA256)]) : seq([oid(OID_RSA), nul()])

  const signerInfo = seq([int(1), issuerAndSerial(leaf.raw), sha256Alg, ctx(0, attrs), sigAlg, octets(signature)])
  const signedData = seq([
    int(1),
    set([seq([oid(OID_SHA256), nul()])]),
    seq([oid(OID_DATA)]),
    ctx(0, [leaf.raw, ...chain].map(parse)),
    set([signerInfo]),
  ])
  return der(seq([oid(OID_SIGNED_DATA), ctx(0, [signedData])]))
}

class CadesSigner extends Signer {
  private readonly credentials: SealCredentials
  constructor(credentials: SealCredentials) {
    super()
    this.credentials = credentials
  }

  override async sign(pdfBuffer: Buffer): Promise<Buffer> {
    return cadesDetached(pdfBuffer, this.credentials)
  }
}

/**
 * Seal a finished PDF: add an invisible signature field (zero rect, on page 1) with a PAdES-B signature over the
 * whole file. Must be the last change to the bytes: anything after it breaks the seal.
 */
export async function sealPdf(bytes: Uint8Array, req: SealRequest): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  pdflibAddPlaceholder({
    pdfDoc: doc,
    reason: req.info.reason,
    contactInfo: req.info.contactInfo,
    name: req.info.name,
    location: req.info.location,
    signingTime: req.signingTime,
    signatureLength: SIGNATURE_LENGTH,
    subFilter: SUBFILTER_ETSI_CADES_DETACHED,
    widgetRect: [0, 0, 0, 0],
    appName: 'Quillsign',
  })
  // No object streams: the placeholder's /ByteRange and /Contents must stay as literal text in the file.
  const prepared = await doc.save({ useObjectStreams: false, updateFieldAppearances: false })
  const signed = await new SignPdf().sign(Buffer.from(prepared), new CadesSigner(req.credentials), req.signingTime)
  return new Uint8Array(signed)
}

export type SealVerdict =
  /** No PDF signature found (decided on the device; the server never returns it). */
  | 'not_sealed'
  /** Signed, the signature checks out over every byte, and the signer is our seal certificate. */
  | 'sealed_intact'
  /** Our authenticated seal, but the bytes no longer match (or were appended to) after sealing. */
  | 'sealed_modified'
  /** A valid signature, but not ours. */
  | 'signed_by_other'
  /** A signature we could not parse or validate, including one whose signature does not verify. */
  | 'invalid'

export interface SealCheck {
  verdict: SealVerdict
  /** Subject CN of the signing certificate, when one could be read. */
  signer: string | null
  /** SHA-256 fingerprint (hex, lowercase) of the signing certificate. */
  certificateSha256: string | null
}

/** Bounds on what a check may parse (task #239): the CMS size and certificate count. Exceeding either is invalid. */
export const SEAL_CHECK_LIMITS = { cmsBytes: 64 * 1024, certificates: 10 }

/** What the browser sends (SealCheckRequest), decoded: see @quillsign/core/pdf/signature extractSeal. */
export interface SealEvidence {
  /** The signature's CMS SignedData (DER). */
  cms: Buffer
  /** SHA-256 of the bytes the /ByteRange covers, lowercase hex, computed by the client. */
  digest: string
  /** The /ByteRange spans the whole file except the /Contents hole. */
  coversWholeFile: boolean
}

function oidOf(node: forge.asn1.Asn1 | undefined): string | null {
  return node && node.type === asn1.Type.OID && typeof node.value === 'string' ? asn1.derToOid(node.value) : null
}

function children(node: forge.asn1.Asn1 | undefined): forge.asn1.Asn1[] {
  return node && Array.isArray(node.value) ? (node.value as forge.asn1.Asn1[]) : []
}

const isContext = (n: forge.asn1.Asn1 | undefined, tag: number) => n?.tagClass === asn1.Class.CONTEXT_SPECIFIC && n.type === tag

/**
 * Check a PDF signature from its CMS and the client-computed digest; the PDF itself never reaches the server.
 * Verdicts (task #247: authorship is only claimed when the signature authenticates):
 *   - the signer's signature over the signed attributes must verify under the certificate the CMS names
 *     (issuerAndSerialNumber), with SHA-256; otherwise invalid;
 *   - signer is our pinned seal certificate: sealed_intact when messageDigest equals the digest and the ByteRange
 *     covers the whole file, else sealed_modified;
 *   - another signer: signed_by_other when digest and coverage also hold, else invalid.
 * Bounded: at most SEAL_CHECK_LIMITS.cmsBytes of DER and SEAL_CHECK_LIMITS.certificates certificates are parsed.
 */
export function checkSealCms(evidence: SealEvidence, sealCertPem: string | null): SealCheck {
  const none: SealCheck = { verdict: 'invalid', signer: null, certificateSha256: null }
  if (evidence.cms.length === 0 || evidence.cms.length > SEAL_CHECK_LIMITS.cmsBytes) return none
  if (!/^[0-9a-f]{64}$/.test(evidence.digest)) return none
  try {
    // ContentInfo { signedData OID, [0] SignedData { version, digestAlgorithms, encapContentInfo, [0] certificates?, [1] crls?, signerInfos } }
    const contentInfo = children(parse(evidence.cms))
    if (oidOf(contentInfo[0]) !== OID_SIGNED_DATA || !isContext(contentInfo[1], 0)) return none
    const sd = children(children(contentInfo[1])[0])
    const certNodes = children(sd.find((n) => isContext(n, 0)))
    if (certNodes.length === 0 || certNodes.length > SEAL_CHECK_LIMITS.certificates) return none
    const signerInfos = children(sd.at(-1))
    if (signerInfos.length !== 1) return none

    // SignerInfo { version, sid, digestAlgorithm, [0] signedAttrs, signatureAlgorithm, signature, [1] unsignedAttrs? }
    const si = children(signerInfos[0])
    const [, sid, digestAlg, attrsNode, , signatureNode] = si
    if (!sid || !isContext(attrsNode, 0) || signatureNode?.type !== asn1.Type.OCTETSTRING) return none
    if (oidOf(children(digestAlg)[0]) !== OID_SHA256) return none // the client digest is SHA-256

    // The signer's certificate is the one the sid names, not merely the first in the bag.
    const sidDer = der(sid)
    const certDer = certNodes.map(der).find((c) => der(issuerAndSerial(c)).equals(sidDer))
    if (!certDer) return none
    const cert = new X509Certificate(certDer)
    const certificateSha256 = cert.fingerprint256.replaceAll(':', '').toLowerCase()
    const signer = /CN=([^\n]+)/.exec(cert.subject)?.[1] ?? cert.subject

    // The signature is over the DER of the signed attributes re-tagged as a SET (RFC 5652 §5.4).
    const attrsDer = der(attrsNode!)
    attrsDer[0] = 0x31
    const signatureOk = cryptoVerify('sha256', attrsDer, cert.publicKey, Buffer.from(signatureNode.value as string, 'binary'))
    if (!signatureOk) return none

    const mdAttrs = children(attrsNode).filter((a) => oidOf(children(a)[0]) === OID_MESSAGE_DIGEST)
    const md = mdAttrs.length === 1 ? children(children(mdAttrs[0])[1]) : []
    if (md.length !== 1 || md[0]!.type !== asn1.Type.OCTETSTRING || typeof md[0]!.value !== 'string') return none
    const digestOk = Buffer.from(md[0]!.value, 'binary').equals(Buffer.from(evidence.digest, 'hex'))

    const intact = digestOk && evidence.coversWholeFile
    const ours = sealCertPem !== null && new X509Certificate(sealCertPem).fingerprint256 === cert.fingerprint256
    if (ours) return { verdict: intact ? 'sealed_intact' : 'sealed_modified', signer, certificateSha256 }
    return intact ? { verdict: 'signed_by_other', signer, certificateSha256 } : none
  } catch {
    return none
  }
}
