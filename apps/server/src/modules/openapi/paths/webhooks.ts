import type {
  CreateWebhookResponse, WebhookDelivery, WebhookDeliveryDetail, WebhookDeliveryList, WebhookEndpoint,
} from '@quillsign/core'
import { WEBHOOK_EVENT_TYPES } from '@quillsign/core/api/webhooks'
import { createWebhookRequestSchema, updateWebhookRequestSchema, webhookDeliveriesQuerySchema } from '@quillsign/core/api/schemas'
import { z } from 'zod'
import type { ApiFragment, OperationSpec } from '../types'

// /api/webhooks (task #105). Owner/admin of the active workspace. Community code; cloud plans gate writes
// and sends with the `webhooks` feature (Pro and up).

const SIGNING = `Each delivery is a JSON POST with \`Quillsign-Signature: t=<unix seconds>,v1=<hex>\`, where
v1 = HMAC-SHA256(secret, "<t>.<raw body>"). Reject timestamps older than 5 minutes and de-duplicate on the
event \`id\` (delivery is at-least-once). Other headers: Quillsign-Event-Id, Quillsign-Event-Type,
Quillsign-Delivery-Id, Quillsign-Delivery-Attempt. Any 2xx is success; redirects are not followed. Failed
deliveries are retried 8 times over about 1.7 days (1 min, 5 min, 30 min, 2 h, 5 h, 10 h, 24 h).`

const endpointParam = { id: { description: 'Webhook endpoint id (whk_…).' } }
const deliveryParams = { ...endpointParam, deliveryId: { description: 'Delivery id (whd_…).' } }

const webhookOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/webhooks', tag: 'Webhooks', auth: 'user',
    summary: 'List webhook endpoints',
    description: 'Readable without the entitlement, so a downgraded workspace still sees its endpoints. Secrets are never returned.',
    responses: { 200: { json: 'WebhookEndpointList', description: 'Endpoints of the active workspace.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/webhooks', tag: 'Webhooks', auth: 'user', feature: 'webhooks',
    summary: 'Create a webhook endpoint',
    description: `The signing secret is in the response once. URLs must be https in the cloud; private, loopback and link-local addresses are refused (checked again after DNS resolution on every delivery). At most 20 endpoints per workspace.\n\n${SIGNING}`,
    body: { json: 'CreateWebhookRequest' },
    responses: { 201: { json: 'CreateWebhookResponse', description: 'The endpoint and its signing secret.' } },
    errors: ['forbidden', 'conflict'],
  },
  {
    method: 'get', path: '/api/webhooks/:id', tag: 'Webhooks', auth: 'user',
    summary: 'Get a webhook endpoint',
    params: endpointParam,
    responses: { 200: { json: 'WebhookEndpoint', description: 'The endpoint (without its secret).' } },
    errors: ['forbidden'],
  },
  {
    method: 'patch', path: '/api/webhooks/:id', tag: 'Webhooks', auth: 'user', feature: 'webhooks',
    summary: 'Update a webhook endpoint',
    description: 'Change the URL, description, subscribed events or enabled flag. Omitted fields keep their value.',
    params: endpointParam,
    body: { json: 'UpdateWebhookRequest' },
    responses: { 200: { json: 'WebhookEndpoint', description: 'The updated endpoint.' } },
    errors: ['forbidden'],
  },
  {
    method: 'delete', path: '/api/webhooks/:id', tag: 'Webhooks', auth: 'user',
    summary: 'Delete a webhook endpoint',
    description: 'Also deletes its delivery log. Allowed without the entitlement.',
    params: endpointParam,
    responses: { 204: { empty: 'Deleted.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/webhooks/:id/rotate-secret', tag: 'Webhooks', auth: 'user', feature: 'webhooks',
    summary: 'Rotate the signing secret',
    description: 'The new secret signs every later attempt, including pending retries. Shown once.',
    params: endpointParam,
    body: 'emptyJson',
    responses: { 200: { json: 'CreateWebhookResponse', description: 'The endpoint and its new secret.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/webhooks/:id/test', tag: 'Webhooks', auth: 'user', feature: 'webhooks',
    summary: 'Send a test event',
    description: 'Sends a signed `webhook.test` event now (one attempt, no retries) and returns the logged delivery.',
    params: endpointParam,
    body: 'emptyJson',
    responses: { 200: { json: 'WebhookDeliveryDetail', description: 'The delivery with the response status and body excerpt.' } },
    errors: ['forbidden'],
  },
  {
    method: 'get', path: '/api/webhooks/:id/deliveries', tag: 'Webhooks', auth: 'user',
    summary: 'List deliveries',
    description: 'Newest first; kept for 30 days. Pass nextCursor as cursor for the next page.',
    params: endpointParam,
    query: 'WebhookDeliveriesQuery',
    responses: { 200: { json: 'WebhookDeliveryList', description: 'A page of deliveries.' } },
    errors: ['forbidden', 'bad_request'],
  },
  {
    method: 'get', path: '/api/webhooks/:id/deliveries/:deliveryId', tag: 'Webhooks', auth: 'user',
    summary: 'Get a delivery',
    params: deliveryParams,
    responses: { 200: { json: 'WebhookDeliveryDetail', description: 'The delivery with its request body and last response excerpt.' } },
    errors: ['forbidden'],
  },
  {
    method: 'post', path: '/api/webhooks/:id/deliveries/:deliveryId/retry', tag: 'Webhooks', auth: 'user', feature: 'webhooks',
    summary: 'Resend a delivery',
    description: 'Queues a settled delivery again; it is sent within seconds and retried on failure.',
    params: deliveryParams,
    body: 'emptyJson',
    responses: { 202: { json: 'WebhookDeliveryDetail', description: 'The re-queued delivery.' } },
    errors: ['forbidden'],
  },
]

// ---- schemas ----
const id = z.string().meta({ description: 'Opaque id.' })
const dateTime = z.string().meta({ format: 'date-time', description: 'ISO 8601 UTC timestamp.' })
const eventType = z.enum(WEBHOOK_EVENT_TYPES)

const WebhookEndpointSchema = z.object({
  id,
  url: z.string(),
  description: z.string().nullable(),
  events: z.array(eventType),
  enabled: z.boolean(),
  secretPrefix: z.string().meta({ description: 'First characters of the signing secret (whsec_…), to tell secrets apart.' }),
  createdAt: dateTime,
  updatedAt: dateTime,
}) satisfies z.ZodType<WebhookEndpoint>

const WebhookEndpointListSchema = z.object({ items: z.array(WebhookEndpointSchema) }) satisfies z.ZodType<{ items: WebhookEndpoint[] }>

const CreateWebhookResponseSchema = z.object({
  endpoint: WebhookEndpointSchema,
  secret: z.string().meta({ description: 'Signing secret (whsec_…). Shown once; store it to verify the Quillsign-Signature header.' }),
}) satisfies z.ZodType<CreateWebhookResponse>

const deliveryShape = {
  id,
  endpointId: id,
  eventId: id.meta({ description: 'Event id (whev_…), also in the payload and the Quillsign-Event-Id header; stable across retries.' }),
  eventType: z.enum([...WEBHOOK_EVENT_TYPES, 'webhook.test']),
  status: z.enum(['pending', 'succeeded', 'failed']),
  attempts: z.number().int(),
  nextAttemptAt: dateTime.nullable(),
  lastAttemptAt: dateTime.nullable(),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable().meta({ description: 'Last failure: HTTP <status>, timeout, connection_failed, dns_failed, blocked_address, https_required, endpoint_disabled, feature_locked, secret_unreadable (the stored secret was sealed with a key the server no longer has: rotate it).' }),
  durationMs: z.number().int().nullable(),
  createdAt: dateTime,
}
const WebhookDeliverySchema = z.object(deliveryShape) satisfies z.ZodType<WebhookDelivery>
const WebhookDeliveryDetailSchema = z.object({
  ...deliveryShape,
  requestBody: z.string().meta({ description: 'The exact JSON body that is signed and sent.' }),
  responseBody: z.string().nullable().meta({ description: 'First 2 KB of the last response.' }),
}) satisfies z.ZodType<WebhookDeliveryDetail>
const WebhookDeliveryListSchema = z.object({ items: z.array(WebhookDeliverySchema), nextCursor: z.string().nullable() }) satisfies z.ZodType<WebhookDeliveryList>

const WEBHOOK_REQUEST_SCHEMAS = {
  CreateWebhookRequest: createWebhookRequestSchema,
  UpdateWebhookRequest: updateWebhookRequestSchema,
  WebhookDeliveriesQuery: webhookDeliveriesQuerySchema,
}

const WEBHOOK_RESPONSE_SCHEMAS = {
  WebhookEndpoint: WebhookEndpointSchema,
  WebhookEndpointList: WebhookEndpointListSchema,
  CreateWebhookResponse: CreateWebhookResponseSchema,
  WebhookDelivery: WebhookDeliverySchema,
  WebhookDeliveryDetail: WebhookDeliveryDetailSchema,
  WebhookDeliveryList: WebhookDeliveryListSchema,
}

export const webhooksFragment: ApiFragment = {
  operations: webhookOperations,
  requestSchemas: WEBHOOK_REQUEST_SCHEMAS,
  responseSchemas: WEBHOOK_RESPONSE_SCHEMAS,
}
