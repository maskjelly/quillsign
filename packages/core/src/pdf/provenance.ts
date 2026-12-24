import { PDFDict, PDFName, PDFDocument } from 'pdf-lib'

/**
 * Provenance metadata stamped into every PDF Quillsign produces (Quick Sign exports, completed envelopes,
 * certificates of completion): the Info dictionary (Producer, Creator, Keywords, ModDate) plus an XMP
 * metadata stream on the Catalog (/Metadata, /Type /Metadata /Subtype /XML) carrying the same facts and
 * a custom provenance namespace. Pure on the PDFDocument and done before save, so later steps (e.g. a
 * PAdES seal) sign over it. It is metadata, not a security control: anyone can rewrite it.
 */

/** Product version written into Producer / xmp:CreatorTool. Keep in step with packages/core/package.json. */
export const QUILLSIGN_VERSION = '0.1.0'

/**
 * Public website of the product. The only brand URL constant in the codebase; a server can override it
 * per deployment with QUILLSIGN_BRAND_WEBSITE (read through brandWebsite(), so browsers use this value).
 */
export const BRAND_WEBSITE = 'https://signqill.com'

/** XMP namespace of the provenance properties. Fixed (not per deployment) so readers can rely on it. */
export const PROVENANCE_NS = 'https://signqill.com/ns/provenance/1.0/'
/** Neutral namespace used instead when white-labelled, so the file names no Quillsign URL. */
export const PROVENANCE_NS_NEUTRAL = 'urn:x-esign:provenance:1.0'

export type ProvenanceKind = 'quick-sign' | 'envelope' | 'certificate'

export interface ProvenanceInfo {
  kind: ProvenanceKind
  envelopeId?: string | null
  /** SHA-256 (64 lowercase hex) of the original source bytes, when available. */
  documentHash?: string | null
  /** When this file was produced; also the Info ModDate. Defaults to now. */
  createdAt?: Date
  /** Extra Info keywords appended after the provenance ones. */
  keywords?: string[]
  /**
   * White label: the workspace brand replaces Quillsign; no Quillsign name or website is written.
   * Provenance ids and the hash are kept.
   */
  whiteLabel?: boolean
  /** Workspace brand name, used for Producer / Creator / generator when whiteLabel is on. */
  brandName?: string | null
  /** Website override (defaults to brandWebsite()). Ignored when whiteLabel is on. */
  website?: string
  /** Version override (defaults to QUILLSIGN_VERSION). */
  version?: string
}

/** The product website: QUILLSIGN_BRAND_WEBSITE when a server sets it (http/https), else BRAND_WEBSITE. */
export function brandWebsite(): string {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  const v = env?.QUILLSIGN_BRAND_WEBSITE?.trim()
  return v && /^https?:\/\/[^\s/]+/i.test(v) ? v.replace(/\/+$/, '') : BRAND_WEBSITE
}

/** Write Info + XMP provenance onto doc. Call last, right before doc.save(). */
export function applyProvenance(doc: PDFDocument, info: ProvenanceInfo): void {
  const createdAt = info.createdAt && !Number.isNaN(info.createdAt.getTime()) ? info.createdAt : new Date()
  const hash = info.documentHash && /^[0-9a-f]{64}$/i.test(info.documentHash) ? info.documentHash.toLowerCase() : null
  const envelopeId = info.envelopeId?.trim() || null
  const white = info.whiteLabel === true
  const brand = white ? info.brandName?.trim() || null : 'Quillsign'
  const website = white ? null : (info.website?.trim().replace(/\/+$/, '') || brandWebsite())
  const version = info.version ?? QUILLSIGN_VERSION
  const producer = white ? brand : `Quillsign ${version}`
  const creator = white ? brand : `Quillsign — ${website}`

  const keywords = [
    ...(white ? [] : ['quillsign']),
    ...(envelopeId ? [white ? `envelope:${envelopeId}` : `quillsign:${envelopeId}`] : []),
    ...(hash ? [`sha256:${hash}`] : []),
    ...(info.keywords ?? []),
  ]
  const infoDict = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict)
  if (producer) doc.setProducer(producer)
  else infoDict?.delete(PDFName.of('Producer'))
  if (creator) doc.setCreator(creator)
  else infoDict?.delete(PDFName.of('Creator'))
  if (keywords.length) doc.setKeywords(keywords)
  else infoDict?.delete(PDFName.of('Keywords'))
  doc.setModificationDate(createdAt)

  const xml = buildXmp({
    title: doc.getTitle(),
    subject: doc.getSubject(),
    keywords: keywords.join(' '),
    creator: brand,
    creatorTool: creator ?? null,
    producer: producer ?? null,
    createDate: doc.getCreationDate() ?? createdAt,
    modifyDate: createdAt,
    ns: white ? PROVENANCE_NS_NEUTRAL : PROVENANCE_NS,
    props: {
      generator: white ? brand : `Quillsign ${version}`,
      website,
      kind: info.kind,
      envelopeId,
      documentHash: hash,
      createdAt: createdAt.toISOString(),
    },
  })
  // XMP must be UTF-8 and is left uncompressed so tools can find it without inflating.
  const stream = doc.context.stream(new TextEncoder().encode(xml), { Type: 'Metadata', Subtype: 'XML' })
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(stream))
}

interface XmpInput {
  title?: string
  subject?: string
  keywords: string
  creator: string | null
  creatorTool: string | null
  producer: string | null
  createDate: Date
  modifyDate: Date
  ns: string
  props: Record<string, string | null>
}

function buildXmp(x: XmpInput): string {
  const lines: string[] = []
  const prop = (name: string, value: string | null | undefined) => {
    if (value) lines.push(`      <${name}>${esc(value)}</${name}>`)
  }
  const alt = (name: string, value: string | undefined) => {
    if (value) lines.push(`      <${name}><rdf:Alt><rdf:li xml:lang="x-default">${esc(value)}</rdf:li></rdf:Alt></${name}>`)
  }
  alt('dc:title', x.title)
  alt('dc:description', x.subject)
  if (x.creator) lines.push(`      <dc:creator><rdf:Seq><rdf:li>${esc(x.creator)}</rdf:li></rdf:Seq></dc:creator>`)
  prop('xmp:CreatorTool', x.creatorTool)
  prop('xmp:CreateDate', x.createDate.toISOString())
  prop('xmp:ModifyDate', x.modifyDate.toISOString())
  prop('xmp:MetadataDate', x.modifyDate.toISOString())
  prop('pdf:Producer', x.producer)
  prop('pdf:Keywords', x.keywords)
  for (const [k, v] of Object.entries(x.props)) prop(`qs:${k}`, v)
  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '    <rdf:Description rdf:about=""',
    '        xmlns:dc="http://purl.org/dc/elements/1.1/"',
    '        xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    '        xmlns:pdf="http://ns.adobe.com/pdf/1.3/"',
    `        xmlns:qs="${esc(x.ns)}">`,
    ...lines,
    '    </rdf:Description>',
    '  </rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('\n')
}

/** Anything XML 1.0 forbids (Char production): C0 controls other than tab/LF/CR, U+FFFE/U+FFFF, lone surrogates. */
const XML_INVALID = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu

function esc(s: string): string {
  return s.replace(XML_INVALID, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
}
