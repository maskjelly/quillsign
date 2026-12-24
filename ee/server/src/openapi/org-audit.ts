import type {
  OrgAuditChainStatus, OrgAuditEvent, OrgAuditEventTypes, OrgAuditList, OrgAuditRetention, OrgAuditSink, OrgAuditSinkList,
  OrgAuditSinkTestResult, OrgAuditSinkWithSecret,
} from '@quillsign/core'
import type { ApiFragment, OperationSpec } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { listSchema } from '../org-audit/query'
import { ORG_AUDIT_RETENTION_MAX_DAYS, ORG_AUDIT_RETENTION_MIN_DAYS, updateOrgAuditRetentionSchema } from '../org-audit/retention'
import { exportSchema } from '../org-audit/routes'
import { createSinkSchema, updateSinkSchema } from '../org-audit/sinks/service'

// API description of the ee org-audit routes (decision platform:openapi). Routes: ../org-audit/routes.ts;
// response shapes: @quillsign/core api/org-audit.ts.

// ---- request schemas: the route validators, with field descriptions added ----

const filterDocs = {
  type: listSchema.shape.type.describe('Comma-separated event types, at most 30. A trailing `.*` matches an area (auth.*).'),
  actor: listSchema.shape.actor.describe('Comma-separated user or API key ids.'),
  target: listSchema.shape.target.describe('Comma-separated target ids.'),
  from: listSchema.shape.from.describe('ISO 8601 datetime, inclusive.'),
  to: listSchema.shape.to.describe('ISO 8601 datetime, exclusive.'),
  q: listSchema.shape.q.describe('Text search in actor label, target label, event type and IP.'),
}
const OrgAuditListQuery = listSchema.extend({
  ...filterDocs,
  cursor: listSchema.shape.cursor.describe('nextCursor of the previous page.'),
  limit: listSchema.shape.limit.describe('Page size.'),
})
const OrgAuditExportQuery = exportSchema.extend({ ...filterDocs, format: exportSchema.shape.format.describe('File format.') })

const sinkDocs = {
  url: createSinkSchema.shape.url.describe('https kind (required): collector URL, https only.'),
  format: createSinkSchema.shape.format.describe('https kind: JSON batch envelope (default) or one event per line.'),
  authHeaderName: createSinkSchema.shape.authHeaderName.describe('https kind: extra request header, e.g. Authorization. null removes it and its value.'),
  authHeaderValue: createSinkSchema.shape.authHeaderValue.describe('https kind: value of that header. Write-only.'),
  host: createSinkSchema.shape.host.describe('syslog kind (required): TLS host.'),
  port: createSinkSchema.shape.port.describe('syslog kind: TLS port, default 6514.'),
  caCert: createSinkSchema.shape.caCert.describe('syslog kind: PEM certificate of a private CA. Write-only.'),
}
const CreateOrgAuditSinkRequest = createSinkSchema.extend({
  ...sinkDocs,
  startFrom: createSinkSchema.shape.startFrom.describe('`now` (default) sends only new events; `beginning` backfills the whole log.'),
})
const UpdateOrgAuditSinkRequest = updateSinkSchema.extend(sinkDocs)

// ---- response schemas ----

const id = z.string()
const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const hash = z.string().meta({ description: 'SHA-256, hex.' })
const int = z.number().int()

const OrgAuditEventSchema = z.object({
  id,
  seq: int.meta({ description: 'Per-workspace sequence number, 1-based and gap-free.' }),
  type: z.string().meta({ description: '<area>.<action>, e.g. api_key.created.' }),
  outcome: z.enum(['success', 'failure']),
  actor: z.object({
    type: z.enum(['user', 'api_key', 'system', 'anonymous']),
    userId: id.nullable(),
    apiKeyId: id.nullable(),
    label: z.string(),
  }),
  target: z.object({ type: z.string(), id, label: z.string().nullable() }).nullable(),
  data: z.record(z.string(), z.unknown()).meta({ description: 'Event-specific details.' }),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  occurredAt: dateTime,
  prevHash: hash,
  hash,
}) satisfies z.ZodType<OrgAuditEvent>

