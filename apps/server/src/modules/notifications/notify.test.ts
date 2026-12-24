import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { readyDraft, send } from '../envelopes/test-support'
import { renderEmail } from './layout'

// Email layout (DESIGN.md §5.13) and workspace branding in signer emails (task #48).

describe('renderEmail', () => {
  it('escapes user content and renders a plain-text twin with the raw link', () => {
    const { html, text } = renderEmail({
      preheader: 'p',
      headline: 'Please review and sign',
      paragraphs: ['<script>alert(1)</script> & "quotes"'],
      quote: { author: 'Dana', text: 'Line 1\nLine <b>2</b>' },
      button: { label: 'Review and sign', url: 'http://localhost:5173/sign/abc?x=1&y=2' },
      footer: ["Don't forward this email."],
    })
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;')
    expect(html).toContain('Line &lt;b&gt;2&lt;/b&gt;')
    expect(html).toContain('href="http://localhost:5173/sign/abc?x=1&amp;y=2"')
    expect(html).toContain('#1c2f8f')
    expect(html).toContain('Secured by Quillsign')
    expect(text).toContain('Review and sign: http://localhost:5173/sign/abc?x=1&y=2')
    expect(text).toContain('> Line 1')
  })

  it('ignores unsafe branding values', () => {
    const { html } = renderEmail({
      preheader: '', headline: 'h', paragraphs: [], footer: [],
      button: { label: 'Go', url: 'http://x' },
      branding: { accentColor: 'red;background:url(x)', logoUrl: 'javascript:alert(1)' },
    })
    expect(html).toContain('#1c2f8f')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('url(x)')
  })
})

describe('branding in signer emails', () => {
  let t: TestApp
  let dana: SignedInUser
  beforeEach(async () => {
    t = await createTestApp()
    dana = await signupAndLogin(t, { email: 'dana@example.com', name: 'Dana Okafor' })
  })
  afterEach(async () => {
    await t.close()
  })

  async function inviteHtml(): Promise<string> {
    const { envelope } = await readyDraft(t, dana, [{ name: 'Ana', email: 'ana@example.com', role: 'signer', routingOrder: 1 }], { extraFields: false })
    await send(dana, envelope.id)
    const files = (await import('node:fs/promises')).readdir(path.join(t.dataDir, 'outbox'))
    const html = (await files).filter((f) => f.endsWith('.html'))
    const mails = await t.outbox({ kind: 'sign_request', to: 'ana@example.com' })
    expect(mails).toHaveLength(1)
    // The outbox writes <name>.json + <name>.html; pick the html sibling of this mail.
    const match = html.find((f) => f.includes(mails[0]!.id))!
    return readFile(path.join(t.dataDir, 'outbox', match), 'utf8')
  }

  it('uses the default ink accent and wordmark without branding', async () => {
    const html = await inviteHtml()
    expect(html).toContain('background:#1c2f8f')
    expect(html).not.toContain('<img')
  })

  it('applies the workspace accent and logo when the branding hook returns them', async () => {
    const seen: string[] = []
    t.deps.hooks.branding = async (workspaceId) => {
      seen.push(workspaceId)
      return { accentColor: '#0a5c36', logoUrl: 'http://localhost:5173/api/branding/ws/logo?v=abc' }
    }
    const html = await inviteHtml()
    expect(seen).toContain(dana.workspaceId)
    expect(html).toContain('background:#0a5c36')
    expect(html).toContain('<img src="http://localhost:5173/api/branding/ws/logo?v=abc"')
    expect(html).not.toContain('background:#1c2f8f')
  })
})
