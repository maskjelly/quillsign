// Regenerates packages/core/test-fixtures/*.pdf (except encrypted.pdf, see test-fixtures/README.md).
// Run from packages/core: node scripts/make-fixtures.ts
import { writeFile } from 'node:fs/promises'
import { PDFDocument, StandardFonts, degrees, rgb, type PDFPage } from 'pdf-lib'

const FIXED_DATE = new Date('2026-12-24T00:00:00.000Z')
const out = (name: string) => new URL(`../test-fixtures/${name}.pdf`, import.meta.url)

async function create(title: string) {
  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setProducer('Quillsign test fixtures')
  doc.setCreator('Quillsign test fixtures')
  doc.setCreationDate(FIXED_DATE)
  doc.setModificationDate(FIXED_DATE)
  return doc
}

async function decorate(doc: PDFDocument, page: PDFPage, label: string) {
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const { width, height } = page.getSize()
  page.drawRectangle({ x: 20, y: 20, width: width - 40, height: height - 40, borderColor: rgb(0.8, 0.8, 0.8), borderWidth: 1 })
  page.drawText(label, { x: 40, y: height - 60, size: 18, font, color: rgb(0.2, 0.2, 0.2) })
  page.drawText('Quillsign test fixture. Not a real document.', { x: 40, y: height - 84, size: 10, font, color: rgb(0.4, 0.4, 0.4) })
}

async function save(name: string, doc: PDFDocument) {
  await writeFile(out(name), await doc.save({ useObjectStreams: false }))
  console.log(`wrote ${name}.pdf`)
}

const LETTER: [number, number] = [612, 792]
const A4: [number, number] = [595.28, 841.89]

{
  const doc = await create('Simple')
  await decorate(doc, doc.addPage(LETTER), 'Simple, Letter portrait')
  await save('simple', doc)
}
for (const rot of [90, 270]) {
  const doc = await create(`Rotated ${rot}`)
  const page = doc.addPage(LETTER)
  await decorate(doc, page, `Page with /Rotate ${rot}`)
  page.setRotation(degrees(rot))
  await save(`rotated-${rot}`, doc)
}
{
  const doc = await create('CropBox offset')
  const page = doc.addPage(LETTER)
  await decorate(doc, page, 'CropBox offset (36, 50, 500 x 600)')
  page.setCropBox(36, 50, 500, 600)
  await save('cropbox-offset', doc)
}
{
  const doc = await create('Multi-page')
  await decorate(doc, doc.addPage(LETTER), 'Page 1 of 3, Letter')
  await decorate(doc, doc.addPage(A4), 'Page 2 of 3, A4')
  await decorate(doc, doc.addPage([792, 612]), 'Page 3 of 3, Letter landscape')
  await save('multi-page', doc)
}
