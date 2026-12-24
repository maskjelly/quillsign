import { sha256Hex } from '@quillsign/core/hash'

/**
 * Read a File on this device with progress, then SHA-256 it (Web Crypto). Nothing leaves the browser.
 * onRead(loaded) is called at most every ~60ms while reading, and once with the full size at the end.
 */
export async function readFileBytes(file: File, onRead: (loaded: number) => void, isCancelled: () => boolean): Promise<Uint8Array | null> {
  if (typeof file.stream !== 'function') {
    const bytes = new Uint8Array(await file.arrayBuffer())
    onRead(bytes.length)
    return bytes
  }
  const out = new Uint8Array(file.size)
  const reader = file.stream().getReader()
  let offset = 0
  let last = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (isCancelled()) {
      void reader.cancel()
      return null
    }
    if (done) break
    // A file that grew while being read: keep what fits; the size we report is what we hashed.
    const chunk = value.subarray(0, Math.max(0, out.length - offset))
    out.set(chunk, offset)
    offset += chunk.length
    const now = performance.now()
    if (now - last > 60) {
      last = now
      onRead(offset)
    }
  }
  onRead(offset)
  return offset === out.length ? out : out.subarray(0, offset)
}

export const fingerprint = (bytes: Uint8Array) => sha256Hex(bytes)

/** "2.4 MB", "820 KB", "512 bytes" (base 1000, like the OS file browsers). */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} ${n === 1 ? 'byte' : 'bytes'}`
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`
  const mb = n / 1_000_000
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}
