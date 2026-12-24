import { describe, expect, it } from 'vitest'
import { DRAWING_MAX_HEIGHT, DRAWING_MAX_WIDTH, fitScale, pngSize, writeTokenFromFragment } from './phone-relay'

// Tasks #243/#244: the write token comes only from the QR fragment; received PNGs are size-checked from IHDR.

function png(width: number, height: number, opts: { sig?: number[]; chunk?: string; len?: number } = {}) {
  const b = new Uint8Array(33)
  b.set(opts.sig ?? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const dv = new DataView(b.buffer)
  dv.setUint32(8, opts.len ?? 13)
  b.set([...(opts.chunk ?? 'IHDR')].map((c) => c.charCodeAt(0)), 12)
  dv.setUint32(16, width)
  dv.setUint32(20, height)
  return b
}

describe('pngSize', () => {
  it('reads width and height from IHDR', () => {
    expect(pngSize(png(1200, 400))).toEqual({ width: 1200, height: 400 })
    expect(pngSize(png(DRAWING_MAX_WIDTH, DRAWING_MAX_HEIGHT))).toEqual({ width: DRAWING_MAX_WIDTH, height: DRAWING_MAX_HEIGHT })
  })

  it('rejects oversized, empty and huge dimensions', () => {
    expect(pngSize(png(DRAWING_MAX_WIDTH + 1, 10))).toBeNull()
    expect(pngSize(png(10, DRAWING_MAX_HEIGHT + 1))).toBeNull()
    expect(pngSize(png(0, 10))).toBeNull()
    expect(pngSize(png(0xffffffff, 0xffffffff))).toBeNull()
    expect(pngSize(png(1500, 1000), { width: 2000, height: 1000, pixels: 1_000_000 })).toBeNull()
  })

  it('rejects anything that is not a PNG header', () => {
    expect(pngSize(png(10, 10, { sig: [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0] }))).toBeNull() // JPEG
    expect(pngSize(png(10, 10, { chunk: 'IDAT' }))).toBeNull()
    expect(pngSize(png(10, 10, { len: 12 }))).toBeNull()
    expect(pngSize(png(10, 10).slice(0, 20))).toBeNull()
    expect(pngSize(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
  })
})

describe('fitScale', () => {
  it('keeps small drawings and shrinks large ones inside both limits', () => {
    expect(fitScale(800, 300)).toBe(1)
    expect(fitScale(4000, 500)).toBe(0.5)
    expect(fitScale(1000, 3000)).toBeCloseTo(1 / 3)
    expect(fitScale(2400, 600, 1200)).toBe(0.5)
  })
})

describe('writeTokenFromFragment', () => {
  it('reads w from the fragment and refuses missing or odd values', () => {
    expect(writeTokenFromFragment('#k=abc&w=AbCdEfGhIjKlMnOpQrStUv')).toBe('AbCdEfGhIjKlMnOpQrStUv')
    expect(writeTokenFromFragment('#k=abc')).toBeNull()
    expect(writeTokenFromFragment('#k=abc&w=short')).toBeNull()
    expect(writeTokenFromFragment('#k=abc&w=has spaces in it ok?')).toBeNull()
  })
})
