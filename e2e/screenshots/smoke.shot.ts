import { createEnvelope, pathOf, signingLink } from '../helpers/index.ts'
import { expect, test } from '../helpers/test.ts'

// Screenshot scenarios: `pnpm screenshots` (desktop 1440 + mobile 390) -> .swarm/screenshots + board.
// Set SWARM_AGENT and SWARM_TASK so the board rows carry your name and task.
test('home page', async ({ page, shoot }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await shoot('home', { caption: 'Home / Quick Sign' })
})

test('signer landing for a freshly sent envelope', async ({ page, sender, shoot }) => {
  const env = await createEnvelope(sender, { recipients: [{ name: 'Rina Okafor' }] })
  await page.goto(pathOf(await signingLink(env.recipients[0]!.email, { envelopeId: env.id })))
  await page.waitForLoadState('networkidle')
  await shoot('signer-landing', { caption: 'Signer page, consent step (sample agreement)' })
})
