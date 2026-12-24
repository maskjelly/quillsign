import type { EmbeddedSignerMessage } from '@quillsign/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CardLayout } from './components/CardLayout'
import { createEmbeddedHost, EmbeddedContext, errorExtra, messageTargets, type HostWindow } from './embedded'

// Embedded signing mode of the signer page (task #159, docs/EMBEDDING.md §6).

function spyWindow() {
  const calls: { msg: EmbeddedSignerMessage; origin: string }[] = []
  const win: HostWindow = { postMessage: (msg, origin) => calls.push({ msg: msg as EmbeddedSignerMessage, origin }) }
  return { win, calls }
}

const view = (messageOrigins: string[]) => ({
  envelope: { id: 'env_1' },
  recipient: { id: 'rcp_1' },
  embedded: { protocol: 1 as const, messageOrigins },
})

describe('messageTargets', () => {
  it('keeps exact http(s) origins only, never a wildcard', () => {
    expect(
      messageTargets(['https://app.example.com', 'https://*.example.com', '*', 'https://app.example.com/', 'http://localhost:5390',
        'https://app.example.com/path', 'javascript:alert(1)', 'not a url', 42, 'https://APP.example.com']),
    ).toEqual(['https://app.example.com', 'http://localhost:5390'])
  })
})

describe('createEmbeddedHost', () => {
  it('posts each event once, to every exact origin, never to *', () => {
    const { win, calls } = spyWindow()
    const host = createEmbeddedHost(view(['https://app.example.com', 'https://*.example.com', 'https://portal.example.org']), win, new Set())
    expect(host.active).toBe(true)
    host.post('ready')
    host.post('ready')
    host.post('signed', { envelopeStatus: 'completed' })
    expect(calls.map((c) => c.origin)).toEqual([
      'https://app.example.com', 'https://portal.example.org', 'https://app.example.com', 'https://portal.example.org',
    ])
    expect(calls.every((c) => c.origin !== '*')).toBe(true)
    expect(calls[0]!.msg).toEqual({ source: 'quillsign', protocol: 1, event: 'ready', envelopeId: 'env_1', recipientId: 'rcp_1' })
    expect(calls[2]!.msg).toMatchObject({ event: 'signed', envelopeStatus: 'completed' })
  })

  it('reports errors with the ApiError code, or load_failed', () => {
    const { win, calls } = spyWindow()
    const host = createEmbeddedHost(view(['https://app.example.com']), win, new Set())
    host.post('error', errorExtra(Object.assign(new Error('This link has expired.'), { code: 'token_expired' })))
    expect(calls[0]!.msg).toMatchObject({ event: 'error', code: 'token_expired', message: 'This link has expired.' })
    expect(errorExtra(new Error('Invalid PDF structure'))).toMatchObject({ code: 'load_failed' })
  })

  it('posts nothing outside an embedded session or outside a frame', () => {
    const { win, calls } = spyWindow()
    const plain = createEmbeddedHost({ envelope: { id: 'env_1' }, recipient: { id: 'rcp_1' } }, win, new Set())
    expect(plain.active).toBe(false)
    plain.post('ready')
    createEmbeddedHost(view(['https://app.example.com']), null, new Set()).post('ready')
    expect(calls).toEqual([])
  })
})

describe('embedded chrome', () => {
  const render = (embedded: boolean) =>
    renderToStaticMarkup(
      <EmbeddedContext.Provider value={embedded}>
        <CardLayout branding={null} senderName="Dana Okafor">
          <p>card</p>
        </CardLayout>
      </EmbeddedContext.Provider>,
    )

  it('hides the brand topbar in embedded sessions and keeps "Secured by Quillsign"', () => {
    expect(render(false)).toContain('qs-sg-topbar')
    const html = render(true)
    expect(html).not.toContain('qs-sg-topbar')
    expect(html).not.toContain('href=')
    expect(html).toContain('Secured by Quillsign')
  })
})
