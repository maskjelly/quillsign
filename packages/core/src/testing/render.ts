// Test-only helpers (Node): render PDF pages with pdf.js to RGBA pixels and build tiny PNGs.
// Excluded from the browser typecheck (tsconfig.json) and never exported from the package entry.
import { createRequire } from 'node:module'
import path from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const require = createRequire(import.meta.url)
const standardFontDataUrl = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + path.sep

export interface Rendered {
  /** Pixel size of the bitmap. */
  width: number
  height: number
  scale: number
  data: Uint8ClampedArray
  /** Display-space size at scale 1 (points). */
  viewWidth: number
  viewHeight: number
}

export async function renderPage(bytes: Uint8Array, pageIndex = 0, scale = 2): Promise<Rendered> {
  return (await render(bytes, pageIndex, scale)).rendered
}

/** Render a page to PNG bytes (for previews / screenshots). */
export async function renderPagePng(bytes: Uint8Array, pageIndex = 0, scale = 2): Promise<Uint8Array> {
  return (await render(bytes, pageIndex, scale)).png()
}

async function render(bytes: Uint8Array, pageIndex: number, scale: number) {
  const task = getDocument({ data: bytes.slice(), standardFontDataUrl, verbosity: 0 })
  const pdf = await task.promise
  try {
    const page = await pdf.getPage(pageIndex + 1)
    const vp1 = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale })
    const width = Math.ceil(viewport.width)
    const height = Math.ceil(viewport.height)
    const factory = (pdf as unknown as { canvasFactory: { create(w: number, h: number): { canvas: unknown; context: CanvasLike } } }).canvasFactory
    const { canvas, context } = factory.create(width, height)
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    await page.render({ canvas: canvas as never, canvasContext: context as never, viewport }).promise
    const data = context.getImageData(0, 0, width, height).data
    const rendered: Rendered = { width, height, scale, data, viewWidth: vp1.width, viewHeight: vp1.height }
    return { rendered, png: () => new Uint8Array((canvas as { toBuffer(mime: 'image/png'): Uint8Array }).toBuffer('image/png')) }
  } finally {
    await task.destroy()
  }
}

interface CanvasLike {
  fillStyle: string
  fillRect(x: number, y: number, w: number, h: number): void
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray }
}

/** Fraction (0..1) of "ink" pixels (luma < threshold) inside a display-space box (points). */
export function inkRatio(r: Rendered, box: { x: number; y: number; w: number; h: number }, threshold = 160): number {
  const x0 = Math.max(0, Math.floor(box.x * r.scale))
  const y0 = Math.max(0, Math.floor(box.y * r.scale))
  const x1 = Math.min(r.width, Math.ceil((box.x + box.w) * r.scale))
  const y1 = Math.min(r.height, Math.ceil((box.y + box.h) * r.scale))
  let ink = 0
  let total = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * r.width + x) * 4
      const luma = 0.299 * r.data[i]! + 0.587 * r.data[i + 1]! + 0.114 * r.data[i + 2]!
      if (luma < threshold) ink++
      total++
    }
  }
  return total ? ink / total : 0
}

/** Bounding box (display points) of ink pixels, or null when the page is blank in that region. */
export function inkBounds(r: Rendered, region?: { x: number; y: number; w: number; h: number }, threshold = 160) {
  const reg = region ?? { x: 0, y: 0, w: r.viewWidth, h: r.viewHeight }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const x0 = Math.max(0, Math.floor(reg.x * r.scale)), y0 = Math.max(0, Math.floor(reg.y * r.scale))
  const x1 = Math.min(r.width, Math.ceil((reg.x + reg.w) * r.scale)), y1 = Math.min(r.height, Math.ceil((reg.y + reg.h) * r.scale))
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * r.width + x) * 4
      const luma = 0.299 * r.data[i]! + 0.587 * r.data[i + 1]! + 0.114 * r.data[i + 2]!
      if (luma < threshold) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y)
      }
    }
  }
  if (minX === Infinity) return null
  return { x: minX / r.scale, y: minY / r.scale, w: (maxX - minX + 1) / r.scale, h: (maxY - minY + 1) / r.scale }
}

/** Encode an RGBA PNG (8-bit). `pixel(x, y)` returns [r, g, b, a]. */
export function makePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4)
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, data.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(data, 8)
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  const dv = new DataView(ihdr.buffer)
  dv.setUint32(0, width)
  dv.setUint32(4, height)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array()),
  ]
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { png.set(p, o); o += p.length }
  return png
}

/** A PNG whose left half is black and right half transparent: shows orientation after stamping. */
export function leftHalfPng(width = 40, height = 20): Uint8Array {
  return makePng(width, height, (x) => (x < width / 2 ? [0, 0, 0, 255] : [0, 0, 0, 0]))
}

/** A PNG whose top half is black and bottom half transparent. */
export function topHalfPng(width = 40, height = 20): Uint8Array {
  return makePng(width, height, (_x, y) => (y < height / 2 ? [0, 0, 0, 255] : [0, 0, 0, 0]))
}
