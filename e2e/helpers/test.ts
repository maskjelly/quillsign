// Playwright test with Quillsign fixtures. Specs import { test, expect } from '../helpers/test.ts'.
//
//   instance  { baseURL, dataDir } of the isolated server this run started
//   sender    a freshly signed-up SignedInClient (new account per test)
//   shoot     shoot('slug', { caption }) -> .swarm/screenshots/NN-slug[-mobile].png + board row
import { test as base, expect } from '@playwright/test'
import { recordShot, reserveShotPath, shotOwner } from '../../tools/shots.ts'
import { signup, type SignedInClient } from './api.ts'
import { instanceInfo, type InstanceInfo } from './instance.ts'

export interface ShootOptions {
  caption?: string
  fullPage?: boolean
}
export type Shoot = (slug: string, opts?: ShootOptions) => Promise<string>

interface Fixtures {
  instance: InstanceInfo
  sender: SignedInClient
  shoot: Shoot
}

export const test = base.extend<Fixtures>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright needs the destructuring pattern
  instance: async ({}, provide) => {
    await provide(instanceInfo())
  },
  sender: async ({ instance }, provide) => {
    await provide(await signup({ baseURL: instance.baseURL }))
  },
  shoot: async ({ page }, provide, testInfo) => {
    const mobile = /mobile/.test(testInfo.project.name)
    await provide(async (slug, opts = {}) => {
      const { file, release } = reserveShotPath(mobile ? `${slug}-mobile` : slug)
      try {
        await page.screenshot({ path: file, fullPage: opts.fullPage ?? false })
      } finally {
        release()
      }
      const caption = `${opts.caption ?? testInfo.title} (${mobile ? '390px' : `${page.viewportSize()?.width ?? 1440}px`})`
      const { author, taskId } = shotOwner()
      recordShot(file, caption, author, taskId)
      await testInfo.attach(slug, { path: file, contentType: 'image/png' })
      return file
    })
  },
})

export { expect }
