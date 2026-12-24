# Embedded signing

Embedded signing lets your application show the Quillsign signing page inside your own product, in an
iframe, for a signer your application has already signed in. Quillsign does not email that signer a
signing link. Your application asks for a short-lived session URL each time the signer is ready to sign.

- Edition: commercial (`ee/server/src/embedded/`). Needs the `embedded_signing` entitlement: Team and
  Enterprise cloud plans, or a self-host Enterprise license.
- Authentication: API keys (`Authorization: Bearer qs_…`, created in Settings → API keys). Sessions can
  only be created with an API key, never with a browser session cookie.
- Server pieces: the API below, the `recipients.delivery` column (`email` | `embedded`), token purpose
  `embedded` in `signing_tokens`, and `hooks.embeddedFrameOrigins` (community seam, see the end of this page).

## How it works

1. A workspace owner or admin lists the origins allowed to frame signing pages.
2. Your app creates a draft envelope through the REST API and marks the signers who sign inside your app
   as embedded.
3. Your app sends the envelope. Embedded signers are invited without an email. Other signers are emailed
   as usual.
4. When it is the signer's turn and they are in your app, your server creates an embedded session and
   gets a one-time URL.
5. Your page loads the URL in an iframe. The signer reviews, consents and signs. The page posts events to
   your page with `postMessage`.
6. Your server confirms the outcome through the API or webhooks. Treat `postMessage` events as UI hints,
   not as proof of signature.

## 1. Allowed origins

```http
PUT /api/ee/embedded/settings
Content-Type: application/json
X-CSRF-Token: …            (signed-in owner or admin; API keys are refused with 403)

{ "allowedOrigins": ["https://app.example.com", "https://*.customers.example.com"] }
```

Response `200 { "allowedOrigins": [...], "maxAllowedOrigins": 20 }`. `GET /api/ee/embedded/settings`
returns the same shape to any member, with or without the entitlement, so the settings page can render.

Each entry must be a bare origin, and is normalized to lowercase with no trailing slash and no `:443`:

| Form | Example | Notes |
|---|---|---|
| Exact origin | `https://app.example.com`, `https://app.example.com:8443` | https only |
| Subdomain wildcard | `https://*.example.com` | Any subdomain, never the bare domain. Needs at least two labels after `*.` |
| Local development | `http://localhost:3000`, `http://127.0.0.1:5173` | Refused when `NODE_ENV=production` |

Paths, queries, credentials, `*` on its own, quotes, spaces and semicolons are refused with
`422 validation_failed`, with one `details` entry per bad origin (`path: "allowedOrigins.<index>"`). At most 20 origins.
Changes apply at once, including to sessions that are already open.

## 2. Mark signers as embedded (draft)

```http
PUT /api/ee/embedded/envelopes/:envelopeId/recipients/:recipientId
Authorization: Bearer qs_…

{ "embedded": true }
```

`200 { "recipientId": "rcp_…", "delivery": "embedded" }`. Only works on drafts (`409 invalid_state`
otherwise), and only for signers (`422` for cc recipients). `Recipient.delivery` in envelope responses shows the
current value. Absent means `email`.

What changes for an embedded recipient:

- When their routing step starts, they are marked `sent` and audited as `recipient.invited` with
  `data.delivery = "embedded"`. They get no signing link and no email.
- Manual reminders return `409 invalid_state`. Automatic reminders skip them. A correction re-invites
  nobody.
- When the envelope completes, they still receive the completed-copy email with the signed PDF or a
  download link. That email is their own copy of the signed record.

You can also skip this step. Creating a session for a recipient who was emailed (step 4) switches them to
embedded and revokes their emailed links, so only your app can open the signing page for them from then on.

## 3. Send

Send as usual: `POST /api/envelopes/:id/send`.

## 4. Create a session

```http
POST /api/ee/embedded/envelopes/:envelopeId/recipients/:recipientId/sessions
Authorization: Bearer qs_…
Content-Type: application/json

{ "frameOrigin": "https://app.example.com", "openWithinSeconds": 300 }
```