const OrgAuditListSchema = z.object({
  items: z.array(OrgAuditEventSchema),
  nextCursor: z.string().nullable(),
}) satisfies z.ZodType<OrgAuditList>

const OrgAuditEventTypesSchema = z.object({ types: z.array(z.string()) }) satisfies z.ZodType<OrgAuditEventTypes>

const OrgAuditChainStatusSchema = z.object({
  valid: z.boolean(),
  brokenAtSeq: int.nullable().meta({ description: 'First sequence number that fails the check; null when valid.' }),
  headHash: hash.meta({ description: 'Hash of the last event that verified.' }),
  count: int.meta({ description: 'Number of events that verified (the retained ones).' }),
  trimmedBefore: dateTime.nullable().meta({ description: 'Events that occurred before this time were removed by retention; null = none removed.' }),
  trimmedThroughSeq: int.meta({ description: 'Sequence number of the last removed event (0 = none); verification starts after it, from its hash.' }),
}) satisfies z.ZodType<OrgAuditChainStatus>

const OrgAuditRetentionSchema = z.object({
  mode: z.enum(['default', 'days', 'forever']).meta({ description: '`default` = the deployment default applies.' }),
  retentionDays: int.nullable().meta({ description: 'Effective window in days; null = kept forever.' }),
  defaultDays: int.nullable().meta({ description: 'Deployment default: 365 days on Quillsign Cloud; self-hosted keeps forever unless ORG_AUDIT_RETENTION_DAYS is set.' }),
  minDays: int,
  maxDays: int,
  updatedAt: dateTime.nullable(),
  updatedBy: z.object({ id: id.nullable(), label: z.string() }).nullable(),
  trimmedBefore: dateTime.nullable().meta({ description: 'Events before this time have been removed; null = none yet.' }),
  trimmedThroughSeq: int.meta({ description: 'Sequence number of the last removed event (0 = none).' }),
}) satisfies z.ZodType<OrgAuditRetention>

const UpdateOrgAuditRetentionRequest = updateOrgAuditRetentionSchema

const OrgAuditSinkSchema = z.object({
  id,
  name: z.string(),
  kind: z.enum(['https', 'syslog']),
  enabled: z.boolean(),
  url: z.string().nullable(),
  format: z.enum(['json', 'ndjson']).nullable(),
  authHeaderName: z.string().nullable(),
  hasAuthHeaderValue: z.boolean(),
  secretPrefix: z.string().nullable().meta({ description: 'First characters of the signing secret (https kind).' }),
  host: z.string().nullable(),
  port: int.nullable(),
  hasCaCert: z.boolean(),
  cursorSeq: int.meta({ description: 'Sequence number of the last delivered event.' }),
  pendingCount: int.meta({ description: 'Events after the cursor, not yet delivered.' }),
  lastDeliveredAt: dateTime.nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: dateTime.nullable(),
  consecutiveFailures: int,
  nextAttemptAt: dateTime.nullable().meta({ description: 'Earliest next attempt while backing off.' }),
  createdAt: dateTime,
  updatedAt: dateTime,
}) satisfies z.ZodType<OrgAuditSink>

const OrgAuditSinkListSchema = z.object({ items: z.array(OrgAuditSinkSchema) }) satisfies z.ZodType<OrgAuditSinkList>

const OrgAuditSinkWithSecretSchema = z.object({
  sink: OrgAuditSinkSchema,
  secret: z.string().nullable().meta({ description: 'Signing secret (qsaudit_…), shown only in this response; null for syslog.' }),
}) satisfies z.ZodType<OrgAuditSinkWithSecret>

