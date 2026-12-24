import type { RetentionPolicy, RetentionPolicyView } from '@quillsign/core'
import { placeLegalHoldRequestSchema, releaseLegalHoldRequestSchema, updateRetentionPolicyRequestSchema } from '@quillsign/core/api/schemas'
import { LegalHoldSchema, WorkspaceRetentionSchema, type ApiFragment, type OperationSpec } from '@quillsign/server/plugin-api'
import { z } from 'zod'
import { listHoldsQuerySchema } from '../retention/routes'

// API description of the ee retention routes (task #100, decision commercial:retention). The community
// routes (/api/retention, /api/envelopes/:id/retention, /api/retention/run) are in modules/openapi/paths/retention.ts.

const operations: OperationSpec[] = [
  {
    method: 'get', path: '/api/ee/retention/policy', tag: 'Retention', auth: 'user',
    summary: 'Get the retention policy',
    description: 'Any member. The active policy (null = the plan default applies), the effective settings and every change, newest first. Readable without the entitlement.',
    responses: { 200: { json: 'RetentionPolicyView', description: 'Policy, effective settings and history.' } },
  },
  {
    method: 'put', path: '/api/ee/retention/policy', tag: 'Retention', auth: 'user', feature: 'retention_policies',
    summary: 'Set the retention policy',
    description: 'Owner or admin. `days` keeps finished envelopes\' files that many days (1 to 36500) after they finish, `forever` keeps them, `plan` removes the policy. A policy can shorten the plan\'s retention but never extend it. Senders are emailed before any purge, and a purge never happens before the date in that email.',
    body: { json: 'UpdateRetentionPolicyRequest' },
    responses: { 200: { json: 'RetentionPolicyView', description: 'The updated policy view.' } },
    errors: ['forbidden'],
  },
  {
    method: 'get', path: '/api/ee/retention/holds', tag: 'Retention', auth: 'user',
    summary: 'List legal holds',
    description: 'Owner or admin of the active workspace. `status=active` (default) or `all` (released holds too), newest first, at most 500.',
    query: 'LegalHoldListQuery',
    responses: { 200: { json: 'LegalHoldList', description: 'Legal holds with envelope titles.' } },
    errors: ['forbidden'],
  },
  {
    method: 'get', path: '/api/ee/retention/envelopes/:id/holds', tag: 'Retention', auth: 'user',
    summary: 'Get an envelope\'s legal hold history',
    description: 'Anyone who can read the envelope. Every hold placed on it, newest first.',
    responses: { 200: { json: 'EnvelopeLegalHolds', description: 'Holds of the envelope.' } },
  },
  {
    method: 'put', path: '/api/ee/retention/envelopes/:id/hold', tag: 'Retention', auth: 'user', feature: 'legal_hold',
    summary: 'Place a legal hold',
    description: 'Owner or admin of the envelope\'s workspace. While the hold is active the envelope\'s files are never purged and the envelope cannot be deleted (409 `legal_hold`). Recorded in the envelope audit trail and the organization audit log. `conflict` if a hold is already active; `invalid_state` if the files were already purged.',
    body: { json: 'PlaceLegalHoldRequest' },
    responses: { 201: { json: 'LegalHold', description: 'The new hold.' } },
    errors: ['forbidden', 'conflict', 'invalid_state'],
  },
  {
    method: 'delete', path: '/api/ee/retention/envelopes/:id/hold', tag: 'Retention', auth: 'user',
    summary: 'Release a legal hold',
    description: 'Owner or admin of the envelope\'s workspace. Works without the entitlement, so a workspace that changed plan can still release holds. The body is optional. Retention resumes, with a new warning email before any purge.',
    body: { json: 'ReleaseLegalHoldRequest' },
    responses: { 200: { json: 'LegalHold', description: 'The released hold.' } },
    errors: ['forbidden'],
  },
]

const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })

const RetentionPolicySchema = z.object({
  id: z.string(),
  mode: z.enum(['plan', 'days', 'forever']).meta({ description: '`plan` = the policy was removed.' }),
  days: z.number().int().nullable(),
  createdAt: dateTime,
  createdBy: z.object({ id: z.string().nullable(), label: z.string() }),
}) satisfies z.ZodType<RetentionPolicy>

const RetentionPolicyViewSchema = z.object({
  policy: RetentionPolicySchema.nullable(),
  effective: WorkspaceRetentionSchema,
  history: z.array(RetentionPolicySchema),
}) satisfies z.ZodType<RetentionPolicyView>

export const retentionFragment: ApiFragment = {
  operations,
  requestSchemas: {
    UpdateRetentionPolicyRequest: updateRetentionPolicyRequestSchema,
    PlaceLegalHoldRequest: placeLegalHoldRequestSchema,
    ReleaseLegalHoldRequest: releaseLegalHoldRequestSchema,
    LegalHoldListQuery: listHoldsQuerySchema,
  },
  responseSchemas: {
    RetentionPolicy: RetentionPolicySchema,
    RetentionPolicyView: RetentionPolicyViewSchema,
    LegalHoldList: z.object({ items: z.array(LegalHoldSchema.extend({ envelopeTitle: z.string() })) }),
    EnvelopeLegalHolds: z.object({ items: z.array(LegalHoldSchema) }),
  },
}
