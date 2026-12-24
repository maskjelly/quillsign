// Renders design/og/og.html to apps/web/public/og.png (1200x630) with the e2e package's Playwright.
// Run from the repo root: node design/og/render.mjs
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const { chromium } = createRequire(path.join(root, 'e2e/package.json'))('@playwright/test')

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.goto(pathToFileURL(path.join(here, 'og.html')).href)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: path.join(root, 'apps/web/public/og.png') })
await browser.close()
console.log('wrote apps/web/public/og.png')
