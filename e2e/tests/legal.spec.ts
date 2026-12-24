import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from '../helpers/test.ts'

// Smoke for the public legal routes (task #169, routes from #112). Runs in whichever mode the server is in:
//   pnpm test:e2e tests/legal.spec.ts                                     (self-host, the default)
//   E2E_SERVER_QUILLSIGN_MODE=cloud pnpm test:e2e tests/legal.spec.ts     (cloud)
// Cloud: footer has a Legal column linking all three documents. Self-host: no Legal column, and each page says
// it is Quillsign Cloud's document, not this operator's.

const legalDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'legal')

const PAGES = [
  { path: '/terms', file: 'TERMS.md', link: 'Terms of service' },
  { path: '/privacy', file: 'PRIVACY.md', link: 'Privacy policy' },
  { path: '/esign-disclosure', file: 'ESIGN_DISCLOSURE.md', link: 'Electronic signature disclosure' },
] as const

/** Title (first "# " line) and whether the file still opens with the "> **DRAFT" notice the page renders as a callout. */
function source(file: string) {
  const md = readFileSync(path.join(legalDir, file), 'utf8')
  const title = /^# (.+)$/m.exec(md)?.[1]?.trim() ?? ''
  const body = md.replace(/^# .+\n+/, '')
  return { title, draft: /^> \*\*DRAFT\b/.test(body) }
}

async function serverMode(page: Page): Promise<'cloud' | 'selfhost'> {
  const res = await page.request.get('/api/health')
  expect(res.ok()).toBe(true)
  const { mode } = (await res.json()) as { mode: 'cloud' | 'selfhost' }
  // Guard against silently testing the wrong branch when a mode was asked for.
  if (process.env.E2E_SERVER_QUILLSIGN_MODE) expect(mode).toBe(process.env.E2E_SERVER_QUILLSIGN_MODE)
  return mode
}

for (const p of PAGES) {
  test(`${p.path} renders`, async ({ page }) => {
    const { title, draft } = source(p.file)
    const mode = await serverMode(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))

    const res = await page.goto(p.path)
    expect(res?.status()).toBe(200)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    await expect(page).toHaveTitle(new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

    const draftCallout = page.locator('.qs-legal__draft')
    if (draft) await expect(draftCallout).toContainText('DRAFT')
    else await expect(draftCallout).toHaveCount(0)

    // The other two documents are cross-linked at the end of the article.
    const related = page.getByRole('navigation', { name: 'Other legal documents' })
    for (const other of PAGES.filter((o) => o !== p)) await expect(related.getByRole('link', { name: other.link })).toHaveAttribute('href', other.path)

    const footer = page.locator('footer.qs-site-footer')
    await expect(footer).toBeVisible()
    const legalCol = footer.getByRole('navigation', { name: 'Legal' })
    const selfHostNote = page.getByText('This server is not Quillsign Cloud')
    if (mode === 'cloud') {
      for (const l of PAGES) await expect(legalCol.getByRole('link', { name: l.link })).toHaveAttribute('href', l.path)
      await expect(selfHostNote).toHaveCount(0)
    } else {
      // Wait for the health query to settle (the note depends on it) before asserting the column's absence.
      await expect(selfHostNote).toBeVisible()
      await expect(legalCol).toHaveCount(0)
    }

    expect(errors).toEqual([])
  })
}

test('table of contents anchors resolve and scroll to their section', async ({ page }) => {
  await page.goto('/terms')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

  // Desktop (>=1100px) shows the sticky aside; narrower screens get the collapsible "On this page" in the article.
  const aside = page.getByRole('complementary', { name: 'On this page' })
  let toc = aside.locator('.qs-legal__toc-list')
  if (!(await aside.isVisible())) {
    const inline = page.locator('details.qs-legal__toc-inline')
    await inline.locator('summary').click()
    toc = inline.locator('.qs-legal__toc-list')
  }
  const links = toc.getByRole('link')
  await expect(links.first()).toBeVisible()

  const h2Count = await page.locator('.qs-legal__body h2').count()
  expect(h2Count).toBeGreaterThanOrEqual(4)
  await expect(links).toHaveCount(h2Count)

  // Every entry points at an existing h2 with the same text.
  const entries = await links.evaluateAll((as) => as.map((a) => ({ href: a.getAttribute('href') ?? '', text: a.textContent?.trim() ?? '' })))
  for (const { href, text } of entries) {
    expect(href).toMatch(/^#[a-z0-9-]+$/)
    await expect(page.locator(`h2${href}`)).toContainText(text) // the heading also carries a "#" permalink
  }

  // Following an entry near the end moves the hash and brings that section into view.
  const target = entries[entries.length - 2]!
  await links.nth(entries.length - 2).click()
  await expect(page).toHaveURL(new RegExp(`${target.href}$`))
  await expect(page.locator(`h2${target.href}`)).toBeInViewport()

  // A deep link (react-router does not scroll on its own) lands on the section too.
  await page.goto('/privacy')
  const privacyH2 = page.locator('.qs-legal__body h2').nth(3)
  const id = await privacyH2.getAttribute('id')
  await page.goto(`/privacy#${id}`)
  await expect(page.locator(`h2#${id}`)).toBeInViewport()
})
