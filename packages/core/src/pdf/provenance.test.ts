import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { afterEach, describe, expect, it } from 'vitest'
import { BRAND_WEBSITE, PROVENANCE_NS, PROVENANCE_NS_NEUTRAL, QUILLSIGN_VERSION, applyProvenance, brandWebsite } from './provenance'

const HASH = 'a'.repeat(64)
const AT = new Date('2026-12-24T10:00:00.000Z')

async function fresh() {
  const doc = await PDFDocument.create()
  doc.addPage([200, 200])
  doc.setTitle('Lease <A&B>')
  return doc
}

function xmpOf(doc: PDFDocument): string {
  const stream = doc.catalog.lookup(PDFName.of('Metadata'))
  if (!(stream instanceof PDFRawStream)) throw new Error('no XMP stream')
  expect(stream.dict.get(PDFName.of('Type'))).toBe(PDFName.of('Metadata'))
  expect(stream.dict.get(PDFName.of('Subtype'))).toBe(PDFName.of('XML'))
  return new TextDecoder().decode(stream.contents)
}

/** Minimal well-formedness check: every element closes in order, entities are valid. */
function assertWellFormed(xml: string) {
  const body = xml.replace(/<\?[^?]*\?>/g, '')
  const stack: string[] = []
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.-]*)([^>]*?)(\/?)>/g)) {
    const [, close, name, , self] = m
    if (self) continue
    if (close) expect(stack.pop()).toBe(name)
    else stack.push(name!)
  }
  expect(stack).toEqual([])
  expect(body.replace(/&(amp|lt|gt|quot|apos);/g, '')).not.toMatch(/&/)
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