const OrgAuditSinkTestResultSchema = z.object({
  ok: z.boolean(),
  status: int.nullable().meta({ description: 'HTTP status from the collector (https kind).' }),
  error: z.string().nullable(),
  ms: int.meta({ description: 'Duration of the attempt in milliseconds.' }),
}) satisfies z.ZodType<OrgAuditSinkTestResult>

// ---- operations ----

const DELIVERY = `Delivery is at-least-once and in order, in batches of up to 100 events; de-duplicate on the event \`id\`. Failures back off from 30 seconds to 1 hour and retry indefinitely. Delivery pauses while the workspace lacks the entitlement. Each event is the audit event plus \`source: "quillsign"\` and \`workspaceId\`.

kind \`https\`: a POST with \`Quillsign-Signature: t=<unix seconds>,v1=<hex>\`, where v1 = HMAC-SHA256(secret, "<t>.<raw body>"), plus Quillsign-Delivery and Quillsign-Sink headers. Format \`json\` is \`{source, sinkId, deliveryId, sentAt, events}\`; \`ndjson\` is one event per line. Any 2xx is success; redirects are not followed. Private network addresses are refused unless a self-hosted operator allows them.

kind \`syslog\`: RFC 5424 messages over TLS with RFC 5425 octet-counting framing; the message is the event JSON. Not signed, and there is no application-level acknowledgement.`

const common = { tag: 'Organization audit log', feature: 'org_audit_log' } as const
const read = { ...common, auth: 'user', errors: ['forbidden'] } satisfies Partial<OperationSpec>
const sink = { ...common, auth: 'session' } as const
const sinkId = { id: { description: 'Destination id (oas_…).' } }

