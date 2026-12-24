import type { ErrorCode } from '@quillsign/core'
import { ERROR_STATUS } from '@quillsign/core/errors'
import { z } from 'zod'
import { COMMUNITY_FRAGMENTS } from './paths/index'
import type { ApiFragment, AuthKind, OperationSpec, ParamSpec, SuccessBody, TagName } from './types'

// Builds the OpenAPI 3.1 document from API fragments (community paths/*.ts + plugin fragments) and their zod
// components. Pure: no app, no I/O.

type Json = Record<string, unknown>

export interface BuildOptions {
  version: string
  /** Public origin (APP_URL); becomes servers[0]. */
  serverUrl?: string
  /** Live route keys (`routeKey`); when given, only operations the server actually serves are listed. */
  served?: ReadonlySet<string>
  /** Defaults to the community fragments; add plugin fragments with `fragmentsFor(plugins)`. */
  fragments?: readonly ApiFragment[]
}

/** Community fragments plus the fragment of every plugin that has one (marked edition 'ee'). */
export function fragmentsFor(plugins: readonly { openapi?: ApiFragment }[] = []): ApiFragment[] {
  const extra = plugins.flatMap((p) => (p.openapi ? [{ ...p.openapi, operations: p.openapi.operations.map((op) => ({ edition: 'ee' as const, ...op })) }] : []))
  return [...COMMUNITY_FRAGMENTS, ...extra]
}

export function operationsOf(fragments: readonly ApiFragment[]): OperationSpec[] {
  return fragments.flatMap((f) => f.operations)
}

const REF = '#/components/schemas/'

export const TAGS: { name: TagName; description: string }[] = [
  { name: 'Envelopes', description: 'An envelope is one signing request: documents, recipients, fields, status. Lifecycle: draft → sent → completed | declined | voided | expired.' },
  { name: 'Documents', description: 'PDFs in a draft envelope.' },
  { name: 'Recipients', description: 'Signers and CC recipients. Saved as a full list; corrections and reminders after sending.' },
  { name: 'Fields', description: 'Signature, initials, name, email, date, text and checkbox boxes placed on document pages for a signer.' },
  { name: 'Sending', description: 'Send, void, and get your own signing link.' },
  { name: 'Downloads', description: 'Original documents, the completed PDF and the certificate of completion.' },
  { name: 'Audit', description: 'Hash-chained audit trail of every envelope.' },
  { name: 'Verification', description: 'Public check that a document was issued by this server.' },
  { name: 'Templates', description: 'Reusable documents with role placeholders and fields; create envelopes from them.' },
  { name: 'Reminders', description: 'Automatic reminder schedules per envelope.' },
  { name: 'Webhooks', description: 'Signed HTTP callbacks when envelopes change. See the event list in docs/API.md.' },
  { name: 'Retention', description: 'How long documents are kept before they are purged.' },
  { name: 'Signing', description: 'Recipient endpoints, authorised by the token in the emailed signing link. Used by the signing page and embedded signing.' },
  { name: 'Entitlements', description: 'Plans, features and limits of the workspace.' },
  { name: 'API keys', description: 'Create and revoke keys (browser session only).' },
  { name: 'Workspaces', description: 'Personal and team workspaces.' },
  { name: 'Account', description: 'Browser-session endpoints used by the web app (sign up, log in, profile).' },
  { name: 'Bulk send', description: 'Send one template to many recipients from a CSV (commercial).' },
  { name: 'Embedded signing', description: 'Signing sessions inside your own application (commercial).' },
  { name: 'SMS verification', description: 'Second factor for signers by text message (commercial).' },
  { name: 'Teams', description: 'Team workspaces, members and invitations (commercial).' },
  { name: 'Single sign-on', description: 'OpenID Connect sign-in for a workspace (commercial).' },
  { name: 'Organization audit log', description: 'Workspace-wide security and admin events, export and streaming (commercial).' },
  { name: 'Analytics', description: 'Workspace signing metrics (commercial).' },
  { name: 'Branding', description: 'Workspace logo and accent colour (commercial).' },
  { name: 'Billing', description: 'Cloud billing (commercial).' },
  { name: 'Administration', description: 'Instance operator endpoints (commercial).' },
  { name: 'Meta', description: 'Health and this documentation.' },
]

