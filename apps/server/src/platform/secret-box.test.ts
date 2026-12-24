import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ConfigError } from './config'
import { AppError } from './errors'
import { isSealed, loadSecretBox, openStored } from './secret-box'

// Instance secret box (task #188): AES-256-GCM, AAD binding, rotation, and compatibility with the SSO-only key names.

const key = () => randomBytes(32).toString('base64')
const prod = { production: true }

describe('loadSecretBox', () => {
  it('seals and opens; ciphertext is random, bound to its AAD and tamper-evident', () => {
    const box = loadSecretBox({ QUILLSIGN_SECRET_KEY: key() }, prod)
    expect(box).toMatchObject({ configured: true, devKey: false, source: 'QUILLSIGN_SECRET_KEY' })
    const a = box.seal('whsec_abc', 'row:1')
    const b = box.seal('whsec_abc', 'row:1')
    expect(a).not.toBe(b)
    expect(a).not.toContain('whsec_abc')
    expect(isSealed(a)).toBe(true)
    expect(box.open(a, 'row:1')).toEqual({ plain: 'whsec_abc', stale: false })
    expect(() => box.open(a, 'row:2')).toThrow()
    const parts = a.split('.')
    const ct = Buffer.from(parts[3]!, 'base64url')
    ct[0] = ct[0]! ^ 1
    expect(() => box.open([...parts.slice(0, 3), ct.toString('base64url')].join('.'), 'row:1')).toThrow()
  })

  it('accepts hex keys and rejects malformed ones with a ConfigError naming the variable', () => {
    expect(loadSecretBox({ QUILLSIGN_SECRET_KEY: randomBytes(32).toString('hex') }, prod).configured).toBe(true)
    expect(() => loadSecretBox({ QUILLSIGN_SECRET_KEY: 'short' }, prod)).toThrow(ConfigError)
    expect(() => loadSecretBox({ QUILLSIGN_SECRET_KEY: 'short' }, prod)).toThrow(/QUILLSIGN_SECRET_KEY must be 32 bytes/)
    expect(() => loadSecretBox({ QUILLSIGN_SECRET_KEY: key(), QUILLSIGN_SECRET_KEY_PREVIOUS: 'nope' }, prod)).toThrow(/QUILLSIGN_SECRET_KEY_PREVIOUS/)
  })

  it('production without a key cannot seal (clear AppError); development uses the built-in key', () => {
    const none = loadSecretBox({}, prod)
    expect(none).toMatchObject({ configured: false, devKey: false, source: null })
    expect(() => none.seal('x', 'y')).toThrow(AppError)
    expect(() => none.seal('x', 'y')).toThrow(/QUILLSIGN_SECRET_KEY/)
    expect(() => loadSecretBox({}, { production: true, missingMessage: 'custom' }).seal('x', 'y')).toThrow('custom')
    const dev = loadSecretBox({}, { production: false })
    expect(dev).toMatchObject({ configured: true, devKey: true })
    expect(dev.open(dev.seal('x', 'y'), 'y').plain).toBe('x')
  })

  it('rotation: values sealed with a previous key open as stale', () => {
    const k1 = key()
    const k2 = key()
    const sealed = loadSecretBox({ QUILLSIGN_SECRET_KEY: k1 }, prod).seal('s', 'a')
    const rotated = loadSecretBox({ QUILLSIGN_SECRET_KEY: k2, QUILLSIGN_SECRET_KEY_PREVIOUS: ` ${key()}, ${k1} ` }, prod)
    expect(rotated.open(sealed, 'a')).toEqual({ plain: 's', stale: true })
    expect(() => loadSecretBox({ QUILLSIGN_SECRET_KEY: k2 }, prod).open(sealed, 'a')).toThrow(/unknown key/)
  })

  it('backward compatible with QUILLSIGN_SSO_SECRET_KEY: the key when alone, an old key once QUILLSIGN_SECRET_KEY is set', () => {
    const sso = key()
    const ssoOnly = loadSecretBox({ QUILLSIGN_SSO_SECRET_KEY: sso }, prod)
    expect(ssoOnly).toMatchObject({ configured: true, source: 'QUILLSIGN_SSO_SECRET_KEY' })
    const sealed = ssoOnly.seal('client-secret', 'sso_1')
    const both = loadSecretBox({ QUILLSIGN_SECRET_KEY: key(), QUILLSIGN_SSO_SECRET_KEY: sso }, prod)
    expect(both.source).toBe('QUILLSIGN_SECRET_KEY')
    expect(both.open(sealed, 'sso_1')).toEqual({ plain: 'client-secret', stale: true })
    const old = key()
    const viaSsoPrevious = loadSecretBox({ QUILLSIGN_SECRET_KEY: key(), QUILLSIGN_SSO_SECRET_KEY_PREVIOUS: old }, prod)
    expect(viaSsoPrevious.open(loadSecretBox({ QUILLSIGN_SECRET_KEY: old }, prod).seal('p', 'q'), 'q').stale).toBe(true)
    expect(() => loadSecretBox({ QUILLSIGN_SSO_SECRET_KEY: 'bad' }, prod)).toThrow(/QUILLSIGN_SSO_SECRET_KEY must be 32 bytes/)
  })
})

describe('openStored', () => {
  it('passes legacy plaintext through and asks for a reseal', () => {
    const box = loadSecretBox({ QUILLSIGN_SECRET_KEY: key() }, prod)
    expect(isSealed('whsec_' + randomBytes(32).toString('base64url'))).toBe(false)
    expect(isSealed('Splunk abc123')).toBe(false)
    expect(openStored(box, 'whsec_plain', 'a')).toEqual({ plain: 'whsec_plain', reseal: true })
    expect(openStored(box, box.seal('whsec_x', 'a'), 'a')).toEqual({ plain: 'whsec_x', reseal: false })
  })
})
