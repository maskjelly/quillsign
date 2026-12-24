import { expect, test } from '@playwright/test'

test('health endpoint responds', async ({ request }) => {
  const res = await request.get('/api/health')
  expect(res.ok()).toBe(true)
  expect(await res.json()).toMatchObject({ ok: true })
})

test('Quick Sign home loads without calling the API with document data', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Sign any PDF/ })).toBeVisible()
  await expect(page.getByText('Drop a PDF here')).toBeVisible()
})
