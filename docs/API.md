# Quillsign REST API

Send documents for signature from your own code: create an envelope, upload PDFs, add signers, place fields,
send, and get the completed PDF with its certificate of completion. This page is a quickstart. The full
reference is generated from the server code and always matches the server you are talking to:

| What | Where |
|---|---|
| API reference (HTML) | `GET /api/docs` on your Quillsign server, e.g. `https://sign.example.com/api/docs` |
| OpenAPI 3.1 document | `GET /api/openapi.json` (import into Postman, Insomnia, or an OpenAPI client generator) |

Both list only the endpoints that server actually serves. A Community server does not show the commercial
endpoints (`/api/ee/*`), and cloud-only endpoints appear only in the cloud.

## Basics

- **Base URL**: your Quillsign address (the server's `APP_URL`). All paths start with `/api`.
- **Format**: JSON in and out, except PDF uploads (`multipart/form-data`) and downloads (`application/pdf`).
  Times are ISO 8601 in UTC; ids are opaque strings.
- **Authentication**: `Authorization: Bearer qs_…` with an API key. A key acts as the user who created it,
  in the workspace that was active when it was created. Ids from other workspaces answer `404`.
- **Errors**: every non-2xx response has the same body. Branch on `code`, not on `message`:

  ```json
  { "error": { "code": "send_blocked", "message": "This envelope cannot be sent yet.", "details": [{ "code": "no_signers" }] } }
  ```

  | Status | Codes | What to do |
  |---|---|---|
  | 400 | `bad_request` | Malformed JSON. |
  | 401 | `unauthenticated` | Missing, wrong or revoked API key. |
  | 402 | `feature_locked`, `quota_exceeded` | Not in the plan. `details` names the feature or limit. |
  | 403 | `forbidden` | The key's user may not do this (e.g. a viewer, or an action that needs a browser sign-in). |
  | 404 | `not_found` | Unknown id, or one from another workspace. |
  | 409 | `invalid_state`, `conflict`, `not_your_turn` | The envelope is not in a state that allows this (e.g. editing after sending). |
  | 413 / 415 | `payload_too_large`, `unsupported_media_type` | File too big (default limit 25 MB per PDF), or not a PDF. |
  | 422 | `validation_failed`, `send_blocked`, `pdf_invalid`, `pdf_encrypted` | `details` lists `{path, message}` issues or send problems. |
  | 429 | `rate_limited` | Wait for `Retry-After` seconds. |

- **Limits**: API requests are counted per workspace per UTC day (`api_requests_per_day` in
  `GET /api/entitlements`; Community and self-hosted Enterprise are unlimited). Check entitlements before calling
  a plan-gated endpoint instead of handling `402`.
- **Pagination**: list endpoints return `{ "items": [...], "nextCursor": "…" | null }`; pass `?cursor=` until
  `nextCursor` is `null`.

## Quickstart

### 1. Create an API key

Sign in to Quillsign, open **Settings → API keys**, choose **Create key** and copy the secret (`qs_…`). It is
shown once. Keys can only be created, listed and revoked from a signed-in browser session, never with another
key. Store the key like a password; revoke it from the same page if it leaks.

```sh
export QS=https://sign.example.com      # your Quillsign address
export QS_KEY=qs_...                    # the secret you copied
curl -s "$QS/api/auth/me" -H "Authorization: Bearer $QS_KEY"   # check: shows the key's user and workspace
```

### 2. Create a draft and upload a PDF

```sh
ENV=$(curl -s "$QS/api/envelopes" -H "Authorization: Bearer $QS_KEY" -H 'Content-Type: application/json' \
  -d '{"title":"Consulting agreement","message":"Please sign by Friday."}' | jq -r .id)

DOC=$(curl -s "$QS/api/envelopes/$ENV/documents" -H "Authorization: Bearer $QS_KEY" \
  -F "file=@agreement.pdf;type=application/pdf" | jq -r .id)
```

The upload response (`DocumentInfo`) includes `sha256` and every page's size in PDF points (`pages[]`), which
you need to place fields. Upload one PDF per request; documents are signed in upload order. Encrypted or
malformed PDFs are rejected with `422`.

### 3. Add recipients and place fields

Recipients and fields are each saved as a full list (`PUT`): items with an `id` are updated, items without one
are created, and anything left out is deleted. Signers with the same `routingOrder` sign in parallel, and
lower orders sign first. `cc` recipients only receive the completed document.

```sh
SIGNER=$(curl -s -X PUT "$QS/api/envelopes/$ENV/recipients" -H "Authorization: Bearer $QS_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"recipients":[
        {"name":"Ada Moreno","email":"ada@example.com","role":"signer","routingOrder":1},
        {"name":"Legal","email":"legal@example.com","role":"cc","routingOrder":2}]}' \
  | jq -r '.recipients[] | select(.role=="signer") | .id')

curl -s -X PUT "$QS/api/envelopes/$ENV/fields" -H "Authorization: Bearer $QS_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"fields\":[
        {\"recipientId\":\"$SIGNER\",\"documentId\":\"$DOC\",\"kind\":\"signature\",\"page\":0,\"x\":72,\"y\":640,\"w\":180,\"h\":48},
        {\"recipientId\":\"$SIGNER\",\"documentId\":\"$DOC\",\"kind\":\"date_signed\",\"page\":0,\"x\":300,\"y\":660,\"w\":140,\"h\":20}]}" > /dev/null
```

Coordinates: `page` is 0-based; `x`, `y`, `w`, `h` are PDF points measured from the **top-left** corner of the
page as displayed (rotation and crop box already applied, matching `pages[]` from the upload). Field kinds:
`signature`, `initials`, `name`, `email`, `date_signed`, `text`, `checkbox`. Every signer needs at least one
`signature` field.

### 4. Send

```sh
curl -s -X POST "$QS/api/envelopes/$ENV/send" -H "Authorization: Bearer $QS_KEY" \
  -H 'Content-Type: application/json' -d '{}' | jq .status     # "sent"
```

Quillsign emails each signer of the first routing step a private signing link. If something is missing the
envelope stays a draft and you get `422 send_blocked` with every problem in `details`
(`no_documents`, `no_signers`, `signer_without_signature_field`, `field_out_of_bounds`, `too_many_pages`,
`too_many_signers`, `email_not_verified`). In the cloud, the account behind the key must have a verified email address.

After sending you can `POST /api/envelopes/{id}/recipients/{rid}/remind`, correct a recipient's name or email
with `PATCH /api/envelopes/{id}/recipients/{rid}`, or cancel with `POST /api/envelopes/{id}/void`.

### 5. Track progress and download the result

Poll `GET /api/envelopes/{id}` (or better, use a webhook, below). `status` moves from `sent` to `completed`,
`declined`, `voided` or `expired`; each recipient has its own `status` and timestamps.

```sh
curl -s "$QS/api/envelopes/$ENV/completed" -H "Authorization: Bearer $QS_KEY" -o signed.pdf      # stamped PDF + certificate
curl -s "$QS/api/envelopes/$ENV/certificate" -H "Authorization: Bearer $QS_KEY" -o certificate.pdf
curl -s "$QS/api/envelopes/$ENV/audit" -H "Authorization: Bearer $QS_KEY" | jq .chain             # hash-chained audit trail
```

Anyone can check that a file was issued by your server without uploading it: hash it locally and call
`POST /api/verify` with `{"sha256":"<64 hex>"}` (public, rate limited).

### 6. Get notified with webhooks

Instead of polling, register an endpoint (owner or admin; on cloud plans this needs the `webhooks` feature):

```sh
curl -s "$QS/api/webhooks" -H "Authorization: Bearer $QS_KEY" -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/quillsign/webhook","events":["envelope.completed","recipient.signed","recipient.declined"]}'
```

The response contains the signing secret (`whsec_…`) once. Events: `envelope.sent`, `recipient.viewed`,
`recipient.signed`, `recipient.declined`, `envelope.completed`, `envelope.voided`, `envelope.expired`
(`POST /api/webhooks/{id}/test` sends a `webhook.test`). Each delivery is a JSON `POST` like:

```json
{ "id": "whev_…", "type": "envelope.completed", "createdAt": "2026-12-24T10:00:00.000Z", "workspaceId": "ws_…",
  "data": { "envelope": { "id": "env_…", "title": "Consulting agreement", "status": "completed", "completedSha256": "…" } } }
```

Verify every request before trusting it. The `Quillsign-Signature` header is `t=<unix seconds>,v1=<hex>`, where
`v1 = HMAC-SHA256(secret, "<t>.<raw request body>")`. Compare in constant time, reject timestamps more than
5 minutes old, and de-duplicate on the event `id`: delivery is at-least-once. Answer any 2xx within 10 seconds.
Failed deliveries are retried up to 8 times over about 1.7 days; inspect and resend them with
`GET /api/webhooks/{id}/deliveries` and `POST /api/webhooks/{id}/deliveries/{deliveryId}/retry`.

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyQuillsignSignature(rawBody, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=')))
  const expected = createHmac('sha256', secret).update(`${parts.t}.${rawBody}`).digest('hex')
  const fresh = Math.abs(nowSec - Number(parts.t)) <= 300
  return fresh && parts.v1?.length === expected.length && timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected))
}
```

## More

- **Templates**: save documents, role placeholders ("Client", "Landlord") and fields once, then
  `POST /api/templates/{id}/envelopes` with one person per role (and `"send": true` to send right away).
- **Embedded signing** (commercial): let signers sign inside your application. See `docs/EMBEDDING.md` and the
  *Embedded signing* section of `/api/docs`.
- **Bulk send, teams, SSO, audit log streaming, analytics, branding, retention** (commercial): see `/api/docs`.
  `GET /api/entitlements` tells you which features the workspace has.

## For Quillsign contributors

The OpenAPI document is generated at runtime from code, so it cannot drift:

- **Route table**: `/api/openapi.json` lists only the routes the running app mounts.
- **Requests**: request bodies and query strings come from the same zod validators the handlers use
  (`packages/core/src/api/schemas.ts`, or the ee module's validator).
- **Responses**: response schemas are zod objects declared `satisfies z.ZodType<CoreType>`, so a change to the
  binding types in `packages/core/src/api/*` that the docs miss fails typecheck.

When you add or change an endpoint:

1. **Describe it.** Community routes: `apps/server/src/modules/openapi/paths/<area>.ts` (an `ApiFragment`,
   listed in `paths/index.ts`). Commercial routes: `ee/server/src/openapi/<feature>.ts` (aggregated into
   `QuillsignPlugin.openapi`). Types are in `apps/server/src/modules/openapi/types.ts`.
2. **Check coverage.** Run `pnpm --filter @quillsign/server openapi:missing` to list undocumented routes with
   paste-ready stubs.
3. **Run the contract test.** `apps/server/src/modules/openapi/openapi.test.ts` fails when:
   - a mounted route has no description;
   - a description has no route;
   - a `$ref` does not resolve;
   - real responses carry fields the documented schema does not list.
4. **Snapshot (optional).** `pnpm --filter @quillsign/server openapi -- out/openapi.json` writes the full document
   and an HTML rendering.
