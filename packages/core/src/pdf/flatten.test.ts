import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { ACROFORM_BOXES, acroFormFixture } from '../testing/acroform-fixture'
import { inkRatio, makePng, renderPage, renderPagePng } from '../testing/render'
import { hasWidgets, loadFlattened } from './flatten'
import { stampDocument, stampPdf, type StampItem } from './stamp'

// Fillable PDFs: widget annotations render above page content, so a field with an opaque background
// hid any signature/text stamped under it (founder report). Flattening first puts the stamps on top.

/** A solid dark "signature" stroke filling the box. */
const ink = makePng(60, 12, () => [20, 30, 120, 255])
const sigBox = ACROFORM_BOXES.signature
const items: StampItem[] = [
  { kind: 'image', page: 0, x: sigBox.x + 10, y: sigBox.y + 5, w: 200, h: 30, png: ink },
  { kind: 'text', page: 0, ...ACROFORM_BOXES.date, text: '25 December 2026', fontSize: 14 },
]
const inner = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + 12, y: b.y + 8, w: 180, h: 24 })

async function annotationSubtypes(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 })
  const page = await (await task.promise).getPage(1)
  const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ')
  const subtypes = ((await page.getAnnotations()) as { subtype: string }[]).map((a) => a.subtype)
  await task.destroy()
  return { text, subtypes }
}

function savePreview(name: string, png: Uint8Array) {
  const dir = process.env.QS_RENDER_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, name), png)
}

describe('loadFlattened (fillable PDFs)', () => {
  it('reproduces the bug: without flattening, opaque field widgets cover the stamps', async () => {
    const src = await acroFormFixture({ prefilledName: 'Aryan Singh' })
    const before = await stampPdf(src, items)
    savePreview('acroform-before.png', await renderPagePng(before, 0, 2))
    expect(inkRatio(await renderPage(before, 0, 2), inner(sigBox))).toBeLessThan(0.05)
  })

  it('burns widgets into the page so signatures and text stamped over fields are visible', async () => {
    const src = await acroFormFixture({ prefilledName: 'Aryan Singh', link: true })
    const { doc, outcome } = await loadFlattened(src)
    expect(outcome).toBe('flattened')
    await stampDocument(doc, items)
    const after = await doc.save()
    savePreview('acroform-after.png', await renderPagePng(after, 0, 2))

    const out = await PDFDocument.load(after)
    expect(out.getForm().getFields()).toHaveLength(0)
    expect(hasWidgets(out)).toBe(false)
    const { text, subtypes } = await annotationSubtypes(after)
    expect(subtypes).toEqual(['Link']) // links survive, widgets are gone
    expect(text).toContain('Aryan Singh') // pre-filled form value kept as static text
    expect(text).toContain('25 December 2026')

    const r = await renderPage(after, 0, 2)
    expect(inkRatio(r, inner(sigBox))).toBeGreaterThan(0.9) // signature pixels are on top of the field
    expect(inkRatio(r, { x: ACROFORM_BOXES.date.x + 4, y: ACROFORM_BOXES.date.y + 4, w: 120, h: 32 }, 120)).toBeGreaterThan(0.02)
  })

  it('returns the document untouched when there is no form', async () => {
    const plain = await PDFDocument.create()
    plain.addPage()
    expect((await loadFlattened(await plain.save())).outcome).toBe('none')
  })

  /** A widget the field tree cannot flatten: CJK value (no bundled font covers it) and no appearance. */
  async function brokenForm() {
    const loaded = await PDFDocument.load(await acroFormFixture())
    const field = loaded.getForm().getTextField('name')
    field.acroField.dict.set(PDFName.of('V'), PDFHexString.fromText('山田太郎'))
    for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of('AP'))
    return loaded.save({ updateFieldAppearances: false })
  }

  it('strict mode refuses a form it cannot draw faithfully', async () => {
    await expect(loadFlattened(await brokenForm(), { mode: 'strict' })).rejects.toThrow(/fallback/)
  })

  it('lenient mode (Quick Sign) still removes every widget and keeps the drawable appearances', async () => {
    const warnings: string[] = []
    const { doc, outcome } = await loadFlattened(await brokenForm(), { mode: 'lenient', onWarning: (m) => warnings.push(m) })
    expect(outcome).toBe('lenient')
    expect(warnings.at(-1)).toMatch(/burning existing widget appearances/)
    await stampDocument(doc, items)
    const out = await doc.save()
    expect(hasWidgets(await PDFDocument.load(out))).toBe(false)
    expect(inkRatio(await renderPage(out, 0, 2), inner(sigBox))).toBeGreaterThan(0.9)
  })
})
