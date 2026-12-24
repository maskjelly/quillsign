import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { signupAndLogin, type SignedInUser } from '../../testing/auth'
import { createTestApp, type TestApp } from '../../testing/index'
import { readyDraft, send } from '../envelopes/test-support'
import { EMAIL_THEME, renderEmail } from './layout'

// Email layout (DESIGN.md §5.14) and workspace branding in signer emails (task #48).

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
    expect(html).toContain('#2456e6')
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
    expect(html).toContain('#2456e6')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('url(x)')
  })

  it('renders the v2 layout: one sans stack, 8px card, 6px button, no serif', () => {
    const { html } = renderEmail({
      preheader: 'p', headline: 'h', paragraphs: ['b'], footer: ['f'],
      quote: { author: 'Alex', text: 'Thanks' },
      button: { label: 'Go', url: 'http://x' },
    })
    expect(html).toContain(`font-family:${EMAIL_THEME.font}`)
    expect(html).toContain(`background:${EMAIL_THEME.bg}`)
    expect(html).toContain('border-radius:8px')
    expect(html).toContain('border-radius:6px')
    expect(html).toContain('font-size:22px;line-height:1.3;font-weight:600;letter-spacing:-0.3px')
    expect(html).toContain(`border-left:2px solid ${EMAIL_THEME.quoteBorder}`)
    expect(html).toContain('prefers-color-scheme:dark')
    expect(html).not.toMatch(/Georgia|serif'|Instrument/)
  })

  it('falls back to the default accent when a brand accent fails the white-text contrast guard', () => {
    const { html } = renderEmail({
      preheader: '', headline: 'h', paragraphs: [], footer: [],
      button: { label: 'Go', url: 'http://x' },
      branding: { accentColor: '#ffe066', logoUrl: null },
    })
    expect(html).toContain('background:#2456e6')
    expect(html).not.toContain('#ffe066')
  })
})

describe('white label (#166)', () => {
  const base = { preheader: 'p', headline: 'h', paragraphs: ['b'], footer: ['f'], button: { label: 'Go', url: 'http://x' } }

  it('drops "Secured by Quillsign" and the Quillsign mark, and shows the workspace name instead', () => {
    const { html, text } = renderEmail({ ...base, branding: { accentColor: null, logoUrl: null, whiteLabel: true, name: 'Acme & <Co>' } })
    expect(html).not.toContain('Quillsign')
    expect(text).not.toContain('Quillsign')
    expect(html).not.toContain('<svg')
    expect(html).toContain('>Acme &amp; &lt;Co&gt;</p>')
    expect(text.endsWith('--\nf')).toBe(true)
  })

  it('uses the logo (alt = workspace name) when one is set', () => {
    const { html } = renderEmail({ ...base, branding: { accentColor: '#0a5c36', logoUrl: 'https://x.test/logo.png', whiteLabel: true, name: 'Acme' } })
    expect(html).toContain('<img src="https://x.test/logo.png" class="qs-logo" alt="Acme"')
    expect(html).toContain('background:#0a5c36')
    expect(html).not.toContain('Quillsign')
  })

  it('renders no header at all when there is neither a logo nor a name', () => {
    const { html } = renderEmail({ ...base, branding: { accentColor: null, logoUrl: null, whiteLabel: true, name: '  ' } })
    expect(html).not.toContain('Quillsign')
    expect(html).not.toContain('padding:0 0 20px')
  })

  it('leaves non-white-label workspaces unchanged (branded or not)', () => {
    for (const branding of [null, { accentColor: '#0a5c36', logoUrl: null }, { accentColor: null, logoUrl: null, whiteLabel: false, name: 'Acme' }]) {
      const { html, text } = renderEmail({ ...base, branding })
      expect(html).toContain('Secured by Quillsign')
      expect(html).toContain('>Quillsign</td>')
      expect(html).not.toContain('Acme')
      expect(text).toContain('Secured by Quillsign')
    }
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

  it('uses the default blue accent and wordmark without branding', async () => {
    const html = await inviteHtml()
    expect(html).toContain('background:#2456e6')
    expect(html).not.toContain('<img')
    expect(html).toContain('Secured by Quillsign')
    expect(html).toContain('asked you to sign a document with Quillsign.')
  })

  it('white-label workspaces: no Quillsign anywhere in the invite (#166)', async () => {
    t.deps.hooks.branding = async () => ({ accentColor: null, logoUrl: null, whiteLabel: true, name: 'Okafor Legal' })
    const html = await inviteHtml()
    expect(html).not.toContain('Quillsign')
    expect(html).toContain('Okafor Legal')
    expect(html).toContain('asked you to sign a document.')
    const [mail] = await t.outbox({ kind: 'sign_request', to: 'ana@example.com' })
    expect(JSON.stringify(mail)).not.toContain('Secured by Quillsign')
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
    expect(html).not.toContain('background:#2456e6')
  })
})
