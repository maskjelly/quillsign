import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { silentLogger } from '../../platform/logger'
import { loadPlugins } from '../../platform/plugins'
import { createTestApp, type TestApp } from '../../testing'
import { signupAndLogin } from '../../testing/auth'
import { readyDraft, send, signer, tokenFor, verifyEmail } from '../envelopes/test-support'
import { RESPONSE_SCHEMAS, type ResponseSchemaName } from './components/responses'
import { coverage, stubFor } from './coverage'
import { buildOpenApiDocument, fragmentsFor, operationsOf, routeKey } from './document'
import type { ApiFragment, OperationSpec } from './types'

// API documentation contract (task #103). Fails when:
//  - the server mounts an /api route that has no entry in src/modules/openapi/paths/*.ts,
//  - an entry points at a route that does not exist (typo or removed endpoint),
//  - the generated OpenAPI document is malformed (dangling $ref, undeclared path parameter, duplicate operationId),
//  - real responses carry fields the documented schema does not have (or miss documented ones).
// To fix a failure, add/adjust the OperationSpec in paths/<area>.ts; `pnpm --filter @quillsign/server openapi`
// prints paste-ready stubs for undocumented routes.

type Json = Record<string, unknown>

// Billing routes only mount in cloud mode with every STRIPE_* variable set; fake ones are enough to mount them.
const STRIPE_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_openapi',
  STRIPE_WEBHOOK_SECRET: 'whsec_openapi',
  STRIPE_PRICE_PRO: 'price_openapi_pro',
  STRIPE_PRICE_TEAM: 'price_openapi_team',
}

let full: TestApp
let eeLoaded = false
let fragments: ApiFragment[] = []
let operations: OperationSpec[] = []

beforeAll(async () => {
  for (const [k, v] of Object.entries(STRIPE_ENV)) vi.stubEnv(k, v)
  const plugins = await loadPlugins(silentLogger)
  eeLoaded = plugins.length > 0
  fragments = fragmentsFor(plugins)
  operations = operationsOf(fragments)
  full = await createTestApp({ mode: 'cloud' }, { plugins })
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await full?.close()
})

describe('route coverage', () => {
  test('every mounted /api route has an OpenAPI entry', () => {
    const { undocumented } = coverage(full.app.routes, operations)
    const hint = undocumented.length
      ? `\nUndocumented routes. Describe them in apps/server/src/modules/openapi/paths/<area>.ts (community) or ee/server/src/openapi/<feature>.ts (ee):\n${undocumented.map(stubFor).join('\n')}\n`
      : ''
    expect(undocumented, hint).toEqual([])
  })

  test('every OpenAPI entry matches a mounted route', () => {
    const { unserved } = coverage(full.app.routes, operations)
    const stale = unserved.filter((op) => eeLoaded || op.edition !== 'ee').map((op) => routeKey(op.method, op.path))
    expect(stale, 'Documented but not mounted: fix the path/method in paths/*.ts or remove the entry.').toEqual([])
  })

  test('each route is documented once', () => {
    const keys = operations.map((op) => routeKey(op.method, op.path))
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([])
  })
})

describe('document', () => {
  // Everything documented (community + plugin fragments), not filtered by the live route table.
  let doc: Json
  let schemas: Record<string, Json>
  let paths: Record<string, Record<string, Json>>
  beforeAll(() => {
    doc = buildOpenApiDocument({ version: 'test', serverUrl: 'https://sign.example.com', fragments })
    schemas = (doc.components as { schemas: Record<string, Json> }).schemas
    paths = doc.paths as Record<string, Record<string, Json>>
  })

  test('is OpenAPI 3.1 with every $ref resolvable', () => {
    expect(doc.openapi).toBe('3.1.0')
    const refs: string[] = []
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (n && typeof n === 'object') for (const [k, v] of Object.entries(n)) k === '$ref' ? refs.push(String(v)) : walk(v)
    }
    walk(doc)
    expect(refs.length).toBeGreaterThan(20)
    const dangling = refs.filter((r) => !r.startsWith('#/components/schemas/') || !(r.slice('#/components/schemas/'.length) in schemas))
    expect(dangling).toEqual([])
  })

  test('path parameters are declared, operationIds unique, every operation has a success response', () => {
    const ids: string[] = []
    for (const [path, ops] of Object.entries(paths)) {
      const names = [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])
      for (const op of Object.values(ops)) {
        const declared = ((op.parameters as Json[] | undefined) ?? []).filter((p) => p.in === 'path').map((p) => p.name)
        expect(declared, path).toEqual(names)
        ids.push(String(op.operationId))
        expect(Object.keys(op.responses as Json).some((s) => s.startsWith('2')), `${path} has no 2xx`).toBe(true)
      }
    }
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('request schemas come from the zod validators (limits and enums included)', () => {
    const recipient = schemas.RecipientInput as { properties: Record<string, Json>; required: string[] }
    expect(recipient.properties.role).toMatchObject({ enum: ['signer', 'cc'] })
    expect(recipient.properties.name).toMatchObject({ maxLength: 120 })
    expect(recipient.required).toEqual(expect.arrayContaining(['name', 'email', 'role', 'routingOrder']))
    const send = paths['/api/envelopes/{id}/send']!.post as Json
    expect(send.security).toEqual([{ ApiKey: [] }, { SessionCookie: [], CsrfToken: [] }])
    expect(Object.keys(send.responses as Json)).toEqual(expect.arrayContaining(['200', '401', '404', '409', '422']))
  })

  test('hidden operations are not published', () => {
    expect(paths['/api/auth/admin-bootstrap']).toBeUndefined()
  })
})

