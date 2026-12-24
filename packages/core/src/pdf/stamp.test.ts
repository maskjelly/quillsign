import { getDocument, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { concatTransformationMatrix, degrees, PDFDocument } from 'pdf-lib'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadFontSet, readFixture, type FixtureName } from '../fonts-node'
import { inkBounds, inkRatio, leftHalfPng, makePng, renderPage, topHalfPng } from '../testing/render'
import { PdfEncryptedError, PdfInvalidError } from './errors'
import type { FontSet } from './fonts'
import { readPdfInfo } from './geometry'
import { stampPdf, type StampItem } from './stamp'

// Stamps are verified by rendering the result with pdf.js (the same engine the web viewer uses) and
// looking at the pixels in display space: position, orientation and clipping for every rotation/CropBox.

type Box = { x: number; y: number; w: number; h: number }
const sub = (b: Box, fx: number, fy: number, fw: number, fh: number): Box => ({ x: b.x + fx * b.w, y: b.y + fy * b.h, w: fw * b.w, h: fh * b.h })
const grow = (b: Box, d: number): Box => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d })

async function inlineFixture(rotation: number, crop?: [number, number, number, number]) {
  const doc = await PDFDocument.create()
  const page = doc.addPage([612, 792])
  page.setRotation(degrees(rotation))
  if (crop) page.setCropBox(...crop)
  return doc.save()
}

/** Pulls the first text run and its display-space matrix (canvas coordinates, y down) from pdf.js. */
async function firstTextRun(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 })
  const pdf = await task.promise
  try {
    const page = await pdf.getPage(1)
    const vp = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    const items = content.items.filter((i): i is typeof i & { str: string; transform: number[] } => 'str' in i && i.str.trim() !== '')
    const stamped = items.at(-1)! // fixtures put their own labels first; stamps are drawn last
    return { str: stamped.str, m: Util.transform(vp.transform, stamped.transform) as number[], all: items.map((i) => i.str) }
  } finally {
    await task.destroy()
  }
}

const SOURCES: [string, () => Promise<Uint8Array>][] = [
  ['simple', () => readFixture('simple')],
  ['rotated-90', () => readFixture('rotated-90')],
  ['rotated-180', () => inlineFixture(180)],
  ['rotated-270', () => readFixture('rotated-270')],
  ['cropbox-offset', () => readFixture('cropbox-offset')],
  ['cropbox + rotate 90', () => inlineFixture(90, [36, 50, 500, 600])],
  ['cropbox + rotate 270', () => inlineFixture(270, [20, 30, 400, 700])],
]

describe('stampPdf renders upright and in place for every rotation and CropBox', () => {
  for (const [name, load] of SOURCES) {
    it(name, async () => {
      const original = await load()
      const [g] = await readPdfInfo(original)
      const cx = g!.width / 2
      const cy = g!.height / 2
      const imageBox: Box = { x: cx - 160, y: cy - 70, w: 120, h: 40 }
      const textBox: Box = { x: cx + 10, y: cy - 70, w: 140, h: 16.8 }
      const checkBox: Box = { x: cx - 160, y: cy + 30, w: 40, h: 40 }
      const out = await stampPdf(original, [
        { kind: 'image', page: 0, ...imageBox, png: leftHalfPng() },
        { kind: 'text', page: 0, ...textBox, text: 'Dana Ruiz', fontSize: 12 },
        { kind: 'check', page: 0, ...checkBox },
      ])
      const r = await renderPage(out)
      expect(r.viewWidth).toBeCloseTo(g!.width, 3)
      expect(r.viewHeight).toBeCloseTo(g!.height, 3)

      // Image: left half inked, right half clear (so it is neither mirrored nor rotated).
      expect(inkRatio(r, sub(imageBox, 0.05, 0.1, 0.4, 0.8))).toBeGreaterThan(0.95)
      expect(inkRatio(r, sub(imageBox, 0.55, 0.1, 0.4, 0.8))).toBeLessThan(0.02)
      const ib = inkBounds(r, grow(imageBox, 20))!
      expect(ib.x).toBeCloseTo(imageBox.x, 0)
      expect(ib.y).toBeCloseTo(imageBox.y, 0)
      expect(ib.h).toBeCloseTo(imageBox.h, 0)

      // Text: all ink inside the field box, and pdf.js reads it left-to-right, upright.
      const tb = inkBounds(r, grow(textBox, 20))!
      expect(tb.x).toBeGreaterThanOrEqual(textBox.x)
      expect(tb.y).toBeGreaterThanOrEqual(textBox.y - 0.5)
      expect(tb.x + tb.w).toBeLessThanOrEqual(textBox.x + textBox.w)
      expect(tb.y + tb.h).toBeLessThanOrEqual(textBox.y + textBox.h + 0.5)
      expect(tb.w).toBeGreaterThan(tb.h * 3)
      const run = await firstTextRun(out)
      expect(run.str).toBe('Dana Ruiz')
      const [a, b, , d] = run.m
      expect(a).toBeGreaterThan(0)
      expect(Math.abs(b!)).toBeLessThan(1e-6)
      expect(d).toBeLessThan(0) // text "up" points up on screen

      // Checkmark: low vertex bottom-left of centre, long stroke rising to the top-right, top-left corner clear.
      expect(inkRatio(r, sub(checkBox, 0.36, 0.66, 0.1, 0.12))).toBeGreaterThan(0.3)
      expect(inkRatio(r, sub(checkBox, 0.76, 0.18, 0.1, 0.1))).toBeGreaterThan(0.3)
      expect(inkRatio(r, sub(checkBox, 0.02, 0.02, 0.25, 0.25))).toBe(0)
      expect(inkRatio(r, sub(checkBox, 0.6, 0.75, 0.38, 0.23))).toBe(0)
    })
  }
})

