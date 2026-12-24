import { ACROFORM_BOXES, acroFormFixture } from './testing/acroform-fixture'
import { hasWidgets } from './pdf/flatten'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Field } from './api/envelopes'
import { assembleCompletedPdf, defaultFontSize, fieldsToStampItems } from './completion'
import { loadFontSet, readFixture } from './fonts-node'
import { PdfFlattenError } from './pdf/errors'
import { EMPTY_FONT_SET, type FontSet } from './pdf/fonts'
import { QUILLSIGN_VERSION } from './pdf/provenance'
import { sampleCertificateInput, signaturePng } from './testing/certificate-input'
import { inkRatio, makePng, renderPage } from './testing/render'

const field = (over: Partial<Field>): Field => ({
  id: 'fld_1', recipientId: 'rcp_1', documentId: 'doc_1', kind: 'text', page: 0, x: 72, y: 100, w: 200, h: 16.8,
  required: true, label: null, fontSize: null, value: null, signatureId: null, ...over,
})

describe('fieldsToStampItems', () => {
  it('maps every field kind per ARCHITECTURE §6.2', () => {
    const png = signaturePng()
    const items = fieldsToStampItems(
      [
        field({ kind: 'signature', signatureId: 'sig_1' }),
        field({ kind: 'initials', signatureId: 'sig_missing' }),
        field({ kind: 'name', value: 'Dana Okafor', fontSize: 14 }),
        field({ kind: 'email', value: 'dana@okafor.test' }),
        field({ kind: 'date_signed', value: 'January 3, 2027' }),
        field({ kind: 'text', value: '   ' }),
        field({ kind: 'checkbox', value: 'true' }),
        field({ kind: 'checkbox', value: 'false' }),
      ],
      new Map([['sig_1', png]]),
    )
    expect(items.map((i) => i.kind)).toEqual(['image', 'text', 'text', 'text', 'check'])
    expect(items[0]).toMatchObject({ kind: 'image', fit: 'contain', png })
    expect(items[1]).toMatchObject({ kind: 'text', text: 'Dana Okafor', fontSize: 14 })
    expect(items[2]).toMatchObject({ kind: 'text', fontSize: defaultFontSize(16.8) })
  })

  it('accepts a plain record of marks', () => {
    const png = signaturePng()
    expect(fieldsToStampItems([field({ kind: 'initials', signatureId: 'sig_2' })], { sig_2: png })).toHaveLength(1)
  })

  it('derives a default font size from the field height', () => {
    expect(defaultFontSize(16.8)).toBeCloseTo(12)
    expect(defaultFontSize(100)).toBe(12)
    expect(defaultFontSize(4)).toBe(6)
  })
})

