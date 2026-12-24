import { crc32, inflateSync } from 'node:zlib'
import { decodePngDataUrl, MAX_MARK_BYTES, MAX_MARK_HEIGHT, MAX_MARK_WIDTH } from '@quillsign/core/png'
import { PDFDocument } from 'pdf-lib'

// Adopted-mark decoding (tasks #68/#86). The PNG header check in core is not enough: a damaged image with
// plausible dimensions would be recorded as signed and then fail in the stamper on every completion attempt.
// Before a signature is committed we fully decode the image here, with bounded memory, and then embed it
// with pdf-lib exactly as the stamper will. Anything that fails is a field validation error, so the signer
// can adopt a new mark and submit again.

export class UnreadableMarkError extends Error {
  override name = 'UnreadableMarkError'
}

export interface DecodedMark { png: Uint8Array; width: number; height: number }

const fail = (message: string): never => {
  throw new UnreadableMarkError(message)
}

/** Valid bit depths per PNG colour type (PNG spec §11.2.2). */
const BIT_DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] }
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
/** Adam7 passes: [xStart, yStart, xStep, yStep]. */
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const

/** [width, height] of every non-empty sub-image in the scanline stream. */
function subImages(width: number, height: number, interlaced: boolean): [number, number][] {
  if (!interlaced) return [[width, height]]
  const out: [number, number][] = []
  for (const [x0, y0, dx, dy] of ADAM7) {
    const w = Math.ceil((width - x0) / dx)
    const h = Math.ceil((height - y0) / dy)
    if (w > 0 && h > 0) out.push([w, h])
  }
  return out
}

/**
 * Structural decode of a PNG: every chunk length and CRC, IHDR fields, chunk order, and the complete zlib
 * stream inflated to exactly the size the header implies with valid scanline filter bytes.
 * Throws UnreadableMarkError. Memory is bounded by MAX_MARK_* (≤ 16 MB of raw scanlines).
 */
export function decodePngStrict(png: Uint8Array): { width: number; height: number } {
  if (png.byteLength > MAX_MARK_BYTES) fail('The image must be at most 1 MB.')
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let pos = 8
  let ihdr: { width: number; height: number; depth: number; type: number; interlaced: boolean } | null = null
  let sawPlte = false
  let sawIend = false
  let idatState: 'before' | 'in' | 'after' = 'before'
  const idat: Uint8Array[] = []

  while (pos < png.byteLength) {
    if (sawIend) fail('The image has data after its end.')
    if (pos + 12 > png.byteLength) fail('The image is truncated.')
    const length = view.getUint32(pos)
    const end = pos + 12 + length
    if (length > 0x7fffffff || end > png.byteLength) fail('The image is truncated.')
    const typeAndData = png.subarray(pos + 4, pos + 8 + length)
    if ((crc32(typeAndData) >>> 0) !== view.getUint32(pos + 8 + length)) fail('The image is damaged (checksum mismatch).')
    const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8))
    const data = png.subarray(pos + 8, pos + 8 + length)
    pos = end

    if (!ihdr && type !== 'IHDR') fail('The image header is missing.')
    if (idatState === 'in' && type !== 'IDAT') idatState = 'after'
    switch (type) {
      case 'IHDR': {
        if (ihdr || length !== 13) fail('The image header is not valid.')
        const d = new DataView(data.buffer, data.byteOffset, 13)
        const width = d.getUint32(0)
        const height = d.getUint32(4)
        const [depth, colourType, compression, filter, interlace] = [data[8]!, data[9]!, data[10]!, data[11]!, data[12]!]
        if (width === 0 || height === 0) fail('The image has no pixels.')
        if (width > MAX_MARK_WIDTH || height > MAX_MARK_HEIGHT) fail(`The image must be at most ${MAX_MARK_WIDTH}×${MAX_MARK_HEIGHT} pixels.`)
        if (!BIT_DEPTHS[colourType]?.includes(depth)) fail('The image uses an unsupported colour format.')
        if (compression !== 0 || filter !== 0 || interlace > 1) fail('The image header is not valid.')
        ihdr = { width, height, depth, type: colourType, interlaced: interlace === 1 }
        break
      }
      case 'PLTE':
        if (sawPlte || idatState !== 'before' || length === 0 || length % 3 !== 0) fail('The image palette is not valid.')
        sawPlte = true
        break
      case 'IDAT':
        if (idatState === 'after') fail('The image data is split up.')
        idatState = 'in'
        idat.push(data)
        break
      case 'IEND':
        sawIend = true
        break
      case 'acTL':
      case 'fcTL':
      case 'fdAT':
        fail('Animated images are not supported.')
        break
      default:
        // Unknown critical chunks (upper-case first letter) cannot be safely ignored.
        if (type.charCodeAt(0) < 0x61) fail('The image uses an unsupported feature.')
    }
  }
  if (!ihdr || !sawIend) fail('The image is truncated.')
  const h = ihdr!
  if (h.type === 3 && !sawPlte) fail('The image palette is missing.')
  if (idat.length === 0) fail('The image has no pixel data.')

  const bitsPerPixel = CHANNELS[h.type]! * h.depth
  const passes = subImages(h.width, h.height, h.interlaced)
  const expected = passes.reduce((sum, [w, rows]) => sum + rows * (1 + Math.ceil((w * bitsPerPixel) / 8)), 0)
  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 })
  } catch {
    return fail('The image data is damaged.')
  }
  if (raw.byteLength !== expected) fail('The image data does not match its size.')
  let offset = 0
  for (const [w, rows] of passes) {
    const stride = 1 + Math.ceil((w * bitsPerPixel) / 8)
    for (let y = 0; y < rows; y++, offset += stride) if (raw[offset]! > 4) fail('The image data is damaged.')
  }
  return { width: h.width, height: h.height }
}

/**
 * Decode an adopted mark's data URL completely and prove the stamper can embed it.
 * Throws UnreadableMarkError with a signer-facing message.
 */
export async function decodeMark(dataUrl: string): Promise<DecodedMark> {
  let png: Uint8Array
  try {
    png = decodePngDataUrl(dataUrl)
  } catch {
    return fail('The adopted mark must be a PNG image.')
  }
  const size = decodePngStrict(png)
  try {
    // Same decoder as packages/core/src/pdf/stamp.ts (pdf-lib decodes eagerly in embedPng).
    const probe = await PDFDocument.create()
    const image = await probe.embedPng(png)
    if (image.width !== size.width || image.height !== size.height) fail('The image could not be read.')
  } catch (err) {
    if (err instanceof UnreadableMarkError) throw err
    fail('The image could not be read.')
  }
  return { png, ...size }
}
