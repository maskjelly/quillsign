/** Crop a canvas to the bounding box of its non-transparent pixels. */
export function trimCanvas(src: HTMLCanvasElement, pad = 8): HTMLCanvasElement | null {
  const ctx = src.getContext('2d')!
  const { width, height } = src
  const data = ctx.getImageData(0, 0, width, height).data
  let minX = width, minY = height, maxX = -1, maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3]! > 10) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (maxX < 0) return null
  minX = Math.max(0, minX - pad)
  minY = Math.max(0, minY - pad)
  maxX = Math.min(width - 1, maxX + pad)
  maxY = Math.min(height - 1, maxY + pad)
  const out = document.createElement('canvas')
  out.width = maxX - minX + 1
  out.height = maxY - minY + 1
  out.getContext('2d')!.drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height)
  return out
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read that image'))
    img.src = src
  })
}

/**
 * Turn a photo/scan of a signature on paper into ink on a transparent
 * background. `strength` 0..1: higher removes more of the background.
 */
export function removeBackground(img: HTMLImageElement, strength: number, ink?: string) {
  const max = 1400
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * k)
  c.height = Math.round(img.naturalHeight * k)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, c.width, c.height)
  const id = ctx.getImageData(0, 0, c.width, c.height)
  const d = id.data

  // Estimate paper brightness from the brightest pixels so shadows/greyish paper work too.
  const hist = new Uint32Array(256)
  for (let i = 0; i < d.length; i += 4) hist[lum(d[i]!, d[i + 1]!, d[i + 2]!) | 0]!++
  let acc = 0, paper = 255
  const total = d.length / 4
  for (let v = 255; v >= 0; v--) {
    acc += hist[v]!
    if (acc > total * 0.5) { paper = v; break }
  }
  const hi = paper - 8 - strength * 40 // fully transparent above this
  const lo = Math.max(0, hi - 70) // fully opaque below this
  const inkRgb = ink ? hexToRgb(ink) : null

  for (let i = 0; i < d.length; i += 4) {
    const l = lum(d[i]!, d[i + 1]!, d[i + 2]!)
    const a = l >= hi ? 0 : l <= lo ? 1 : (hi - l) / (hi - lo)
    d[i + 3] = Math.round(a * d[i + 3]!)
    if (inkRgb) {
      d[i] = inkRgb[0]; d[i + 1] = inkRgb[1]; d[i + 2] = inkRgb[2]
    }
  }
  ctx.putImageData(id, 0, 0)
  return c
}

function lum(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function dataUrlToBytes(dataUrl: string) {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** A checkmark as a PNG, for embedding. */
export function checkmarkPng(size = 96) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  ctx.strokeStyle = '#111'
  ctx.lineWidth = size * 0.13
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(size * 0.18, size * 0.54)
  ctx.lineTo(size * 0.41, size * 0.76)
  ctx.lineTo(size * 0.84, size * 0.24)
  ctx.stroke()
  return c.toDataURL('image/png')
}