describe('assembleCompletedPdf', () => {
  let fonts: FontSet
  beforeAll(async () => {
    fonts = await loadFontSet()
  })

  it('stamps, merges in order, appends the certificate and sets metadata', async () => {
    const certificate = await sampleCertificateInput()
    const multi = await readFixture('multi-page')
    const rotated = await readFixture('rotated-90')
    const completedAt = new Date('2027-01-03T16:40:13.000Z')
    const box = { x: 200, y: 300, w: 60, h: 60 }
    const bytes = await assembleCompletedPdf({
      envelopeId: certificate.envelope.id,
      title: certificate.envelope.title,
      documents: [
        { bytes: multi, items: [{ kind: 'check', page: 2, ...box }] },
        { bytes: rotated, items: [{ kind: 'text', page: 0, x: 72, y: 300, w: 300, h: 20, text: 'Ελένη Παπαδοπούλου', fontSize: 14 }] },
      ],
      certificate,
      fonts,
      completedAt,
    })
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    const certPages = doc.getPageCount() - 4
    expect(certPages).toBeGreaterThanOrEqual(1)
    expect(doc.getProducer()).toBe(`Quillsign ${QUILLSIGN_VERSION}`)
    expect(doc.catalog.get(PDFName.of('Metadata'))).toBeDefined()
    expect(doc.getSubject()).toBe(`Envelope ${certificate.envelope.id}`)
    expect(doc.getKeywords()).toContain(`quillsign:${certificate.envelope.id}`)
    expect(doc.getModificationDate()?.toISOString()).toBe(completedAt.toISOString())
    expect(doc.getCreationDate()?.toISOString()).toBe('2026-12-24T00:00:00.000Z') // first original's
    // Rotation survives the merge; stamps are where they were placed.
    expect(doc.getPage(3).getRotation().angle).toBe(90)
    expect(inkRatio(await renderPage(bytes, 2), box)).toBeGreaterThan(0.05)
    const task = getDocument({ data: bytes.slice(), verbosity: 0 })
    const pdf = await task.promise
    const rotatedText = (await (await pdf.getPage(4)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ')
    const certText = (await (await pdf.getPage(5)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ')
    await task.destroy()
    expect(rotatedText).toContain('Ελένη Παπαδοπούλου')
    expect(certText).toContain('Certificate of completion')
    // The embedded certificate never claims a completed hash (a file cannot contain its own hash).
    expect(certText).not.toContain('Completed PDF SHA-256')
  })

  it('flattens interactive form fields so values cannot change after signing', async () => {
    const src = await PDFDocument.create()
    const page = src.addPage([612, 792])
    const tf = src.getForm().createTextField('notes')
    tf.setText('typed before upload')
    tf.addToPage(page, { x: 72, y: 600, width: 200, height: 20 })
    const bytes = await assembleCompletedPdf({
      envelopeId: 'env_x', title: 'Form', documents: [{ bytes: await src.save(), items: [] }],
      certificate: await sampleCertificateInput(), fonts, completedAt: new Date(),
    })
    const out = await PDFDocument.load(bytes)
    expect(out.getForm().getFields()).toHaveLength(0)
  })

  it('stamps signatures on top of fields with opaque backgrounds (fillable PDFs)', async () => {
    const src = await acroFormFixture({ prefilledName: 'Aryan Singh' })
    const sig = ACROFORM_BOXES.signature
    const png = makePng(60, 12, () => [20, 30, 120, 255])
    const bytes = await assembleCompletedPdf({
      envelopeId: 'env_form', title: 'Form',
      documents: [{ bytes: src, items: [{ kind: 'image', page: 0, x: sig.x + 10, y: sig.y + 5, w: 200, h: 30, png }] }],
      certificate: await sampleCertificateInput(), fonts, completedAt: new Date(),
    })
    const out = await PDFDocument.load(bytes)
    expect(out.getForm().getFields()).toHaveLength(0)
    expect(hasWidgets(out)).toBe(false)
    expect(inkRatio(await renderPage(bytes, 0, 2), { x: sig.x + 12, y: sig.y + 8, w: 180, h: 24 })).toBeGreaterThan(0.9)
  })

  /**
   * A text field holding Greek text and no appearance stream: pdf-lib's default flatten regenerates it
   * with Helvetica (WinAnsi) and throws, which used to leave the widget live / blank in the output.
   */
  async function greekFormWithoutAppearance() {
    const src = await PDFDocument.create()
    const page = src.addPage([612, 792])
    src.getForm().createTextField('notes').addToPage(page, { x: 72, y: 600, width: 300, height: 24 })
    const loaded = await PDFDocument.load(await src.save())
    const field = loaded.getForm().getTextField('notes')
    field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText('Ελένη Παπαδοπούλου'))
    for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of('AP'))
    return loaded.save({ updateFieldAppearances: false })
  }

  /** What a viewer (pdf.js) finds on a page: its text and its annotation subtypes. */
  async function viewPage(bytes: Uint8Array, pageIndex: number) {
    const task = getDocument({ data: bytes.slice(), verbosity: 0 })
    const page = await (await task.promise).getPage(pageIndex + 1)
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ')
    const annotations = ((await page.getAnnotations()) as { subtype: string }[]).map((a) => a.subtype)
    await task.destroy()
    return { text, annotations }
  }

  it('regenerates appearances with a unicode font when the default flatten fails, and warns', async () => {
    const original = await greekFormWithoutAppearance()
    // Precondition: pdf-lib's default flatten really fails on this form.
    await expect(PDFDocument.load(original).then((d) => d.getForm().flatten())).rejects.toThrow()

    const warnings: string[] = []
    const bytes = await assembleCompletedPdf({
      envelopeId: 'env_x', title: 'Form', documents: [{ bytes: original, items: [] }],
      certificate: await sampleCertificateInput(), fonts, completedAt: new Date(), onWarning: (m) => warnings.push(m),
    })
    const out = await PDFDocument.load(bytes)
    expect(out.getForm().getFields()).toHaveLength(0)
    const view = await viewPage(bytes, 0)
    expect(view.annotations).not.toContain('Widget') // no live widgets left
    expect(view.text).toContain('Ελένη Παπαδοπούλου') // the value is burned into the page
    expect(warnings.some((w) => /regenerating appearances with unicode fonts/.test(w))).toBe(true)
  })

  it('fails with PdfFlattenError instead of publishing a widget it cannot draw', async () => {
    const run = assembleCompletedPdf({
      envelopeId: 'env_x', title: 'Form',
      documents: [{ bytes: await readFixture('multi-page'), items: [] }, { bytes: await greekFormWithoutAppearance(), items: [] }],
      certificate: await sampleCertificateInput(), fonts: EMPTY_FONT_SET, completedAt: new Date(),
    })
    await expect(run).rejects.toBeInstanceOf(PdfFlattenError)
    await expect(run).rejects.toMatchObject({
      name: 'PdfFlattenError',
      documentIndex: 1,
      message: expect.stringMatching(/^Document 2: form fields cannot be flattened .*no supplied font covers the value of field "notes"/),
    })
  })

  it('rejects an envelope without documents and encrypted originals', async () => {
    const certificate = await sampleCertificateInput()
    const base = { envelopeId: 'env_x', title: 'x', certificate, fonts, completedAt: new Date() }
    await expect(assembleCompletedPdf({ ...base, documents: [] })).rejects.toThrow(RangeError)
    await expect(assembleCompletedPdf({ ...base, documents: [{ bytes: await readFixture('encrypted'), items: [] }] })).rejects.toThrow(/encrypted/i)
  })
})