const operations: OperationSpec[] = [
  {
    ...read, method: 'get', path: '/api/ee/audit-log',
    summary: 'List organization audit events',
    description: 'Workspace owners and admins only. Newest first; pass nextCursor as `cursor` for the next page. API keys may read, so a SIEM can pull.',
    query: 'OrgAuditListQuery',
    responses: { 200: { json: 'OrgAuditList', description: 'A page of events.' } },
  },
  {
    ...read, method: 'get', path: '/api/ee/audit-log/event-types',
    summary: 'List audit event types',
    description: 'Workspace owners and admins only. The known values of `type`, for filters.',
    responses: { 200: { json: 'OrgAuditEventTypes', description: 'Event types.' } },
  },
  {
    ...read, method: 'get', path: '/api/ee/audit-log/export',
    summary: 'Export organization audit events',
    description: 'Workspace owners and admins only. Streams every matching event, oldest first. The export is itself recorded (audit_log.exported).',
    query: 'OrgAuditExportQuery',
    responses: {
      200: { file: { contentType: 'text/csv', description: 'An attachment: CSV with spreadsheet formulas neutralised (text/csv), or with `format=jsonl` one audit event as JSON per line (application/x-ndjson).' } },
    },
  },
  {
    ...read, method: 'get', path: '/api/ee/audit-log/verify',
    summary: 'Verify the audit log hash chain',
    description: 'Workspace owners and admins only. Recomputes the SHA-256 chain over the whole log and checks it against the separately stored head, so removed trailing events are detected. After a retention purge the check starts from the hash of the last removed event, which must match the newest `audit_log.purged` event, and the result reports `trimmedBefore`. A broken chain is a 200 with `valid: false`.',
    responses: { 200: { json: 'OrgAuditChainStatus', description: 'Result of the check.' } },
  },
  {
    ...read, method: 'get', path: '/api/ee/audit-log/retention',
    summary: 'Get audit log retention',
    description: 'Workspace owners and admins only. How long events are kept and what has been removed so far.',
    responses: { 200: { json: 'OrgAuditRetention', description: 'The retention setting.' } },
  },
  {
    ...common, auth: 'session', errors: ['forbidden'], method: 'put', path: '/api/ee/audit-log/retention',
    summary: 'Set audit log retention',
    description: `Workspace owners and admins only, signed in (not API keys). \`mode: days\` keeps events for \`days\` (${ORG_AUDIT_RETENTION_MIN_DAYS}-${ORG_AUDIT_RETENTION_MAX_DAYS}); \`forever\` never removes them; \`default\` returns to the deployment default. The retention job removes older events from the start of the log, at most once a day, and records \`audit_log.purged\` with the hash of the last removed event, so the remaining log still verifies. The change is recorded as \`audit_log.retention_updated\`.`,
    body: { json: 'UpdateOrgAuditRetentionRequest' },
    responses: { 200: { json: 'OrgAuditRetention', description: 'The new setting.' } },
  },
  {
    ...sink, method: 'get', path: '/api/ee/audit-log/sinks',
    summary: 'List SIEM destinations',
    description: 'Workspace owners and admins only. Secrets, header values and CA certificates are never returned.',
    responses: { 200: { json: 'OrgAuditSinkList', description: 'Destinations with their delivery state.' } },
  },
  {
    ...sink, method: 'post', path: '/api/ee/audit-log/sinks',
    summary: 'Add a SIEM destination',
    description: `Workspace owners and admins only; at most 5 per workspace.\n\n${DELIVERY}`,
    body: { json: 'CreateOrgAuditSinkRequest' },
    responses: { 201: { json: 'OrgAuditSinkWithSecret', description: 'The destination and, for https, its signing secret.' } },
    errors: ['conflict'],
  },
  {
    ...sink, method: 'patch', path: '/api/ee/audit-log/sinks/:id',
    summary: 'Update a SIEM destination',
    description: 'Omitted fields keep their value; `kind` cannot change. Changing the URL, host or port, or re-enabling, clears the retry backoff.',
    params: sinkId,
    body: { json: 'UpdateOrgAuditSinkRequest' },
    responses: { 200: { json: 'OrgAuditSink', description: 'The updated destination.' } },
  },
  {
    ...sink, method: 'delete', path: '/api/ee/audit-log/sinks/:id',
    summary: 'Delete a SIEM destination',
    params: sinkId,
    responses: { 204: { empty: 'Deleted.' } },
  },
  {
    ...sink, method: 'post', path: '/api/ee/audit-log/sinks/:id/rotate-secret',
    summary: 'Rotate the signing secret',
    description: 'https destinations only (409 invalid_state for syslog). Later deliveries are signed with the new secret, which is shown once.',
    params: sinkId,
    body: 'none',
    responses: { 200: { json: 'OrgAuditSinkWithSecret', description: 'The destination and its new secret.' } },
    errors: ['invalid_state'],
  },
  {
    ...sink, method: 'post', path: '/api/ee/audit-log/sinks/:id/test',
    summary: 'Send a test event',
    description: 'Delivers one synthetic audit_log.sink_test event now; it is not stored and does not move the cursor. A failed delivery is still a 200, with `ok: false`.',
    params: sinkId,
    body: 'none',
    responses: { 200: { json: 'OrgAuditSinkTestResult', description: 'Outcome of the attempt.' } },
  },
]

export const orgAuditFragment: ApiFragment = {
  operations,
  requestSchemas: { OrgAuditListQuery, OrgAuditExportQuery, CreateOrgAuditSinkRequest, UpdateOrgAuditSinkRequest, UpdateOrgAuditRetentionRequest },
  responseSchemas: {
    OrgAuditEvent: OrgAuditEventSchema,
    OrgAuditList: OrgAuditListSchema,
    OrgAuditEventTypes: OrgAuditEventTypesSchema,
    OrgAuditChainStatus: OrgAuditChainStatusSchema,
    OrgAuditRetention: OrgAuditRetentionSchema,
    OrgAuditSink: OrgAuditSinkSchema,
    OrgAuditSinkList: OrgAuditSinkListSchema,
    OrgAuditSinkWithSecret: OrgAuditSinkWithSecretSchema,
    OrgAuditSinkTestResult: OrgAuditSinkTestResultSchema,
  },
}
