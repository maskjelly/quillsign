import type { EnvelopeStatus, Id, IsoDateTime, RecipientRole, RecipientStatus } from './common'

// ---- webhooks (task #105, decision backend:webhooks) ----
// Workspace webhook endpoints: /api/webhooks. Community code; cloud gates it with the `webhooks` entitlement (Pro+).
// Deliveries are JSON POSTs signed with HMAC-SHA256: header `Quillsign-Signature: t=<unix seconds>,v1=<hex>`
// where v1 = HMAC_SHA256(secret, `${t}.${rawBody}`). Receivers reject timestamps older than 5 minutes and
// de-duplicate on the `id` of the event (deliveries are at-least-once).

/** Events an endpoint can subscribe to (envelope lifecycle). */
export const WEBHOOK_EVENT_TYPES = [
  'envelope.sent',
  'recipient.viewed',
  'recipient.signed',
  'recipient.declined',
  'envelope.completed',
  'envelope.voided',
  'envelope.expired',
] as const

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number]
/** `webhook.test` is only sent by POST /api/webhooks/:id/test; it cannot be subscribed to. */
export type WebhookPayloadType = WebhookEventType | 'webhook.test'

export const WEBHOOK_LIMITS = {
  endpointsPerWorkspace: 20,
  urlMax: 2048,
  descriptionMax: 200,
  /** Signature timestamp tolerance receivers should apply (seconds). */
  signatureToleranceSec: 300,
  /** Delivery attempts before a delivery is marked failed. */
  maxAttempts: 8,
  /** Per-attempt timeout (ms). */
  timeoutMs: 10_000,
} as const

export const WEBHOOK_SIGNATURE_HEADER = 'Quillsign-Signature'

export interface WebhookEndpoint {
  id: Id
  url: string
  description: string | null
  events: WebhookEventType[]
  enabled: boolean
  /** First characters of the signing secret (`whsec_ab12…`), to tell secrets apart. */
  secretPrefix: string
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

export interface CreateWebhookRequest {
  url: string
  description?: string | null
  events: WebhookEventType[]
  enabled?: boolean
}
export interface UpdateWebhookRequest {
  url?: string
  description?: string | null
  events?: WebhookEventType[]
  enabled?: boolean
}
/** The signing secret is returned only here and by rotate-secret; it is never shown again. */
export interface CreateWebhookResponse { endpoint: WebhookEndpoint; secret: string }

export type WebhookDeliveryStatus = 'pending' | 'succeeded' | 'failed'

export interface WebhookDelivery {
  id: Id
  endpointId: Id
  eventId: Id
  eventType: WebhookPayloadType
  status: WebhookDeliveryStatus
  attempts: number
  /** Next retry time while pending; null once settled. */
  nextAttemptAt: IsoDateTime | null
  lastAttemptAt: IsoDateTime | null
  /** HTTP status of the last attempt; null when no response (network error, timeout, blocked address). */
  responseStatus: number | null
  /** Short reason for the last failure (e.g. "timeout", "blocked_address", "HTTP 500"). */
  error: string | null
  durationMs: number | null
  createdAt: IsoDateTime
}

export interface WebhookDeliveryDetail extends WebhookDelivery {
  /** The exact JSON body that was (or will be) signed and sent. */
  requestBody: string
  /** First 2 KB of the last response body. */
  responseBody: string | null
}

export interface WebhookDeliveryList { items: WebhookDelivery[]; nextCursor: string | null }

// ---- payload (the JSON body POSTed to the endpoint) ----
export interface WebhookEnvelopeSummary {
  id: Id
  title: string
  status: EnvelopeStatus
  createdAt: IsoDateTime
  sentAt: IsoDateTime | null
  completedAt: IsoDateTime | null
  declinedAt: IsoDateTime | null
  voidedAt: IsoDateTime | null
  expiredAt: IsoDateTime | null
  expiresAt: IsoDateTime | null
  /** SHA-256 of the completed PDF, once completed. */
  completedSha256: string | null
}
export interface WebhookRecipientSummary { id: Id; name: string; email: string; role: RecipientRole; status: RecipientStatus; routingOrder: number }

export interface WebhookPayload {
  /** Event id (whev_…): stable across retries; use it to de-duplicate. */
  id: Id
  type: WebhookPayloadType
  /** When the event happened (the audit event time). */
  createdAt: IsoDateTime
  workspaceId: Id
  data: {
    /** Envelope state when the event was dispatched (may be later than the event itself). */
    envelope?: WebhookEnvelopeSummary
    /** The recipient who acted, for recipient.* events. */
    recipient?: WebhookRecipientSummary
    /** Decline or void reason. */
    reason?: string | null
  }
}
