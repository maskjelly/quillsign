import { sha256Hex } from '@quillsign/core'
import { readFixture, loadFontSet } from '@quillsign/core/fonts-node'
import { EMPTY_FONT_SET } from '@quillsign/core/pdf/fonts'
import { PdfFlattenError } from '@quillsign/core/pdf/errors'
import { sampleCertificateInput } from '@quillsign/core/testing/certificate-input'
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { afterAll, describe, expect, it } from 'vitest'
import { CompletionRenderLimitError, CompletionRenderPool, DEFAULT_RENDER_LIMITS } from './render-pool'
import type { RenderRequest } from './completion-render.worker'

// #154: completion stamping runs in a bounded worker pool (heap cap, deadline, concurrency) off the event loop.

/** A form whose text value (Greek) has no appearance: flattening needs a unicode font (core completion.test.ts). */
async function greekFormWithoutAppearance(): Promise<Uint8Array> {
  const src = await PDFDocument.create()
  const page = src.addPage([612, 792])
  src.getForm().createTextField('notes').addToPage(page, { x: 72, y: 600, width: 300, height: 24 })
  const loaded = await PDFDocument.load(await src.save())
  const field = loaded.getForm().getTextField('notes')
  field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText('Ελένη Παπαδοπούλου'))
  for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of('AP'))
  return loaded.save({ updateFieldAppearances: false })
}

async function request(over: Partial<RenderRequest> = {}): Promise<RenderRequest> {
  return {
    envelopeId: 'env_pool',
    title: 'Pool test',
    documents: [{ bytes: await readFixture('simple'), items: [{ kind: 'check', page: 0, x: 72, y: 72, w: 20, h: 20 }] }],
    certificate: await sampleCertificateInput(),
    fonts: await loadFontSet(),
    completedAt: new Date('2026-12-24T12:00:00Z'),
    ...over,
  }
}

const pool = new CompletionRenderPool()
afterAll(() => pool.close())

describe('#154 bounded completion rendering', () => {
  it('renders the completed PDF and certificate in a worker without blocking the event loop', async () => {
    const input = await request()
    const original = input.documents[0]!.bytes.slice()
    let ticks = 0
    const ticker = setInterval(() => ticks++, 1)
    try {
      const out = await pool.render(input)
      expect(out.completedSha256).toBe(await sha256Hex(out.completedBytes))
      expect(out.certificateSha256).toBe(await sha256Hex(out.certificateBytes))
      const completed = await PDFDocument.load(out.completedBytes, { updateMetadata: false })
      expect(completed.getProducer()).toMatch(/^Quillsign\b/)
      expect(completed.getPageCount()).toBeGreaterThan(1) // original + certificate pages
      expect((await PDFDocument.load(out.certificateBytes)).getPageCount()).toBeGreaterThan(0)
    } finally {
      clearInterval(ticker)
    }
    expect(ticks).toBeGreaterThan(0) // the main thread kept running timers while the worker rendered
    expect(input.documents[0]!.bytes).toEqual(original) // inputs are copied, never transferred
  })

  it('re-throws PdfFlattenError as itself, with its document index (#117 keys a permanent failure on it)', async () => {
    const input = await request({
      documents: [{ bytes: await readFixture('multi-page'), items: [] }, { bytes: await greekFormWithoutAppearance(), items: [] }],
      fonts: EMPTY_FONT_SET,
    })
    const run = pool.render(input)
    await expect(run).rejects.toBeInstanceOf(PdfFlattenError)
    await expect(run).rejects.toMatchObject({ name: 'PdfFlattenError', documentIndex: 1, message: expect.stringMatching(/^Document 2: /) })
  })

  it('forwards stamping warnings and passes other render errors through by name', async () => {
    const warnings: string[] = []
    await pool.render(await request({ documents: [{ bytes: await greekFormWithoutAppearance(), items: [] }] }), (m) => warnings.push(m))
    expect(warnings.some((w) => /regenerating appearances/.test(w))).toBe(true)
    await expect(pool.render(await request({ documents: [] }))).rejects.toMatchObject({ name: 'RangeError', message: expect.stringMatching(/no documents/) })
  })

  it('a render that blows its deadline is killed with CompletionRenderLimitError and the pool recovers', async () => {
    const tight = new CompletionRenderPool({ ...DEFAULT_RENDER_LIMITS, deadlineMs: 1 })
    try {
      const run = tight.render(await request())
      await expect(run).rejects.toBeInstanceOf(CompletionRenderLimitError)
      await expect(run).rejects.toMatchObject({ reason: 'timeout' })
    } finally {
      await tight.close()
    }
    expect((await pool.render(await request())).completedBytes.byteLength).toBeGreaterThan(0)
  })
})
