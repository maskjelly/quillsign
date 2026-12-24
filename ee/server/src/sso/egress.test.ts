import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Resolver } from '@quillsign/server/plugin-api'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createIdpFetch, pinnedRequest } from './egress'
import { discoverOidc, fetchIdpJson, readCappedText } from './oidc-config'
import { SsoError } from './provider'

// Tasks #212 (IdP egress: resolve, refuse private addresses, pin) and #213 (streamed, capped IdP bodies).

const resolverFor = (address: string): Resolver => async () => [{ address, family: address.includes(':') ? 6 : 4 }]
const ok = (..._args: unknown[]): Response => new Response('{"issuer":"x"}', { status: 200, headers: { 'content-type': 'application/json' } })
const cloudPolicy = { allowInsecureLocalhost: false, blockPrivateHosts: true }

describe('IdP egress policy (#212)', () => {
  for (const address of ['10.0.0.1', '169.254.169.254', '127.0.0.1', '192.168.1.5', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:169.254.169.254']) {
    it(`refuses a hostname resolving to ${address} before any connection`, async () => {
      const transport = vi.fn(async () => ok())
      const idpFetch = createIdpFetch({ allowPrivate: false, connect: transport, resolver: resolverFor(address) })
      const err = await fetchIdpJson(idpFetch, 'https://idp.example.com/.well-known/openid-configuration', {}, 'discovery').catch((e) => e)
      expect(err).toBeInstanceOf(SsoError)
      expect((err as SsoError).message).toMatch(/not allowed/)
      expect(transport).not.toHaveBeenCalled()
    })
  }

  it('refuses a mixed DNS answer (one public, one private address)', async () => {
    const transport = vi.fn(async () => ok())
    const resolver: Resolver = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }]
    const idpFetch = createIdpFetch({ allowPrivate: false, connect: transport, resolver })
    await expect(idpFetch('https://idp.example.com/x')).rejects.toThrow(/private/)
    expect(transport).not.toHaveBeenCalled()
  })

  it('applies to discovery and to the endpoints it returns', async () => {
    const transport = vi.fn(async () => ok())
    const idpFetch = createIdpFetch({ allowPrivate: false, connect: transport, resolver: resolverFor('169.254.169.254') })
    await expect(discoverOidc(idpFetch, 'https://idp.example.com', cloudPolicy, new Date())).rejects.toThrow(/not allowed/)
    expect(transport).not.toHaveBeenCalled()
  })

  it('lets a public address through', async () => {
    const transport = vi.fn(async (_url: URL, _init: RequestInit, _addresses: unknown) => ok())
    const idpFetch = createIdpFetch({ allowPrivate: false, connect: transport, resolver: resolverFor('93.184.216.34') })
    await expect(fetchIdpJson(idpFetch, 'https://idp.example.com/x', {}, 'discovery')).resolves.toEqual({ issuer: 'x' })
    expect(transport).toHaveBeenCalledOnce()
    // The connector is handed the vetted addresses, so dialing cannot go anywhere else.
    expect(transport.mock.calls[0]![2]).toEqual([{ address: '93.184.216.34', family: 4 }])
  })

  it('never routes guarded requests through an injected fetch (#228)', async () => {
    const injected = vi.fn(async () => ok())
    const connect = vi.fn(async () => ok())
    const idpFetch = createIdpFetch({ allowPrivate: false, fetch: injected, connect, resolver: resolverFor('93.184.216.34') })
    await idpFetch('https://idp.example.com/x')
    expect(injected).not.toHaveBeenCalled()
    expect(connect).toHaveBeenCalledOnce()
  })

  it('self-host / non-production keeps the injected fetch unchanged (no DNS check)', () => {
    const transport = vi.fn(async () => ok())
    expect(createIdpFetch({ allowPrivate: true, fetch: transport })).toBe(transport)
  })

  describe('pinned transport', () => {
    let server: Server
    let port: number
    const seen: string[] = []
    beforeAll(async () => {
      server = createServer((req, res) => {
        seen.push(`${req.method} ${req.headers.host} ${req.url}`)
        res.setHeader('content-type', 'application/json')
        res.end('{"pinned":true}')
      })
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
      port = (server.address() as AddressInfo).port
    })
    afterAll(() => new Promise<void>((r) => server.close(() => r())))

    it('connects to the vetted address, not what the hostname would resolve to', async () => {
      // `idp.invalid` cannot resolve; the request only succeeds because the socket is pinned to 127.0.0.1.
      const res = await pinnedRequest(new URL(`http://idp.invalid:${port}/jwks`), { headers: { accept: 'application/json' } }, [{ address: '127.0.0.1', family: 4 }])
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ pinned: true })
      expect(seen.at(-1)).toBe(`GET idp.invalid:${port} /jwks`)
    })
  })
})

describe('IdP response size cap (#213)', () => {
  const CAP = 512 * 1024

  function streamingResponse(chunkBytes: number, maxChunks: number, headers: Record<string, string> = {}) {
    let pulled = 0
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= maxChunks) return controller.close()
        pulled++
        controller.enqueue(new Uint8Array(chunkBytes).fill(0x20))
      },
      cancel() {
        cancelled = true
      },
    })
    return { res: new Response(body, { status: 200, headers }), stats: () => ({ pulled, cancelled }) }
  }

  it('cancels an oversized streamed body as soon as it passes 512 KiB', async () => {
    // 64 KiB chunks, up to 64 MiB on offer: reading must stop right after the 9th chunk.
    const { res, stats } = streamingResponse(64 * 1024, 1024)
    const err = await fetchIdpJson(async () => res, 'https://idp.example.com/token', {}, 'token').catch((e) => e)
    expect(err).toBeInstanceOf(SsoError)
    expect((err as SsoError).message).toMatch(/too large/)
    expect(stats().cancelled).toBe(true)
    expect(stats().pulled).toBeLessThanOrEqual(CAP / (64 * 1024) + 2)
  })

  it('refuses up front when Content-Length is over the cap', async () => {
    const { res, stats } = streamingResponse(1024, 1, { 'content-length': String(CAP + 1) })
    expect(await readCappedText(res, CAP)).toBeNull()
    expect(stats().cancelled).toBe(true)
  })

  it('accepts a body exactly at the cap, counting bytes not characters', async () => {
    const multiByte = 'é'.repeat(CAP / 2) // 2 bytes each in UTF-8
    expect(await readCappedText(new Response(multiByte), CAP)).toBe(multiByte)
    expect(await readCappedText(new Response(multiByte + 'x'), CAP)).toBeNull()
  })
})
