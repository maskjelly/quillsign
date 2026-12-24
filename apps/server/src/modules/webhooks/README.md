# webhooks module

Workspace webhook endpoints that receive envelope lifecycle events as signed JSON (task #105, decision
`backend:webhooks`). Community code (PRODUCT.md: "C, Pro" — the code is open; cloud gates it with the
`webhooks` entitlement, which Community self-host always has).

## API (`/api/webhooks`, workspace owner/admin, session or API key)

| Method | Path | Gate | Result |
|---|---|---|---|
| GET | `/` | – | `{ items: WebhookEndpoint[] }` (never the secret) |
| POST | `/` | `webhooks` | `201 CreateWebhookResponse` — `{ endpoint, secret }`, secret shown once |
| GET | `/:id` | – | `WebhookEndpoint` |
| PATCH | `/:id` | `webhooks` | `{ url?, description?, events?, enabled? }` → `WebhookEndpoint` |
| DELETE | `/:id` | – | `204` (also deletes the delivery log) |
| POST | `/:id/rotate-secret` | `webhooks` | `CreateWebhookResponse` with the new secret |
| POST | `/:id/test` | `webhooks` | one synchronous `webhook.test` attempt → `WebhookDeliveryDetail` |
| GET | `/:id/deliveries?limit&cursor&status` | – | `WebhookDeliveryList` (newest first, 30-day log) |
| GET | `/:id/deliveries/:deliveryId` | – | `WebhookDeliveryDetail` (request body, response excerpt) |
| POST | `/:id/deliveries/:deliveryId/retry` | `webhooks` | `202`, re-queued |

Types: `packages/core/src/api/webhooks.ts`; request schemas in `@quillsign/core/api/schemas`
(`createWebhookRequestSchema`, `updateWebhookRequestSchema`, `webhookDeliveriesQuerySchema`).

## Events

`envelope.sent`, `recipient.viewed`, `recipient.signed`, `recipient.declined`, `envelope.completed`,
`envelope.voided`, `envelope.expired`. Payload (`WebhookPayload`): `{ id, type, createdAt, workspaceId,
data: { envelope, recipient?, reason? } }`; `envelope` is the state at dispatch time.

**Source of events.** `dispatch.ts` tails `audit_events` (the hash-chained lifecycle log) with a cursor and a
10-minute lookback; `webhook_events.audit_event_id` is unique, so fan-out is idempotent across ticks and
processes. No envelope code calls into webhooks. Only endpoints created before an event receive it.

## Delivery

- `POST` with `content-type: application/json`, `user-agent: Quillsign-Webhooks/1`,
  `Quillsign-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`, `Quillsign-Event-Id`,
  `Quillsign-Event-Type`, `Quillsign-Delivery-Id`, `Quillsign-Delivery-Attempt`.
- Receivers: verify with the secret, reject `|now - t| > 300 s`, de-duplicate on the event `id`.
  `verifyWebhookSignature()` in `signature.ts` is the reference implementation.
- 2xx = success; redirects not followed; 10 s timeout; response body capped at 2 KB.
- Retries: 8 attempts (1 min, 5 min, 30 min, 2 h, 5 h, 10 h, 24 h, ±10 % jitter), then `failed`.
  Leases (`locked_until`) prevent double sends. Per endpoint, deliveries go one at a time in event order.
- Jobs (`jobs.ts`, registered in main.ts): `webhooks` every 2 s (dispatch + send), `webhooks-prune` hourly.

## SSRF guard (`ssrf.ts`, `transport.ts`)

URLs: http(s), no credentials; https only when `QUILLSIGN_MODE=cloud`. Before every attempt the host is
resolved and **every** address is checked (loopback, RFC 1918, link-local/metadata, CGNAT, multicast,
reserved, documentation, ULA, IPv4-mapped/NAT64/6to4); the socket is pinned to the checked address, so DNS
rebinding cannot swap it. Blocked/https failures are permanent. `WEBHOOKS_ALLOW_PRIVATE=1` (self-host only,
refused in cloud) disables the address check for receivers on a private network.

## Tests

`signature.test.ts` (HMAC + replay window), `ssrf.test.ts` (classification, DNS-resolved blocking, pinned
transport, no redirects, timeout), `webhooks.test.ts` (CRUD, authz, entitlement gate, lifecycle delivery to a
real local receiver with signature verification, retries/backoff, test send, delivery log, SSRF at delivery).
