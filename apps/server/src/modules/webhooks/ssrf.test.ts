import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkUrlPolicy, isBlockedAddress, resolveSafe, type Resolver } from './ssrf'
import { createHttpTransport, TransportError } from './transport'

// SSRF guard (decision backend:webhooks): address classification, DNS-resolved checks, pinned transport.

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '127.1.2.3', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1', '203.0.113.9',
    '::1', '::', 'fe80::1', 'fe80::1%en0', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '::ffff:169.254.169.254', '64:ff9b::a00:1', '2001:db8::1', '2002:7f00:1::1', '::127.0.0.1', 'not-an-ip', '1.2.3',
  ])('blocks %s', (ip) => expect(isBlockedAddress(ip)).toBe(true))

  it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001:81c::200e', '::ffff:8.8.8.8', '64:ff9b::808:808'])(
    'allows public %s',
    (ip) => expect(isBlockedAddress(ip)).toBe(false),
  )
})

describe('checkUrlPolicy', () => {
  it('requires http(s), no credentials, and https when asked', () => {
    expect(checkUrlPolicy('https://hooks.example.com/x', { requireHttps: true }).hostname).toBe('hooks.example.com')
    expect(() => checkUrlPolicy('http://hooks.example.com/x', { requireHttps: true })).toThrow(/https/)
    expect(checkUrlPolicy('http://hooks.example.com/x', { requireHttps: false }).protocol).toBe('http:')
    expect(() => checkUrlPolicy('ftp://hooks.example.com', { requireHttps: false })).toThrow()
    expect(() => checkUrlPolicy('file:///etc/passwd', { requireHttps: false })).toThrow()
    expect(() => checkUrlPolicy('https://user:pw@hooks.example.com', { requireHttps: false })).toThrow(/credentials/)
    expect(() => checkUrlPolicy('not a url', { requireHttps: false })).toThrow()
  })

  it('normalizes exotic IPv4 spellings so the literal check sees them', () => {
    expect(checkUrlPolicy('http://0x7f.1/', { requireHttps: false }).hostname).toBe('127.0.0.1')
    expect(checkUrlPolicy('http://2130706433/', { requireHttps: false }).hostname).toBe('127.0.0.1')
  })
})

describe('resolveSafe (after DNS resolution)', () => {
  const dns = (map: Record<string, string[]>): Resolver => async (h) => {
    const a = map[h]
    if (!a) throw new Error('ENOTFOUND')
    return a.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
  }
  const resolver = dns({
    'public.example': ['93.184.216.34'],
    'internal.example': ['10.0.0.5'],
    'rebind.example': ['93.184.216.34', '127.0.0.1'],
    'metadata.example': ['169.254.169.254'],
    'v6local.example': ['::1'],
    'empty.example': [],
  })

  it('allows hosts resolving only to public addresses', async () => {
    await expect(resolveSafe('public.example', { allowPrivate: false, resolver })).resolves.toEqual([{ address: '93.184.216.34', family: 4 }])
  })

  it.each(['internal.example', 'rebind.example', 'metadata.example', 'v6local.example', '127.0.0.1', '::1'])('blocks %s', async (host) => {
    await expect(resolveSafe(host, { allowPrivate: false, resolver })).rejects.toMatchObject({ code: 'blocked_address' })
  })

  it('reports DNS failures separately and honours the self-host opt-in', async () => {
    await expect(resolveSafe('missing.example', { allowPrivate: false, resolver })).rejects.toMatchObject({ code: 'dns_failed' })
    await expect(resolveSafe('empty.example', { allowPrivate: false, resolver })).rejects.toMatchObject({ code: 'dns_failed' })
    await expect(resolveSafe('internal.example', { allowPrivate: true, resolver })).resolves.toHaveLength(1)
  })
})

describe('HTTP transport', () => {
  let server: http.Server
  let port = 0
  let hits = 0
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      hits++
      if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://127.0.0.1/' }).end()
        return
      }
      if (req.url === '/big') {
        res.writeHead(200).end('x'.repeat(10_000))
        return
      }
      if (req.url === '/slow') return // never answers
      res.writeHead(204).end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
  })

  const req = (url: string, timeoutMs = 2000) => ({ url, headers: { 'content-type': 'application/json' }, body: '{}', timeoutMs })

  it('never connects to a loopback literal or a hostname that resolves to loopback', async () => {
    const before = hits
    const guarded = createHttpTransport({ requireHttps: false, allowPrivate: false, resolver: async () => [{ address: '127.0.0.1', family: 4 }] })
    await expect(guarded(req(`http://127.0.0.1:${port}/`))).rejects.toMatchObject({ code: 'blocked_address' })
    await expect(guarded(req(`http://[::ffff:127.0.0.1]:${port}/`))).rejects.toMatchObject({ code: 'blocked_address' })
    await expect(guarded(req(`http://hooks.attacker.example:${port}/`))).rejects.toBeInstanceOf(TransportError)
    expect(hits).toBe(before)
  })

  it('requires https in cloud mode before any network activity', async () => {
    const cloud = createHttpTransport({ requireHttps: true, allowPrivate: false })
    await expect(cloud(req(`http://example.com:${port}/`))).rejects.toMatchObject({ code: 'https_required' })
  })

  it('pins the connection to the resolved address (hostname never re-resolved by the socket)', async () => {
    const pinned = createHttpTransport({ requireHttps: false, allowPrivate: true, resolver: async () => [{ address: '127.0.0.1', family: 4 }] })
    await expect(pinned(req(`http://does-not-exist.invalid:${port}/ok`))).resolves.toEqual({ status: 204, body: '' })
  })

  it('does not follow redirects, caps the response body and times out', async () => {
    const open = createHttpTransport({ requireHttps: false, allowPrivate: true })
    await expect(open(req(`http://127.0.0.1:${port}/redirect`))).resolves.toMatchObject({ status: 302 })
    const big = await open(req(`http://127.0.0.1:${port}/big`))
    expect(big.status).toBe(200)
    expect(big.body.length).toBe(2048)
    await expect(open(req(`http://127.0.0.1:${port}/slow`, 200))).rejects.toMatchObject({ code: 'timeout' })
  })
})