const PARAMS: Record<string, ParamSpec> = {
  docId: { description: 'Document id.' },
  rid: { description: 'Recipient id.' },
  token: { description: 'Signer token from the emailed signing link (…/sign/<token>). Treat it like a password.' },
  workspaceId: { description: 'Workspace id.' },
  recipientId: { description: 'Recipient id.' },
  userId: { description: 'User id.' },
  sessionId: { description: 'Session id.' },
  invitationId: { description: 'Invitation id.' },
  deliveryId: { description: 'Delivery id.' },
}

const DESCRIPTION = `Quillsign REST API. JSON in and out; times are ISO 8601 UTC; ids are opaque strings.

**Authentication.** Send an API key as \`Authorization: Bearer qs_…\` (create one in Settings → API keys).
A key acts as the user who created it, inside that user's workspace at creation time. The browser app uses the
\`qs_session\` cookie plus an \`X-CSRF-Token\` header on mutations; that scheme is listed for completeness.
Signer endpoints (\`/api/sign/{token}\`) are authorised by the token in the emailed link.

**Errors.** Every non-2xx response is \`{"error": {"code", "message", "details"?}}\`. Branch on \`code\`, not on the
message. \`422 validation_failed\` lists \`{path, message}\` issues; \`422 send_blocked\` lists send problems;
\`402 feature_locked\` / \`quota_exceeded\` mean the plan does not allow it. Ids from other workspaces are \`404\`.

**Limits.** API keys are limited per workspace per UTC day (\`api_requests_per_day\` in entitlements); over the limit
you get \`429 rate_limited\` with \`Retry-After\`. Upload size is limited by the server (default 25 MB per PDF).

**Pagination.** List endpoints return \`{items, nextCursor}\`; pass \`cursor\` until \`nextCursor\` is null.`

const ID_OWNERS: Record<string, string> = {
  envelopes: 'Envelope id.', templates: 'Template id.', webhooks: 'Webhook endpoint id.', 'api-keys': 'API key id.',
  workspaces: 'Workspace id.', 'bulk-sends': 'Bulk send id.', sinks: 'Audit log sink id.',
}

/** What `:id` names: the collection segment right before it. */
function idDescription(path: string): string {
  const segs = path.split('/')
  const before = segs[segs.indexOf(':id') - 1] ?? ''
  return ID_OWNERS[before] ?? 'Id.'
}

