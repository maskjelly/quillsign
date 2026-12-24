// Writes a sample certificate (PDF + PNG per page) for visual review.
// Run from packages/core: node scripts/preview-certificate.ts <outDir> [extraEvents]
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildCertificate } from '../src/certificate/build.ts'
import { loadFontSet } from '../src/fonts-node.ts'
import { sampleCertificateInput } from '../src/testing/certificate-input.ts'
import { renderPagePng } from '../src/testing/render.ts'

const outDir = process.argv[2] ?? '.'
const extra = Number(process.argv[3] ?? 0)
await mkdir(outDir, { recursive: true })
const input = await sampleCertificateInput({ extraEvents: extra })
input.completedSha256 = '9f2c4a1be0d35c7718e2a6b4f09d3c58e7a1b2c3d4e5f60718293a4b5c6d7e8f'
const cert = await buildCertificate(input, { fonts: await loadFontSet(), timeZone: 'America/Los_Angeles' })
await writeFile(path.join(outDir, 'certificate.pdf'), cert.bytes)
for (let i = 0; i < cert.pages.getPageCount(); i++) {
  await writeFile(path.join(outDir, `certificate-p${i + 1}.png`), await renderPagePng(cert.bytes, i, 2))
}
console.log(`${cert.pages.getPageCount()} page(s) written to ${outDir}`)
