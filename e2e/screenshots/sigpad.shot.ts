import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from '../helpers/test.ts'

// Signature pad v2: natural ink + trackpad mode (Pointer Lock). Desktop shows the trackpad session
// (pen dot, instructions); phones get direct touch drawing.
const fixture = fileURLToPath(new URL('../../packages/core/test-fixtures/simple.pdf', import.meta.url))

/** A cursive-looking scribble: one connected looping stroke plus a crossbar, drawn with the mouse. */
async function scribble(page: Page, box: { x: number; y: number; width: number; height: number }, opts: { hover?: boolean } = {}) {
  const w = box.width
  const h = box.height
  const ox = box.x + w * 0.1
  const oy = box.y + h * 0.58
  const sx = (w * 0.78) / 40
  const down = () => (opts.hover ? page.waitForTimeout(250) : page.mouse.down())
  const up = () => (opts.hover ? page.waitForTimeout(250) : page.mouse.up())
  await page.mouse.move(ox, oy)
  await down()
  for (let i = 0; i <= 240; i++) {
    const t = i / 6
    const x = ox + t * sx + Math.cos(t * 1.7) * sx * 1.6
    const y = oy - Math.abs(Math.sin(t * 0.85)) * h * 0.3 * (1 - t / 55) + Math.sin(t * 1.7) * h * 0.06
    await page.mouse.move(x, y, { steps: 1 })
  }
  await up()
  if (opts.hover) await page.keyboard.down('Alt') // move without inking
  await page.mouse.move(ox + w * 0.05, oy - h * 0.18, { steps: 8 })
  if (opts.hover) await page.keyboard.up('Alt')
  await down()
  await page.mouse.move(ox + w * 0.32, oy - h * 0.24, { steps: 12 })
  await up()
}

test('signature pad, trackpad mode with a drawn signature', async ({ page, shoot }, testInfo) => {
  const mobile = /mobile/.test(testInfo.project.name)
  // Headless Chromium denies Pointer Lock; emulate the API so the real trackpad code path runs.
  await page.addInitScript(() => {
    let locked: Element | null = null
    Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => locked })
    Element.prototype.requestPointerLock = function (this: Element) {
      locked = this
      queueMicrotask(() => document.dispatchEvent(new Event('pointerlockchange')))
      return Promise.resolve()
    } as Element['requestPointerLock']
    Document.prototype.exitPointerLock = function () {
      locked = null
      document.dispatchEvent(new Event('pointerlockchange'))
    }
  })
  await page.goto('/')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'sample.pdf', mimeType: 'application/pdf', buffer: readFileSync(fixture) })
  const pageEl = page.locator('.page').first()
  await expect(pageEl).toBeVisible()
  await page.getByRole('button', { name: /^Signature/ }).first().click()
  const pad = page.locator('canvas.draw-pad')
  await expect(pad).toBeVisible()
  const box = (await pad.boundingBox())!
  if (mobile) {
    await scribble(page, box)
  } else {
    await expect(page.getByRole('radio', { name: 'Trackpad' })).toBeChecked()
    // A click (no drag) starts a trackpad session; then moving WITHOUT the button held inks.
    await pad.click({ position: { x: box.width * 0.1, y: box.height * 0.58 } })
    await expect(page.getByText('Use your trackpad to sign.')).toBeVisible()
    await scribble(page, box, { hover: true })
  }
  await shoot('sigpad-trackpad', { caption: mobile ? 'Signature pad v2: natural ink, touch drawing' : 'Signature pad v2: trackpad mode signing session with natural ink' })
})
