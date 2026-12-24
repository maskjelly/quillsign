// Test-only: a fillable "acknowledgment" page whose text fields have opaque backgrounds, like the founder's
// bug report (#fix-acroform). Widgets render above page content, so stamps under them used to disappear.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString, rgb, StandardFonts } from 'pdf-lib'

/** Display-space boxes (points, y down) of the fixture's fields on its 612x792 page. */
export const ACROFORM_BOXES = {
  name: { x: 72, y: 172, w: 468, h: 40 },
  signature: { x: 72, y: 262, w: 300, h: 40 },
  date: { x: 400, y: 262, w: 140, h: 40 },
} as const

export async function acroFormFixture(opts: { prefilledName?: string; link?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([612, 792])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.drawText('Employee Acknowledgment', { x: 72, y: 720, size: 20, font })
  page.drawText('Employee full name', { x: 72, y: 792 - 166, size: 10, font })
  page.drawText('Employee signature', { x: 72, y: 792 - 256, size: 10, font })
  page.drawText('Date', { x: 400, y: 792 - 256, size: 10, font })
  const form = doc.getForm()
  const bg = rgb(0.91, 0.93, 0.97) // opaque light blue, like typical fillable forms
  for (const [name, b] of Object.entries(ACROFORM_BOXES)) {
    const f = form.createTextField(name)
    if (name === 'name' && opts.prefilledName) f.setText(opts.prefilledName)
    f.addToPage(page, { x: b.x, y: 792 - b.y - b.h, width: b.w, height: b.h, backgroundColor: bg, borderWidth: 0, font })
  }
  if (opts.link) {
    const link = doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [72, 60, 200, 80], Border: [0, 0, 0],
      A: { S: 'URI', URI: PDFString.of('https://example.com') },
    })
    const annots = page.node.Annots()!
    annots.push(doc.context.register(link))
    page.node.set(PDFName.of('Annots'), annots)
  }
  return doc.save()
}

/** Widgets left on any page plus whether the catalog still has an AcroForm (for tests outside core). */
export async function inspectForm(bytes: Uint8Array): Promise<{ widgets: number; acroForm: boolean }> {
  const doc = await PDFDocument.load(bytes)
  let widgets = 0
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i)
      if (a instanceof PDFDict && a.get(PDFName.of('Subtype')) === PDFName.of('Widget')) widgets++
    }
  }
  return { widgets, acroForm: doc.catalog.get(PDFName.of('AcroForm')) !== undefined }
}