describe('applyProvenance', () => {
  afterEach(() => {
    delete (globalThis as { process?: { env: Record<string, string | undefined> } }).process!.env.QUILLSIGN_BRAND_WEBSITE
  })

  it('sets the Info dictionary', async () => {
    const doc = await fresh()
    applyProvenance(doc, { kind: 'envelope', envelopeId: 'env_1', documentHash: HASH, createdAt: AT })
    expect(doc.getProducer()).toBe(`Quillsign ${QUILLSIGN_VERSION}`)
    expect(doc.getCreator()).toBe(`Quillsign — ${BRAND_WEBSITE}`)
    expect(doc.getKeywords()).toBe(`quillsign quillsign:env_1 sha256:${HASH}`)
    expect(doc.getModificationDate()?.toISOString()).toBe(AT.toISOString())
  })

  it('embeds a parseable XMP packet with standard and provenance properties', async () => {
    const doc = await fresh()
    applyProvenance(doc, { kind: 'envelope', envelopeId: 'env_1', documentHash: HASH, createdAt: AT })
    const xml = xmpOf(doc)
    assertWellFormed(xml)
    expect(xml).toContain(`xmlns:qs="${PROVENANCE_NS}"`)
    expect(xml).toContain('<rdf:li>Quillsign</rdf:li>')
    expect(xml).toContain('Lease &lt;A&amp;B&gt;')
    expect(tag(xml, 'xmp:CreatorTool')).toBe(`Quillsign — ${BRAND_WEBSITE}`)
    expect(tag(xml, 'pdf:Producer')).toBe(`Quillsign ${QUILLSIGN_VERSION}`)
    expect(tag(xml, 'qs:generator')).toBe(`Quillsign ${QUILLSIGN_VERSION}`)
    expect(tag(xml, 'qs:website')).toBe(BRAND_WEBSITE)
    expect(tag(xml, 'qs:kind')).toBe('envelope')
    expect(tag(xml, 'qs:envelopeId')).toBe('env_1')
    expect(tag(xml, 'qs:documentHash')).toBe(HASH)
    expect(tag(xml, 'qs:createdAt')).toBe(AT.toISOString())
  })

  it('omits optional ids for a Quick Sign export without a hash', async () => {
    const doc = await fresh()
    applyProvenance(doc, { kind: 'quick-sign' })
    const xml = xmpOf(doc)
    expect(tag(xml, 'qs:kind')).toBe('quick-sign')
    expect(xml).not.toContain('qs:envelopeId')
    expect(xml).not.toContain('qs:documentHash')
    expect(doc.getKeywords()).toBe('quillsign')
  })

  it('white label: workspace brand only, no Quillsign name or website, ids and hash kept', async () => {
    const doc = await fresh()
    applyProvenance(doc, { kind: 'certificate', envelopeId: 'env_9', documentHash: HASH, createdAt: AT, whiteLabel: true, brandName: 'Acme Legal' })
    expect(doc.getProducer()).toBe('Acme Legal')
    expect(doc.getCreator()).toBe('Acme Legal')
    expect(doc.getKeywords()).toBe(`envelope:env_9 sha256:${HASH}`)
    const xml = xmpOf(doc)
    assertWellFormed(xml)
    expect(xml).toContain(`xmlns:qs="${PROVENANCE_NS_NEUTRAL}"`)
    expect(xml.toLowerCase()).not.toContain('quillsign')
    expect(tag(xml, 'qs:generator')).toBe('Acme Legal')
    expect(xml).not.toContain('qs:website')
    expect(tag(xml, 'qs:envelopeId')).toBe('env_9')
    expect(tag(xml, 'qs:documentHash')).toBe(HASH)
  })

  it('strips XML-invalid characters (controls, U+FFFE/FFFF, lone surrogates) from the XMP packet', async () => {
    const doc = await fresh()
    // pdf-lib's Info string turns a lone surrogate in the title into U+FFFD; the brand name reaches the XMP as given.
    doc.setTitle('Lease\u0000\u0007 for\u000B Unit\uFFFE 4B\tok \u{1F600}')
    applyProvenance(doc, { kind: 'certificate', envelopeId: 'env_9', createdAt: AT, whiteLabel: true, brandName: 'Acme\u0001 Legal\u001F\uDC00\uFFFF' })
    const xml = xmpOf(doc)
    assertWellFormed(xml)
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/)
    expect(xml).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
    expect(tag(xml, 'qs:generator')).toBe('Acme Legal')
    expect(xml).toContain('Lease for Unit 4B\tok \u{1F600}')
  })

  it('white label without a brand name drops pdf-lib defaults instead of naming anyone', async () => {
    const doc = await fresh()
    applyProvenance(doc, { kind: 'envelope', whiteLabel: true })
    const saved = await PDFDocument.load(await doc.save(), { updateMetadata: false })
    expect(saved.getProducer()).toBeUndefined()
    expect(saved.getCreator()).toBeUndefined()
    expect(xmpOf(saved).toLowerCase()).not.toMatch(/quillsign|pdf-lib/)
  })

  it('survives a save / load round trip', async () => {
    const doc = await fresh()
    applyProvenance(doc, { kind: 'envelope', envelopeId: 'env_1', documentHash: HASH, createdAt: AT })
    const loaded = await PDFDocument.load(await doc.save(), { updateMetadata: false })
    expect(loaded.getProducer()).toBe(`Quillsign ${QUILLSIGN_VERSION}`)
    expect(loaded.getKeywords()).toContain(`sha256:${HASH}`)
    expect(loaded.getPageCount()).toBe(1)
    const xml = xmpOf(loaded)
    assertWellFormed(xml)
    expect(tag(xml, 'qs:documentHash')).toBe(HASH)
  })

  it('honours QUILLSIGN_BRAND_WEBSITE on the server', async () => {
    ;(globalThis as { process?: { env: Record<string, string | undefined> } }).process!.env.QUILLSIGN_BRAND_WEBSITE = 'https://sign.example.org/'
    expect(brandWebsite()).toBe('https://sign.example.org')
    const doc = await fresh()
    applyProvenance(doc, { kind: 'quick-sign' })
    expect(doc.getCreator()).toBe('Quillsign — https://sign.example.org')
    expect(tag(xmpOf(doc), 'qs:website')).toBe('https://sign.example.org')
  })
})
