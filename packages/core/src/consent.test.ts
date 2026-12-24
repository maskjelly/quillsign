import { describe, expect, it } from 'vitest'
import { CONSENT_DISCLOSURE, CONSENT_DISCLOSURES, getDisclosure, renderDisclosure } from './consent'
import { sha256Hex } from './hash'
import { checkMarkPng, decodePngDataUrl, encodePngDataUrl, InvalidPngError, pngSize } from './png'
import { makePng } from './testing/render'

describe('consent disclosure', () => {
  it('every published version hashes to its recorded sha256 (never edit a published text)', async () => {
    for (const d of Object.values(CONSENT_DISCLOSURES)) expect(await sha256Hex(d.bodyMarkdown), d.version).toBe(d.sha256)
  })

  it('current version is 2026-12-v1 and covers the ESIGN §101(c) points', () => {
    expect(CONSENT_DISCLOSURE.version).toBe('2026-12-v1')
    const body = CONSENT_DISCLOSURE.bodyMarkdown
    for (const phrase of ['paper copy', 'withdraw your consent', 'Decline to sign', 'update your email', 'web browser', 'only the documents in this request']) {
      expect(body).toContain(phrase)
    }
  })

  it('getDisclosure only knows published versions', () => {
    expect(getDisclosure('2026-12-v1')).toBe(CONSENT_DISCLOSURE)
    expect(getDisclosure('1999-v0')).toBeNull()
    expect(getDisclosure('toString')).toBeNull()
  })

  it('renderDisclosure fills every placeholder', () => {
    const text = renderDisclosure(CONSENT_DISCLOSURE, { senderName: 'Alex Rivera', senderEmail: 'alex@x.test' })
    expect(text).not.toMatch(/\{sender/)
    expect(text.startsWith('Alex Rivera has asked you')).toBe(true)
    expect(text).toContain('contacting them at alex@x.test')
  })
})

describe('png helpers', () => {
  const bytes = makePng(300, 90, () => [0, 0, 0, 255])
  it('round-trips data URLs and reads IHDR size', () => {
    const url = encodePngDataUrl(bytes)
    expect(decodePngDataUrl(url)).toEqual(bytes)
    expect(pngSize(bytes)).toEqual({ width: 300, height: 90 })
    expect(checkMarkPng(url)).toBeNull()
  })
  it('rejects non-PNG input', () => {
    expect(() => decodePngDataUrl('data:image/png;base64,%%%')).toThrow(InvalidPngError)
    expect(() => decodePngDataUrl('data:image/png;base64,' + btoa('GIF89a....'))).toThrow(InvalidPngError)
    expect(() => pngSize(new Uint8Array(10))).toThrow(InvalidPngError)
    expect(checkMarkPng('data:image/png;base64,' + 'A'.repeat(2_000_000))).toMatch(/1 MB/)
    expect(checkMarkPng(encodePngDataUrl(makePng(10, 1001, () => [0, 0, 0, 0])))).toMatch(/2000×1000/)
  })
})
