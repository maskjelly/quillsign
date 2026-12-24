// PNG data-URL helpers for adopted signature marks (docs/ARCHITECTURE.md §11 AdoptedMark, §14:
// "decode header, check magic + IHDR dims, ≤ 1 MB"). DOM-free; shared by server validation and web.

export const MAX_MARK_BYTES = 1024 * 1024
export const MAX_MARK_WIDTH = 2000
export const MAX_MARK_HEIGHT = 1000

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const DATA_URL_PREFIX = 'data:image/png;base64,'

export class InvalidPngError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidPngError'
  }
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_MAGIC.every((b, i) => bytes[i] === b)
}

/** Width and height from the IHDR chunk. Throws InvalidPngError when the header is not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  // Signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4).
  if (!isPng(bytes) || bytes.length < 24) throw new InvalidPngError('Not a PNG image.')
  const tag = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!)
  if (tag !== 'IHDR') throw new InvalidPngError('PNG header is missing.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (width === 0 || height === 0) throw new InvalidPngError('PNG has no pixels.')
  return { width, height }
}

/** Decode `data:image/png;base64,…` to bytes. Throws InvalidPngError for any other shape. */
export function decodePngDataUrl(dataUrl: string): Uint8Array {
  if (!dataUrl.startsWith(DATA_URL_PREFIX)) throw new InvalidPngError('Expected a data:image/png;base64 URL.')
  const b64 = dataUrl.slice(DATA_URL_PREFIX.length)
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 === 1) throw new InvalidPngError('The image data is not valid base64.')
  let bin: string
  try {
    bin = atob(b64)
  } catch {
    throw new InvalidPngError('The image data is not valid base64.')
  }
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  if (!isPng(bytes)) throw new InvalidPngError('The image is not a PNG.')
  return bytes
}

export function encodePngDataUrl(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return DATA_URL_PREFIX + btoa(bin)
}

/** Problem with an adopted mark, or null when it is acceptable (PNG, ≤ 1 MB, ≤ 2000×1000 px). */
export function checkMarkPng(dataUrl: string): string | null {
  // base64 inflates by 4/3; reject huge strings before decoding them.
  if (dataUrl.length > DATA_URL_PREFIX.length + Math.ceil((MAX_MARK_BYTES * 4) / 3) + 4) return 'The image must be at most 1 MB.'
  try {
    const bytes = decodePngDataUrl(dataUrl)
    if (bytes.length > MAX_MARK_BYTES) return 'The image must be at most 1 MB.'
    const { width, height } = pngSize(bytes)
    if (width > MAX_MARK_WIDTH || height > MAX_MARK_HEIGHT) return `The image must be at most ${MAX_MARK_WIDTH}×${MAX_MARK_HEIGHT} pixels.`
    return null
  } catch (err) {
    return err instanceof Error ? err.message : 'Invalid image.'
  }
}