export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`
}

export function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}')
}

function operationId(op: OperationSpec): string {
  const words = op.path
    .replace(/^\/api\//, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => (seg.startsWith(':') ? `by-${seg.slice(1)}` : seg))
    .join('-')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  return [op.method, ...words].map((w, i) => (i === 0 ? w : w[0]!.toUpperCase() + w.slice(1))).join('')
}

/** zod registry -> { Name: JSON Schema } with cross-component $refs. */
function componentsFrom(schemas: Record<string, z.ZodType>, io: 'input' | 'output'): Record<string, Json> {
  const registry = z.registry<{ id: string }>()
  for (const [id, schema] of Object.entries(schemas)) registry.add(schema, { id })
  const out = z.toJSONSchema(registry, { io, unrepresentable: 'any', uri: (id) => `${REF}${id}` }) as { schemas: Record<string, Json> }
  const result: Record<string, Json> = {}
  for (const [name, schema] of Object.entries(out.schemas)) {
    const { $schema: _s, $id: _i, ...rest } = schema
    result[name] = rest
  }
  return result
}

function mergeUnique(maps: (Record<string, z.ZodType> | undefined)[], into: Record<string, z.ZodType>, taken: Set<string>) {
  for (const map of maps) {
    for (const [name, schema] of Object.entries(map ?? {})) {
      if (taken.has(name)) throw new Error(`openapi: component schema "${name}" is defined twice; pick another name`)
      taken.add(name)
      into[name] = schema
    }
  }
}

/** Every component schema of the fragments, as JSON Schema 2020-12. */
export function componentSchemas(fragments: readonly ApiFragment[]): Record<string, Json> {
  const taken = new Set<string>()
  const requests: Record<string, z.ZodType> = {}
  const responses: Record<string, z.ZodType> = {}
  mergeUnique(fragments.map((f) => f.requestSchemas), requests, taken)
  mergeUnique(fragments.map((f) => f.responseSchemas), responses, taken)
  return { ...componentsFrom(requests, 'input'), ...componentsFrom(responses, 'output') }
}

function errorCodesFor(op: OperationSpec): ErrorCode[] {
  const codes = new Set<ErrorCode>(op.errors ?? [])
  const authed: AuthKind[] = ['user', 'session', 'admin']
  if (authed.includes(op.auth)) {
    codes.add('unauthenticated')
    if (op.method !== 'get') codes.add('csrf_failed')
    if (op.auth !== 'session') codes.add('rate_limited') // API key daily quota
    if (op.auth !== 'user') codes.add('forbidden')
    if (/:[A-Za-z]/.test(op.path)) codes.add('not_found')
  }
  if (op.feature) codes.add('feature_locked')
  if (op.query || (op.body && typeof op.body === 'object' && 'json' in op.body)) codes.add('validation_failed')
  if (op.body && op.body !== 'none') {
    if (typeof op.body === 'object' && 'json' in op.body) codes.add('bad_request')
    codes.add('unsupported_media_type')
  }
  return [...codes]
}

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad request', 401: 'Not authenticated', 402: 'Not included in the plan', 403: 'Forbidden', 404: 'Not found',
  409: 'Conflict with the current state', 410: 'Gone', 413: 'Payload too large', 415: 'Unsupported media type',
  422: 'Unprocessable', 423: 'Locked', 429: 'Too many requests', 500: 'Server error',
}

function errorResponses(op: OperationSpec): Record<string, Json> {
  const byStatus = new Map<number, ErrorCode[]>()
  for (const code of errorCodesFor(op)) {
    const status = ERROR_STATUS[code]
    byStatus.set(status, [...(byStatus.get(status) ?? []), code])
  }
  const out: Record<string, Json> = {}
  for (const status of [...byStatus.keys()].sort((a, b) => a - b)) {
    const codes = byStatus.get(status)!.sort()
    const res: Json = {
      description: `${STATUS_TEXT[status] ?? 'Error'}: ${codes.map((c) => `\`${c}\``).join(', ')}.`,
      content: { 'application/json': { schema: { $ref: `${REF}ApiError` } } },
      'x-error-codes': codes,
    }
    if (status === 429) res.headers = { 'Retry-After': { description: 'Seconds to wait before retrying.', schema: { type: 'integer' } } }
    out[String(status)] = res
  }
  return out
}

function successResponse(body: SuccessBody): Json {
  if ('json' in body) return { description: body.description, content: { 'application/json': { schema: { $ref: `${REF}${body.json}` } } } }
  if ('jsonInline' in body) return { description: body.description, content: { 'application/json': { schema: body.jsonInline } } }
  if ('pdf' in body) {
    return {
      description: body.pdf,
      headers: { 'Content-Disposition': { description: 'attachment; filename*=UTF-8\'\'…', schema: { type: 'string' } } },
      content: { 'application/pdf': { schema: { type: 'string', contentMediaType: 'application/pdf' } } },
    }
  }
  if ('image' in body) return { description: body.image, content: { 'image/*': { schema: { type: 'string', contentMediaType: 'image/png' } } } }
  if ('file' in body) return { description: body.file.description, content: { [body.file.contentType]: { schema: { type: 'string', contentMediaType: body.file.contentType } } } }
  if ('redirect' in body) return { description: body.redirect, headers: { Location: { description: 'Where the browser goes next.', schema: { type: 'string' } } } }
  return { description: body.empty }
}

function security(op: OperationSpec): Json[] {
  const mutation = op.method !== 'get'
  const cookie: Json = mutation ? { SessionCookie: [], CsrfToken: [] } : { SessionCookie: [] }
  switch (op.auth) {
    case 'user':
    case 'admin':
      return [{ ApiKey: [] }, cookie]
    case 'session':
      return [cookie]
    default:
      return []
  }
}

function buildOperation(op: OperationSpec, components: Record<string, Json>): Json {
  const params: Json[] = []
  for (const [, name] of op.path.matchAll(/:([A-Za-z0-9_]+)/g)) {
    const spec = op.params?.[name!] ?? (name === 'id' ? { description: idDescription(op.path) } : PARAMS[name!]) ?? { description: name! }
    params.push({ name, in: 'path', required: true, description: spec.description, schema: { type: 'string' } })
  }
  if (op.query) {
    const q = components[op.query] as { properties?: Record<string, Json>; required?: string[] }
    for (const [name, schema] of Object.entries(q.properties ?? {})) {
      params.push({ name, in: 'query', required: q.required?.includes(name) ?? false, schema })
    }
  }

  const out: Json = {
    operationId: operationId(op),
    tags: [op.tag],
    summary: op.summary,
    ...(op.description ? { description: op.description } : {}),
    security: security(op),
    'x-quillsign-auth': op.auth,
    ...(op.feature ? { 'x-quillsign-feature': op.feature } : {}),
    ...(op.edition ? { 'x-quillsign-edition': op.edition } : {}),
  }
  if (params.length) out.parameters = params

  const body = op.body
  if (body === 'emptyJson') {
    out.requestBody = { required: true, description: 'Send an empty JSON object.', content: { 'application/json': { schema: { type: 'object', maxProperties: 0 } } } }
  } else if (body && body !== 'none' && 'json' in body) {
    out.requestBody = { required: true, content: { 'application/json': { schema: { $ref: `${REF}${body.json}` } } } }
  } else if (body && body !== 'none' && 'multipart' in body) {
    const m = body.multipart
    out.requestBody = {
      required: true,
      content: {
        'multipart/form-data': {
          schema: {
            type: 'object',
            properties: { [m.field]: { type: 'string', contentMediaType: m.accept[0], description: m.description } },
            required: [m.field],
          },
          encoding: { [m.field]: { contentType: m.accept.join(', ') } },
        },
      },
    }
  }

  const responses: Record<string, Json> = {}
  for (const [status, res] of Object.entries(op.responses)) if (res) responses[status] = successResponse(res)
  Object.assign(responses, errorResponses(op))
  out.responses = responses
  return out
}

/** Components reachable from `root` through $refs. */
function reachable(root: unknown, components: Record<string, Json>): Set<string> {
  const seen = new Set<string>()
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string' && v.startsWith(REF)) {
        const name = v.slice(REF.length)
        if (!seen.has(name)) {
          seen.add(name)
          walk(components[name])
        }
      } else walk(v)
    }
  }
  walk(root)
  return seen
}

export function buildOpenApiDocument(opts: BuildOptions): Json {
  const fragments = opts.fragments ?? COMMUNITY_FRAGMENTS
  const components = componentSchemas(fragments)
  const operations = operationsOf(fragments).filter((op) => !op.hidden && (!opts.served || opts.served.has(routeKey(op.method, op.path))))
  const paths: Record<string, Record<string, Json>> = {}
  for (const op of operations) {
    const p = toOpenApiPath(op.path)
    paths[p] ??= {}
    paths[p][op.method] = buildOperation(op, components)
  }
  const used = reachable(paths, components)
  const schemas = Object.fromEntries(Object.entries(components).filter(([name]) => used.has(name)))
  const usedTags = new Set(Object.values(paths).flatMap((ops) => Object.values(ops).map((o) => (o.tags as string[])[0]!)))

  return {
    openapi: '3.1.0',
    jsonSchemaDialect: 'https://spec.openapis.org/oas/3.1/dialect/base',
    info: {
      title: 'Quillsign API',
      version: opts.version,
      description: DESCRIPTION,
      license: { name: 'AGPL-3.0-only', identifier: 'AGPL-3.0-only' },
    },
    ...(opts.serverUrl ? { servers: [{ url: opts.serverUrl }] } : {}),
    tags: [
      ...TAGS.filter((t) => usedTags.has(t.name)),
      ...[...usedTags].filter((name) => !TAGS.some((t) => t.name === name)).map((name) => ({ name })),
    ],
    paths,
    components: {
      schemas,
      securitySchemes: {
        ApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'qs_…', description: 'API key from Settings → API keys.' },
        SessionCookie: { type: 'apiKey', in: 'cookie', name: 'qs_session', description: 'Browser session (web app).' },
        CsrfToken: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token', description: 'AuthSession.csrfToken; required with the session cookie on mutations.' },
      },
    },
  }
}