describe('endpoints', () => {
  test('GET /api/openapi.json lists what this server serves', async () => {
    const res = await full.request('/api/openapi.json')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> }
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.paths['/api/envelopes/{id}/send']).toBeDefined()
    expect(doc.paths['/api/verify']).toBeDefined()
    if (eeLoaded) expect(doc.paths['/api/ee/branding']).toBeDefined()
  })

  test('a community-only server does not advertise commercial endpoints', async () => {
    const community = await createTestApp()
    try {
      const doc = (await (await community.request('/api/openapi.json')).json()) as { paths: Record<string, unknown> }
      expect(doc.paths['/api/envelopes']).toBeDefined()
      expect(Object.keys(doc.paths).filter((p) => p.startsWith('/api/ee/'))).toEqual([])
    } finally {
      await community.close()
    }
  })

  test('GET /api/docs is a self-contained HTML page under a strict CSP', async () => {
    const res = await full.request('/api/docs')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'none'")
    expect(csp).not.toContain('unsafe-inline')
    const html = await res.text()
    expect(html).toContain('Send for signature')
    expect(html).not.toMatch(/<script|https?:\/\/(?!sign\.example)[a-z0-9.-]+\/[^"]*\.(js|css)/i)
  })
})

describe('responses match the documented schemas', () => {
  /** Parsing strips unknown keys, so equality also catches fields the docs do not mention. */
  const expectShape = (name: ResponseSchemaName, body: unknown) => {
    const parsed = RESPONSE_SCHEMAS[name].safeParse(body)
    expect(parsed.success ? null : parsed.error.issues, `${name} does not match the response`).toBeNull()
    expect(parsed.data, `${name}: response has fields the documentation does not list`).toEqual(body)
  }

  test('sender and signer flow', async () => {
    const dana = await signupAndLogin(full)
    expectShape('AuthSession', dana.session)

    const draft = await dana.request('/api/envelopes', { method: 'POST', json: { title: 'Contract' } })
    expect(draft.status).toBe(201)
    expectShape('Envelope', await draft.json())

    const { envelope, doc } = await readyDraft(full, dana, [
      { name: 'Sam Signer', email: 'sam@example.com', role: 'signer', routingOrder: 1 },
      { name: 'Casey Copy', email: 'casey@example.com', role: 'cc', routingOrder: 2 },
    ])
    expectShape('DocumentInfo', doc)
    expectShape('Envelope', envelope)

    await verifyEmail(full, dana.user.id)
    expectShape('Envelope', await send(dana, envelope.id))
    expectShape('EnvelopeList', await (await dana.request('/api/envelopes?view=all')).json())
    expectShape('AuditTrail', await (await dana.request(`/api/envelopes/${envelope.id}/audit`)).json())
    expectShape('Entitlements', await (await dana.request('/api/entitlements')).json())
    expectShape('WorkspaceList', await (await dana.request('/api/workspaces')).json())

    const token = await tokenFor(full, 'sam@example.com')
    expectShape('SignerView', await (await signer(full, token)).json())

    expectShape('PlansResponse', await (await full.request('/api/plans')).json())
    expectShape('HealthResponse', await (await full.request('/api/health')).json())
    const verify = await full.request('/api/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sha256: doc.sha256 }),
    })
    expectShape('VerifyResult', await verify.json())
  })
})
