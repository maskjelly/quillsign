import { expect, test } from '../helpers/test.ts'
import { createEnvelope, readOutbox, signInBrowser, signingLink, tokenFromLink } from '../helpers/index.ts'

// Proves the e2e helpers work against the isolated instance (task #39). Product flows live in other specs.
test.describe('e2e infrastructure', () => {
  test('signup, envelope via API, signing link from the outbox', async ({ sender, instance, request }) => {
    expect(instance.dataDir).toBeTruthy()
    expect(sender.user.email).toBe(sender.email)

    const env = await createEnvelope(sender, { recipients: [{ name: 'Rina Okafor' }, { name: 'Tomas Lind' }] })
    expect(env.status).toBe('sent')
    expect(env.documents).toHaveLength(1)
    expect(env.fields.filter((f) => f.kind === 'signature')).toHaveLength(2)

    const [first, second] = env.recipients.toSorted((a, b) => a.routingOrder - b.routingOrder)
    const link = await signingLink(first!.email, { envelopeId: env.id })
    expect(link).toMatch(new RegExp(`^${instance.baseURL}/sign/[A-Za-z0-9_-]{43}$`))
    // Sequential routing: the second signer is not invited yet.
    expect(await readOutbox({ kind: 'sign_request', to: second!.email })).toHaveLength(0)

    const view = await request.get(`/api/sign/${tokenFromLink(link)}`)
    expect(view.status()).toBe(200)
    expect(await view.json()).toMatchObject({ state: 'consent_required', envelope: { id: env.id }, recipient: { email: first!.email } })
  })

  test('signed-in browser session from an API signup', async ({ page, sender }) => {
    await signInBrowser(page.context(), sender)
    const me = await page.request.get('/api/auth/me')
    expect(me.status()).toBe(200)
    expect(await me.json()).toMatchObject({ user: { email: sender.email } })
  })
})
