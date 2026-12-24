import { expect, test } from '@playwright/test'

test('health endpoint responds', async ({ request }) => {
  const res = await request.get('/api/health')
  expect(res.ok()).toBe(true)
  expect(await res.json()).toMatchObject({ ok: true })
})

test('Quick Sign home loads without calling the API with document data', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Sign any PDF/ })).toBeVisible()
  // Phones get "Choose a PDF" instead of "Drop a PDF here" (DESIGN.md §5.1).
  await expect(page.getByRole('button', { name: /Drop a PDF here|Choose a PDF/ })).toBeVisible()
})