| Field | Type | Default | Meaning |
|---|---|---|---|
| `frameOrigin` | string, optional | none | Exact origin of the page that will host the iframe. It must match an allowed origin (wildcards count). The session can then be framed only by this origin. Recommended. You need it when your allowed list uses wildcards, because `postMessage` needs an exact origin. |
| `openWithinSeconds` | int 30..3600, optional | 300 | How long the URL may wait before it is first opened. |

Response `201`:

```json
{
  "sessionId": "ems_…",
  "url": "https://sign.example.org/sign/<43-char token>",
  "envelopeId": "env_…",
  "recipientId": "rcp_…",
  "openBy": "2026-12-24T10:05:00.000Z",
  "sessionSeconds": 3600,
  "frameOrigins": ["https://app.example.com"]
}
```

Lifetime: open the URL before `openBy`. The first open starts a session of `sessionSeconds` (1 hour),
capped by the envelope's expiry. After that the link answers `410 token_expired` everywhere, including
downloads after completion, unlike emailed links. Create a new session whenever the signer comes back.
Old sessions stay valid until they expire, unless you revoke them:

```http
DELETE /api/ee/embedded/sessions/:sessionId          → 204 (link answers 404 token_invalid)
```

Never log the URL and never send it to anyone but the signer's browser. It is a bearer credential.

Errors:

| Status | Code | When |
|---|---|---|
| 402 | `feature_locked` | Workspace lacks `embedded_signing` |
| 403 | `forbidden` | Not an API key, or the key's user cannot write the envelope (viewer) |
| 404 | `not_found` | Unknown or foreign envelope / recipient |
| 409 | `invalid_state` | Envelope not `sent`, recipient is cc, already signed or declined |
| 409 | `not_your_turn` | An earlier routing step has not finished |
| 410 | `token_expired` | Envelope is past its expiry |
| 422 | `validation_failed` | `frameOrigin` malformed or not allowed (`details[0].path = "frameOrigin"`), `openWithinSeconds` out of range |

## 5. Show it

```html
<iframe
  src="{url from step 4}"
  title="Sign the document"
  style="width:100%;height:100vh;border:0"
  allow="clipboard-write"
></iframe>
```

If you sandbox the iframe, it needs `allow-scripts allow-same-origin allow-forms allow-downloads allow-popups`.
The page uses no cookies, because third-party iframes cannot keep them. The URL token is its only credential.

Frame policy: every Quillsign response sends `X-Frame-Options: DENY` and
`Content-Security-Policy: … frame-ancestors 'none'`. The only exception is the HTML of `/sign/<token>`
for a live embedded session in a workspace that still has `embedded_signing`. That page instead sends
`frame-ancestors <frameOrigin>`, or the workspace's allowed list when the session named no
`frameOrigin`, and it sends no `X-Frame-Options`. Emailed signing links, every other page and every
API response stay unframable.

## 6. Events (`postMessage` contract, protocol 1)

The signer page posts these messages to `window.parent`. Each message goes to an explicit target origin:
the session's `frameOrigin`, or each exact (non-wildcard) allowed origin. It never posts to `'*'`. Type:
`EmbeddedSignerMessage` in `@quillsign/core`.

```ts
interface EmbeddedSignerMessage {
  source: 'quillsign'
  protocol: 1
  event: 'ready' | 'signed' | 'declined' | 'error'
  envelopeId: string
  recipientId: string
  envelopeStatus?: 'sent' | 'completed' | …   // with 'signed': status after this signature
  code?: string                              // with 'error': ApiError code, or 'load_failed'
  message?: string                           // with 'error': human-readable, English
}
```