describe('stampPdf details', () => {
  let fonts: FontSet
  beforeAll(async () => {
    fonts = await loadFontSet()
  })

  it('keeps stamps in place when the original content leaves the CTM changed', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([612, 792])
    page.pushOperators(concatTransformationMatrix(0.5, 0, 0, 0.5, 100, 100)) // no q/Q around it
    const box: Box = { x: 300, y: 300, w: 100, h: 40 }
    const out = await stampPdf(await doc.save(), [{ kind: 'image', page: 0, ...box, png: topHalfPng() }])
    const r = await renderPage(out)
    const ib = inkBounds(r)!
    expect(ib.x).toBeCloseTo(box.x, 0)
    expect(ib.y).toBeCloseTo(box.y, 0)
    expect(ib.w).toBeCloseTo(box.w, 0)
    expect(ib.h).toBeCloseTo(box.h / 2, 0)
  })

  it("fit: 'contain' keeps the aspect ratio and centres the image", async () => {
    const square = makePng(10, 10, () => [0, 0, 0, 255])
    const box: Box = { x: 100, y: 100, w: 200, h: 50 }
    const out = await stampPdf(await inlineFixture(90), [{ kind: 'image', page: 0, ...box, png: square, fit: 'contain' }])
    const ib = inkBounds(await renderPage(out), grow(box, 10))!
    expect(ib.w).toBeCloseTo(50, 0)
    expect(ib.h).toBeCloseTo(50, 0)
    expect(ib.x).toBeCloseTo(175, 0)
  })

  it('shrinks text that would overflow its box', async () => {
    const box: Box = { x: 72, y: 100, w: 80, h: 16.8 }
    const out = await stampPdf(await inlineFixture(0), [
      { kind: 'text', page: 0, ...box, text: 'Alexandra Okonkwo-Smith', fontSize: 12 },
    ])
    const tb = inkBounds(await renderPage(out), grow(box, 40))!
    expect(tb.x + tb.w).toBeLessThanOrEqual(box.x + box.w)
  })

  it('folds line breaks into spaces and skips empty text', async () => {
    const out = await stampPdf(await inlineFixture(0), [
      { kind: 'text', page: 0, x: 72, y: 100, w: 300, h: 16.8, text: 'Line one\nline two', fontSize: 12 },
      { kind: 'text', page: 0, x: 72, y: 200, w: 300, h: 16.8, text: '   ', fontSize: 12 },
    ])
    expect((await firstTextRun(out)).all.join('')).toBe('Line one line two')
  })

  it('stamps Greek, Cyrillic and Vietnamese with the embedded Noto Sans subset', async () => {
    const text = 'Ελένη Παπαδοπούλου · Иван Петров · Nguyễn Thị Ánh'
    const warnings: string[] = []
    const box: Box = { x: 40, y: 200, w: 520, h: 22 }
    const out = await stampPdf(await readFixture('rotated-90'), [{ kind: 'text', page: 0, ...box, text, fontSize: 14 }], {
      fonts,
      onWarning: (m) => warnings.push(m),
    })
    expect(warnings).toEqual([])
    const run = await firstTextRun(out)
    expect(run.str).toBe(text)
    expect(run.m[0]).toBeGreaterThan(0)
    const tb = inkBounds(await renderPage(out), grow(box, 20))!
    expect(tb.y).toBeGreaterThanOrEqual(box.y - 0.5)
    expect(tb.y + tb.h).toBeLessThanOrEqual(box.y + box.h + 0.5)
    // Embedded as a subset, not the whole 600 KB font.
    expect(out.byteLength).toBeLessThan(120_000)
  })

  it('warns instead of failing for characters no supplied font covers', async () => {
    const warnings: string[] = []
    const out = await stampPdf(await inlineFixture(0), [{ kind: 'text', page: 0, x: 72, y: 100, w: 300, h: 20, text: 'Li 李小龍', fontSize: 12 }], {
      fonts,
      onWarning: (m) => warnings.push(m),
    })
    expect(warnings.join(' ')).toMatch(/not covered/)
    expect((await PDFDocument.load(out)).getPageCount()).toBe(1)
  })

  it('without unicode fonts drops what Helvetica cannot encode and warns', async () => {
    const warnings: string[] = []
    const out = await stampPdf(await inlineFixture(0), [{ kind: 'text', page: 0, x: 72, y: 100, w: 300, h: 20, text: 'Ivan Иван', fontSize: 12 }], {
      onWarning: (m) => warnings.push(m),
    })
    expect(warnings.length).toBe(1)
    expect((await firstTextRun(out)).str.trim()).toBe('Ivan')
  })

  it('stamps the right page of a multi-page document', async () => {
    const original = await readFixture('multi-page')
    const box: Box = { x: 200, y: 400, w: 60, h: 60 }
    const out = await stampPdf(original, [{ kind: 'check', page: 1, ...box }])
    expect(inkRatio(await renderPage(out, 1), box)).toBeGreaterThan(0.05)
    expect(inkRatio(await renderPage(out, 0), box)).toBe(0)
    expect((await PDFDocument.load(out)).getPageCount()).toBe(3)
  })

  it('rejects pages that do not exist and invalid boxes', async () => {
    const pdf = await inlineFixture(0)
    await expect(stampPdf(pdf, [{ kind: 'check', page: 3, x: 0, y: 0, w: 10, h: 10 }])).rejects.toThrow(RangeError)
    await expect(stampPdf(pdf, [{ kind: 'check', page: 0, x: Number.NaN, y: 0, w: 10, h: 10 }])).rejects.toThrow(RangeError)
    await expect(stampPdf(pdf, [{ kind: 'check', page: 0, x: 0, y: 0, w: 0, h: 10 }])).rejects.toThrow(RangeError)
  })

  it('reports unreadable input as PdfInvalidError and encrypted input as PdfEncryptedError', async () => {
    await expect(stampPdf(new TextEncoder().encode('not a pdf'), [])).rejects.toBeInstanceOf(PdfInvalidError)
    await expect(stampPdf(await readFixture('encrypted'), [])).rejects.toBeInstanceOf(PdfEncryptedError)
  })

  it('reuses one embedded image for repeated marks', async () => {
    const png = leftHalfPng()
    const items: StampItem[] = [0, 1, 2].map((i) => ({ kind: 'image', page: 0, x: 50, y: 50 + i * 60, w: 100, h: 40, png }))
    const once = await stampPdf(await inlineFixture(0), items.slice(0, 1))
    const thrice = await stampPdf(await inlineFixture(0), items)
    expect(thrice.byteLength - once.byteLength).toBeLessThan(400)
  })

  it.each<FixtureName>(['simple', 'rotated-90', 'rotated-270', 'cropbox-offset', 'multi-page'])('fixture %s is readable', async (name) => {
    const info = await readPdfInfo(await readFixture(name))
    expect(info.length).toBeGreaterThan(0)
  })
})
