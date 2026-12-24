import { describe, expect, it } from 'vitest'
import { loadConfig } from './config'
import { normalizeIp, parseTrustProxy, resolveClientIp } from './proxy'

// Task #93: proxy mode must not believe client-supplied X-Forwarded-For entries.

describe('parseTrustProxy', () => {
  it('maps off / booleans / hop counts', () => {
    expect(parseTrustProxy(undefined)).toBeNull()
    expect(parseTrustProxy('0')).toBeNull()
    expect(parseTrustProxy('false')).toBeNull()
    expect(parseTrustProxy('1')).toEqual({ kind: 'hops', hops: 1 })
    expect(parseTrustProxy('true')).toEqual({ kind: 'hops', hops: 1 })
    expect(parseTrustProxy('2')).toEqual({ kind: 'hops', hops: 2 })
  })

  it('accepts addresses, CIDRs and presets', () => {
    const t = parseTrustProxy('loopback, 10.1.0.0/16, 2001:db8::/32, 198.51.100.7')
    expect(t?.kind).toBe('list')
    if (t?.kind !== 'list') return
    expect(t.isTrusted('127.0.0.1')).toBe(true)
    expect(t.isTrusted('::1')).toBe(true)
    expect(t.isTrusted('10.1.200.3')).toBe(true)
    expect(t.isTrusted('10.2.0.1')).toBe(false)
    expect(t.isTrusted('2001:db8::42')).toBe(true)
    expect(t.isTrusted('198.51.100.7')).toBe(true)
    expect(t.isTrusted('198.51.100.8')).toBe(false)
    expect(t.isTrusted('not-an-ip')).toBe(false)
  })

  it('rejects garbage with a readable error, also through loadConfig', () => {
    expect(() => parseTrustProxy('yes')).toThrow(/TRUST_PROXY/)
    expect(() => parseTrustProxy('10.0.0.0/33')).toThrow(/TRUST_PROXY/)
    expect(() => parseTrustProxy('99')).toThrow(/at most/)
    expect(() => loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'everyone' })).toThrow(/TRUST_PROXY/)
    expect(loadConfig({ NODE_ENV: 'test', TRUST_PROXY: 'private' }).trustProxy?.kind).toBe('list')
    expect(loadConfig({ NODE_ENV: 'test' }).trustProxy).toBeNull()
  })
})

describe('normalizeIp', () => {
  it('canonicalises ports, brackets and IPv4-mapped IPv6, and rejects junk', () => {
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1')
    expect(normalizeIp(' 203.0.113.5:4711 ')).toBe('203.0.113.5')
    expect(normalizeIp('[2001:DB8::1]:443')).toBe('2001:db8::1')
    expect(normalizeIp('<script>')).toBeNull()
    expect(normalizeIp('unknown')).toBeNull()
    expect(normalizeIp('')).toBeNull()
  })
})

describe('resolveClientIp', () => {
  const hops1 = parseTrustProxy('1')
  const hops2 = parseTrustProxy('2')
  const list = parseTrustProxy('10.0.0.0/8')

  it('ignores the header when proxy trust is off', () => {
    expect(resolveClientIp('1.2.3.4', '203.0.113.9', null)).toBe('203.0.113.9')
  })

  it('hop count takes the address the outermost trusted proxy saw, not the client-supplied first entry', () => {
    // Client sends "X-Forwarded-For: 6.6.6.6"; one proxy appends the real peer it saw.
    expect(resolveClientIp('6.6.6.6, 198.51.100.20', '10.0.0.2', hops1)).toBe('198.51.100.20')
    expect(resolveClientIp('198.51.100.20', '10.0.0.2', hops1)).toBe('198.51.100.20')
    // Two proxies: CDN appends client, LB appends CDN.
    expect(resolveClientIp('6.6.6.6, 198.51.100.20, 172.16.0.5', '10.0.0.2', hops2)).toBe('198.51.100.20')
    // Fewer entries than hops: leftmost available.
    expect(resolveClientIp('198.51.100.20', '10.0.0.2', hops2)).toBe('198.51.100.20')
  })

  it('trusted list walks from the right past trusted proxies only', () => {
    expect(resolveClientIp('6.6.6.6, 198.51.100.20, 10.9.9.9', '10.0.0.2', list)).toBe('198.51.100.20')
    // Direct connection from an untrusted peer: the header is not believed at all.
    expect(resolveClientIp('6.6.6.6', '198.51.100.30', list)).toBe('198.51.100.30')
    // Everything trusted: the leftmost entry is the best we know.
    expect(resolveClientIp('10.5.5.5', '10.0.0.2', list)).toBe('10.5.5.5')
    // Unknown peer (in-process request): cannot verify, so no header address.
    expect(resolveClientIp('198.51.100.20', null, list)).toBeNull()
  })

  it('never returns a malformed header value', () => {
    expect(resolveClientIp('evil<script>', '10.0.0.2', hops1)).toBe('10.0.0.2')
    expect(resolveClientIp('6.6.6.6, garbage', '10.0.0.2', list)).toBe('10.0.0.2')
    expect(resolveClientIp('::ffff:198.51.100.20', '::ffff:10.0.0.2', hops1)).toBe('198.51.100.20')
  })
})
