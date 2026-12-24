import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, type Request } from '@playwright/test'

// Quick Sign end to end (decision product:quick-sign): open a PDF, place marks, download the signed
// copy, and prove that no request ever carried the document or its file name.
const fixture = fileURLToPath(new URL('../../packages/core/test-fixtures/simple.pdf', import.meta.url))
const FILE_NAME = 'qs-e2e-private-lease.pdf'

test('signs a PDF entirely in the browser', async ({ page }) => {
  const requests: Request[] = []
  page.on('request', (r) => requests.push(r))

  await page.goto('/')
  await page.locator('input[type=file]').first().setInputFiles({
    name: FILE_NAME,
    mimeType: 'application/pdf',
    buffer: readFileSync(fixture),
  })

  const pageEl = page.locator('.page').first()
  await expect(pageEl).toBeVisible()
  await expect(page.getByText('Your document never leaves this browser')).toBeVisible()

  // Text field: pick the tool, click on the page, type.
  await page.getByRole('button', { name: /^Text/ }).click()
  await pageEl.click({ position: { x: 120, y: 120 } })
  await page.keyboard.type('Ada Lovelace')

  // Checkmark, then nudge it with the keyboard.
  await page.getByRole('button', { name: /^Checkmark/ }).click()
  await pageEl.click({ position: { x: 140, y: 200 } })
  const check = page.getByRole('group', { name: /Checkmark on page 1/ })
  await check.focus()
  await page.keyboard.press('ArrowRight')

  await expect(page.getByText('2 fields placed')).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download/ }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('qs-e2e-private-lease - signed.pdf')
  const bytes = readFileSync((await download.path())!)
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  expect(bytes.length).toBeGreaterThan(readFileSync(fixture).length)

  await expect(page.getByText('Signed PDF downloaded.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Send it for signature/ })).toBeVisible()

  // Privacy: nothing sent anywhere carries the document bytes or its name, and nothing left this origin.
  const origin = new URL(page.url()).origin
  for (const r of requests) {
    const url = r.url()
    if (url.startsWith('blob:') || url.startsWith('data:')) continue
    expect(new URL(url).origin, `request to another origin: ${url}`).toBe(origin)
    expect(url).not.toContain('qs-e2e-private-lease')
    const body = r.postDataBuffer()
    if (body) {
      expect(body.includes('%PDF')).toBe(false)
      expect(body.toString('latin1')).not.toContain('qs-e2e-private-lease')
    }
  }
  expect(requests.filter((r) => r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api'))).toHaveLength(0)
})

test('stamps non-Latin text as real text with the bundled font, still client-only', async ({ page }) => {
  const requests: Request[] = []
  page.on('request', (r) => requests.push(r))

  await page.goto('/')
  await page.locator('input[type=file]').first().setInputFiles({ name: FILE_NAME, mimeType: 'application/pdf', buffer: readFileSync(fixture) })
  const pageEl = page.locator('.page').first()
  await expect(pageEl).toBeVisible()

  // Latin text alone never fetches the unicode font.
  await page.getByRole('button', { name: /^Text/ }).click()
  await pageEl.click({ position: { x: 120, y: 100 } })
  await page.keyboard.type('Ada Lovelace')
  await page.keyboard.press('Escape')
  let download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download/ }).click()
  await download
  expect(requests.some((r) => /NotoSans/i.test(r.url()))).toBe(false)

  // Greek + Cyrillic: Noto Sans is fetched once from this site and embedded.
  await page.getByRole('button', { name: /^Text/ }).click()
  await pageEl.click({ position: { x: 120, y: 160 } })
  await page.keyboard.type('Αθήνα Москва')
  await page.keyboard.press('Escape')
  download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download/ }).click()
  const bytes = readFileSync((await (await download).path())!)
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  const fontRequests = requests.filter((r) => /NotoSans/i.test(r.url()))
  expect(fontRequests).toHaveLength(1)
  expect(fontRequests[0]!.method()).toBe('GET')
  expect(new URL(fontRequests[0]!.url()).origin).toBe(new URL(page.url()).origin)

  for (const r of requests) {
    expect(r.url()).not.toContain('qs-e2e-private-lease')
    expect(r.postDataBuffer()?.includes('%PDF') ?? false).toBe(false)
  }
})

test('fillable PDF: form widgets are flattened so text placed over a field is not hidden', async ({ page }) => {
  const { acroFormFixture, inspectForm, ACROFORM_BOXES } = await import('../../packages/core/src/testing/acroform-fixture.ts')
  const source = await acroFormFixture({ prefilledName: 'Prefilled Name' })

  await page.goto('/')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'qs-e2e-form.pdf', mimeType: 'application/pdf', buffer: Buffer.from(source) })
  const pageEl = page.locator('.page').first()
  await expect(pageEl).toBeVisible()
  const box = (await pageEl.boundingBox())!
  const k = box.width / 612 // display points -> CSS pixels

  // Our Text tool inside the opaque "date" field.
  await page.getByRole('button', { name: /^Text/ }).click()
  const date = ACROFORM_BOXES.date
  await pageEl.click({ position: { x: (date.x + 6) * k, y: (date.y + 12) * k } })
  await page.keyboard.type('25 December 2026')
  await page.keyboard.press('Escape')

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download/ }).click()
  const bytes = readFileSync((await (await download).path())!)
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  expect(await inspectForm(new Uint8Array(bytes))).toEqual({ widgets: 0, acroForm: false })
})