| Event | When | Typical host action |
|---|---|---|
| `ready` | The document is loaded and the signer can act, or the page shows a final state | Hide your loading state |
| `signed` | This signer's submit succeeded | Close the iframe, then confirm on your server (`GET /api/envelopes/:id`, or the `recipient.signed` / `envelope.completed` webhooks) |
| `declined` | The signer declined. The envelope is now `declined` | Close the iframe and update your UI |
| `error` | The session could not load or act, e.g. `token_expired`, `token_invalid`, `envelope_closed`, `not_your_turn`, `load_failed` | For `token_expired`, create a new session and reload the iframe |

Each event is posted once per page load. A reload after signing posts `ready` again, with the page in its
signed state.

Host listener:

```js
const QUILLSIGN_ORIGIN = 'https://sign.example.org'
window.addEventListener('message', (event) => {
  if (event.origin !== QUILLSIGN_ORIGIN || event.source !== iframe.contentWindow) return
  const msg = event.data
  if (msg?.source !== 'quillsign' || msg.protocol !== 1) return
  switch (msg.event) {
    case 'signed': return onSigned(msg.envelopeId, msg.recipientId)       // then verify server-side
    case 'declined': return onDeclined(msg.envelopeId, msg.recipientId)
    case 'error': return msg.code === 'token_expired' ? reopenSession() : showError(msg.message)
  }
})
```

The host page never sends messages to the signer page. The signer page ignores any message it receives.

Embedded mode in the signer page: `SignerView.embedded` is `{ protocol: 1, messageOrigins: string[] }`
for embedded sessions and absent otherwise. When it is present, the page hides the app chrome and links
that leave the page. It keeps the consent text, decline, the document downloads and "Secured by Quillsign"
(white-label rules still apply). It posts the events above to `messageOrigins`.

## 7. Evidence and audit trail

An embedded session changes how the signer was authenticated. Your application vouches for who they are;
possession of an emailed link does not. The audit trail and certificate record this:

- `recipient.embedded_session` (actor: the API key, `actor.type = "api_key"`). It is written when a session is
  created, with `data { recipientId, recipientName, email, sessionId, apiKeyId, apiKeyName,
  authentication: "sender_app", frameOrigin, openBy, markedEmbedded }`. The certificate's event log reads:
  "Dana Okafor's app (API key “Acme portal”) confirmed the identity of Alice Moreau and opened an embedded
  signing session."
- `recipient.viewed`, `recipient.consented`, `recipient.signed` and `recipient.declined` events from an
  embedded session carry `data.authentication = "embedded"` and `data.signingTokenId`.
- `recipient.invited` for an embedded recipient carries `data.delivery = "embedded"`.

Access codes and SMS verification are not asked again in embedded sessions. The sender's app authenticated
the signer, and a third-party iframe cannot keep the cookies those checks rely on. If you need a
second factor, do it in your app before you create the session.

## 8. Local development

`pnpm dev` serves the web app from Vite, which does not send the server's CSP. To test framing, run the
production server (`pnpm build && pnpm start`, or the e2e instance). Add `http://localhost:<port>` of
your host page to the allowed origins. That works outside production only.

## Server internals (for maintainers)

- `apps/server/src/modules/signing/frame-policy.ts`: middleware on `GET /sign/:token`. For a live
  `purpose = 'embedded'` token it asks `hooks.embeddedFrameOrigins({ tokenId, workspaceId })` and sets
  `c.var.frameAncestors`. `platform/http.ts` then sends that CSP and drops `X-Frame-Options`. Every
  origin is re-checked against a strict pattern before it reaches the header.
- `signing/resolve.ts`: embedded tokens expire strictly in every scope. The first use moves `expires_at` from
  the open-by deadline to `now + EMBEDDED_SESSION_MS`. `SignerContext.embedded` is set, the access code
  counts as passed, and the `signerVerification` hook is skipped.
- `envelopes/routing.ts` `signMailTask` never mails a signing link to an embedded recipient. Routing,
  correction and reminders check `delivery` too.
- ee: `embedded/{schema,origins,service,routes,index}.ts`. Tables `embedded_settings` (workspace →
  allowed origins) and `embedded_sessions` (session → token, API key, frame origin).
