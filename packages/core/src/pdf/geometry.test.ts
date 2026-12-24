import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { degrees, PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { displayToPdf, readPdfInfo } from './geometry'

// displayToPdf must reproduce pdf.js PageViewport.convertToPdfPoint (decision arch:pdf).
async function fixture(rotation: number, crop?: [number, number, number, number]) {
  const doc = await PDFDocument.create()
  const page = doc.addPage([612, 792])
  page.setRotation(degrees(rotation))
  if (crop) page.setCropBox(...crop)
  return doc.save()
}

const CASES: [string, number, [number, number, number, number] | undefined][] = [
  ['plain', 0, undefined],
  ['rotate 90', 90, undefined],
  ['rotate 180', 180, undefined],
  ['rotate 270', 270, undefined],
  ['cropbox offset', 0, [36, 50, 500, 600]],
  ['cropbox offset + rotate 90', 90, [36, 50, 500, 600]],
  ['cropbox offset + rotate 270', 270, [20, 30, 400, 700]],
]

describe('displayToPdf', () => {
  for (const [name, rotation, crop] of CASES) {
    it(`matches pdf.js for ${name}`, async () => {
      const bytes = await fixture(rotation, crop)
      const [info] = await readPdfInfo(bytes)
      const task = getDocument({ data: bytes.slice() })
      const pdf = await task.promise
      const vp = (await pdf.getPage(1)).getViewport({ scale: 1 })
      expect(info!.width).toBeCloseTo(vp.width, 6)
      expect(info!.height).toBeCloseTo(vp.height, 6)
      expect(info!.rotation).toBe(vp.rotation)
      for (const [x, y] of [[0, 0], [10, 20], [vp.width, vp.height], [123.4, 456.7]] as const) {
        const [px, py] = vp.convertToPdfPoint(x, y) as [number, number]
        const mine = displayToPdf(info!, x, y)
        expect(mine.x).toBeCloseTo(px, 6)
        expect(mine.y).toBeCloseTo(py, 6)
      }
      await task.destroy()
    })
  }
})
