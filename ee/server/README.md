# @quillsign/ee-server

Commercial server features of Quillsign (Quillsign Commercial License, see `../LICENSE`). The community
server loads this package with an optional dynamic import (`apps/server/src/platform/plugins.ts`). When
the package is missing, or `QUILLSIGN_DISABLE_EE=1` is set, the server runs as Community edition.
ee code uses community code only through `@quillsign/server/plugin-api`.

## What the plugin does

| Area | Files | Effect |
|---|---|---|
| Licensing | `src/licensing/` | Replaces `hooks.entitlementProvider`. Self-host: a valid `QUILLSIGN_LICENSE_KEY` puts every workspace on the license plan (enterprise). An invalid or expired key falls back to Community, and `GET /api/entitlements` returns a `warning`. Cloud: uses the workspace subscription, or free. |
| Plan assignment | `src/plans/routes.ts` | `PUT /api/ee/admin/workspaces/:id/plan {plan, seats?}`. Requires an instance admin with a session, and works in cloud mode only. Writes a `manual` subscription. |
| Branding | `src/branding/` | Serves `/api/ee/branding` (GET, PUT, logo POST/DELETE) and the public `/api/branding/:workspaceId/logo`. Sets `hooks.branding`, which signer pages and emails read. It returns branding only while the workspace holds the `branding` entitlement. |
| Analytics | `src/analytics/` | `GET /api/ee/analytics/report?from&to&tz&interval` (volume series in day/week buckets of the given IANA zone, completion rate, median/p90 time to complete and to first view, per-sender and per-template breakdowns) and `GET /api/ee/analytics/pending?limit` (oldest envelopes still out for signature). `analytics` entitlement (Team+), workspace owner/admin only, cached 60 s per workspace and query. Types in `@quillsign/core` (`api/analytics.ts`). |
| Teams | `src/teams/` | Members and roles (owner, admin, member, viewer) of `team` workspaces under `/api/ee/teams/:workspaceId` (overview, settings, invitations, members, leave, audit) and the invitee side `POST /api/ee/invitations/preview` (public) and `/accept` (session), both with `{token}` in the body. Email invitations expire after 7 days; the token is stored hashed and rotates on resend. Members plus pending invitations count against the plan's seats (Team: subscription seats, min 2; self-host licenses: instance-wide, not per workspace). Granting access needs the `teams` entitlement; removing access never does. Sets `hooks.envelopeAccess` (member envelope sharing: `edit_all`, `view_all` (default), `own`). Membership changes go to a hash-chained `team_audit_events` trail and to the org audit log. Permissions matrix: `src/teams/policy.ts`. |
| SMS verification | `src/sms/` | Signers marked by the sender must enter a 6-digit code texted to their phone before they see the document (after the access code, if any). Sets `hooks.signerVerification`. Sender: `GET/PUT/DELETE /api/ee/envelopes/:id/sms-verification[/:recipientId]` (`sms_verification` entitlement to turn it on; numbers E.164, always returned masked) and `GET /api/ee/sms/usage`. Signer: `POST /api/sign/:token/sms/send` and `/sms/verify {code}` (sets cookie `qs_signer_sms`). Details below. |
| Bulk send | `src/bulk-send/` | One personal template + a CSV (one row per envelope, at most 500) under `/api/ee/bulk-sends`: `POST /validate` (row-level errors, column mapping, preview, quota; stores nothing), `POST /` (create a batch; 422 `validation_failed` with `csv.<row>.<column>` paths, 402 `quota_exceeded` when the rows exceed what is left of `envelopes_per_month` after other active batches), `GET /`, `GET /:id` (status, progress, event log), `GET /:id/rows?status&cursor`, `POST /:id/cancel`, `POST /:id/resume`. Upload as multipart (`file`, `templateId`, optional `title`/`subject`/`message`) or JSON `{templateId, csv}`. CSV headers: `<Role> name`, `<Role> email`, optional `<Role> access code`, `field: <label>` (prefill text/checkbox fields), `title`. Job `ee.bulk_send` (every 3 s, leased per batch) creates and sends each envelope through the templates module as the batch creator, so every envelope rule, quota check and audit event applies (`envelope.created` data carries `bulkSendId`/`bulkSendRow`). Pauses on quota or plan loss (resume after upgrading), fails the batch on template-wide errors (template deleted, not sendable), never re-sends a row interrupted by a crash. `bulk_send` entitlement (Team+) for validate/create/resume; reads and cancel always work. Batch events in `bulk_send_events`, plus org audit `bulk_send.created`/`cancelled`. Types: `@quillsign/core` `api/bulk-send.ts`. |
| Single sign-on | `src/sso/` | OpenID Connect (authorization code + PKCE) per team workspace under `/api/ee/sso`: connection config with issuer discovery, client secret sealed at rest, DNS-verified email domains, just-in-time provisioning, and an "enforce SSO" switch that refuses password sign-in for the domain (owners keep it as break-glass). Sets `hooks.passwordAuthPolicy`. `sso` entitlement (Enterprise). Details below. |
| Retention | `src/retention/` | Workspace retention policies (`retention_policies`: keep finished envelopes' files N days or forever, never longer than the plan allows; versions are append-only) and legal holds (`legal_hold`: block retention purge and envelope deletion; stay effective after a downgrade). Sets `hooks.retention`, which the community retention job (`apps/server/src/modules/retention`) reads. Routes under `/api/ee/retention`. Changes go to the envelope audit trail and the org audit log. |
| Billing | `src/billing/` | A `BillingProvider` seam with a Stripe implementation. It does nothing unless the instance runs in cloud mode and all four `STRIPE_*` variables are set. |

## Organization audit log + SIEM export (`org_audit_log`, Enterprise)

`src/org-audit/`. Community and ee code report admin and security events with `recordOrgEvent(deps, …)` or
`recordOrgEventFor(c, …)` from `@quillsign/server/plugin-api` (decision `commercial:org-audit`). The plugin
replaces `deps.hooks.orgAudit` (a no-op in Community). It stores an event only for workspaces that hold `org_audit_log`
at event time. User-level events (`workspaceId: null`, such as logins) go to every workspace of the user. Each workspace
has its own append-only hash chain (`org_audit_events`, with the head in `org_audit_heads`). It uses the same
construction as the envelope trail, so exports can be re-verified.

- `GET /api/ee/audit-log` lists events, newest first. Filters: `type` (`auth.*` matches a whole area), `actor`, `target`, `outcome`, `from`/`to`, `q`. Pagination: `cursor`, `limit`. Owners and admins only. API keys may read.
- `GET /api/ee/audit-log/export?format=csv|jsonl` streams the export. CSV cells that start with `= + - @` are neutralised. The export is itself logged.
- `GET /api/ee/audit-log/verify` checks the chain and the head. `GET /api/ee/audit-log/event-types` lists the event types.
- `/api/ee/audit-log/sinks` manages SIEM destinations: CRUD, `/:id/test` and `/:id/rotate-secret`. These routes need a signed-in session, max 5 per workspace.
  - `https`: POSTs batches of up to 100 events as `json` (`{source,sinkId,deliveryId,sentAt,events}`) or `ndjson`. Each batch is signed `Quillsign-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "t.body")>`, like webhooks. An optional extra header (for example `Authorization` for Splunk HEC) is write-only. Requests use the webhook transport: no redirects, a 10 s timeout and the SSRF guard.
  - `syslog`: sends RFC 5424 messages (facility local0, info or warning on failure, MSG = event JSON) over TLS with RFC 5425 octet framing. The default port is 6514. An optional PEM CA can be set, and the certificate is checked against the configured host name.
  - Delivery is cursor-based, in order and at-least-once, so receivers should deduplicate on the event `id`. Failures retry with jittered exponential backoff from 30 s up to 1 h, indefinitely. The UI shows `lastError` and `consecutiveFailures`. A DB lease stops two server processes from sending the same batch. Streaming pauses while the workspace lacks the entitlement.
  - `AUDIT_SINKS_ALLOW_PRIVATE=1` (self-host only) lets sinks reach collectors on private networks. `WEBHOOKS_ALLOW_PRIVATE=1` also allows this.

## License keys

Format: `qsl1.<base64url payload JSON>.<base64url Ed25519 signature>`. The signature covers `qsl1.<payload>`.
Payload fields: `{ id?, licensee, plan: 'enterprise', seats, features?, issuedAt, expiresAt }`. If
`features` is present, the license grants only the listed commercial features. Verification runs offline,
with no phone-home. The server checks expiry on every request, so a key that expires while the server
runs falls back to Community without a restart. Seats are not enforced; when an instance has more users
than seats, admins see a warning.

```sh
# Dev license, signed with the committed dev key (dev/license-dev.private.pem). Only servers with NODE_ENV != production trust it.
pnpm --filter @quillsign/ee-server license:issue -- --licensee "Acme Corp" --seats 25 --days 365 [--features branding,sso]
QUILLSIGN_LICENSE_KEY=qsl1.… pnpm dev

# Production signing key pair (release owner, once). Keep the private key in the company secret store.
# Put the public key in PRODUCTION_PUBLIC_KEY (src/licensing/keys.ts).
pnpm --filter @quillsign/ee-server license:keygen
pnpm --filter @quillsign/ee-server license:issue -- --licensee "Acme Corp" --seats 25 --key /secure/quillsign-license.pem
```

Production builds trust only `PRODUCTION_PUBLIC_KEY`. Until it is set, production instances run every
license key as Community and show a warning. Outside production, `QUILLSIGN_LICENSE_PUBLIC_KEY` can add
another trusted key.

## SMS verification

Providers (`src/sms/adapter.ts`): `SMS_DRIVER=outbox|twilio|off`. With no `SMS_DRIVER`, Twilio is used when `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN` and `TWILIO_FROM` (or `TWILIO_MESSAGING_SERVICE_SID`) are set; otherwise the dev outbox outside production
(`DATA_DIR/outbox/sms/*.json`, owner-only, `meta.code` holds the code) and nothing in production. Without a provider the
option cannot be turned on (`available: false`).

Codes: 6 digits, salted SHA-256 bound to the recipient, valid 10 minutes, single use; a new code replaces the previous one.
Limits per recipient: one send per 60 s (429 with Retry-After), 5 sends per rolling 24 h, 5 wrong tries burn a code, 10 wrong
tries lock the recipient (423 `verification_locked`) until the sender saves the number again. Saving bumps a revision that
invalidates earlier codes and verified browsers; while the envelope is sent it is audited as `recipient.corrected`.
Audit events: `recipient.sms_sent`, `recipient.sms_verified`, `recipient.sms_failed` (`reason: wrong_code | delivery_failed`),
with masked numbers only.

Metering (`src/sms/credits.ts`, table `sms_usage`, kept when envelopes are deleted): cloud Team includes
`SMS_TEAM_CREDITS_PER_SEAT` (50) x seats per UTC month, Enterprise `SMS_ENTERPRISE_CREDITS_PER_SEAT` (100) x seats. Messages beyond
that are delivered and marked `overage` for billing, up to `SMS_MONTHLY_HARD_CAP` (default 3 x included + 100), after which
sends return 402 `quota_exceeded`. Self-host is not metered or capped unless `SMS_MONTHLY_HARD_CAP` is set.

## Single sign-on (OIDC)

Admin routes act on the caller's active **team** workspace (owner or admin, signed-in session; changes need the
`sso` entitlement, reads and deletes do not). Types: `@quillsign/ee-server/sso/types` (type-only imports).

- `GET /api/ee/sso/connection` returns `{connection, redirectUri, secretKeyConfigured}`. Register `redirectUri`
  (`APP_URL/api/ee/sso/callback`) at the IdP.
- `PUT /api/ee/sso/connection {issuer, clientId, clientSecret?, displayName?, scopes?, enabled?, enforce?, jitProvisioning?, defaultRole?}`
  runs discovery (`<issuer>/.well-known/openid-configuration`; the document must name the same issuer, endpoints must
  be https). Omit `clientSecret` to keep the stored one. `defaultRole` is `admin`, `member` (default) or `viewer`.
- `DELETE /api/ee/sso/connection`.
- `POST /api/ee/sso/connection/domains {domain}`, then publish the returned TXT record
  (`_quillsign-verification.<domain>` = `quillsign-verification=<token>`) and call
  `POST /api/ee/sso/connection/domains/:domain/verify` (`{method: 'instance_admin'}` lets a self-host instance admin
  vouch without DNS). `DELETE /api/ee/sso/connection/domains/:domain`. A domain does nothing until verified, and one
  workspace at a time can hold it verified.

Browser flow (public):

- `POST /api/ee/sso/discover {email}` returns `{sso, enforced, displayName, startPath}` for the login page.
- `GET /api/ee/sso/start?email=…|connection=ssc_…&returnTo=/path` sets the `qs_sso` browser-binding cookie
  (httpOnly, SameSite=Lax, Path=/api/ee/sso, 10 min) and redirects to the IdP with state, nonce and an S256 PKCE challenge.
- `GET /api/ee/sso/callback` checks the state (single use, same browser, 10 minutes), exchanges the code
  (client_secret_basic or _post), verifies the ID token with the IdP's JWKS (asymmetric algorithms only; iss, aud,
  azp, exp, nonce), and requires the email (from the ID token or userinfo) to be on a verified domain and not marked
  unverified. It then finds the user (identity link, else the account with that email, else a new account when JIT
  is on), adds the workspace membership with the default role if missing, starts a session in that workspace and
  redirects to `returnTo` (default `/dashboard`). Failures redirect to `/login?sso_error=<code>`; codes are listed in
  `src/sso/provider.ts` (`SsoErrorCode`).

Enforce SSO: password signup, login and reset for an email on an enforcing connection's verified domain get
`403 forbidden` with `details {reason: 'sso_required', ssoStartPath}`. Workspace owners are exempt. If the workspace
loses the `sso` entitlement or the connection is disabled, SSO stops and passwords work again (no lock-out).

Audit (org audit log): `sso.config_updated`, `sso.domain_verified`, `sso.user_provisioned`, `auth.sso_login`,
`auth.sso_login_failed`, `auth.password_login_blocked`.

Secrets: client secrets are sealed with AES-256-GCM under the instance key `QUILLSIGN_SECRET_KEY` (32 bytes, base64
or hex; `openssl rand -base64 32`; shared with webhook and SIEM secrets, `apps/server/src/platform/secret-box.ts`).
The older `QUILLSIGN_SSO_SECRET_KEY` still works: it is the key when `QUILLSIGN_SECRET_KEY` is unset, and an accepted
old key when both are set. Required in production; development uses a built-in key and logs a warning. To rotate, set
the new key and put the old one in `QUILLSIGN_SECRET_KEY_PREVIOUS` (comma-separated); SSO secrets are re-sealed at the
next SSO sign-in, SIEM sink secrets at the next start. See docs/SELF_HOSTING.md, "Encryption key".

SAML 2.0 plugs in as another `SsoProtocolHandler` (`src/sso/provider.ts`); the flow, domains, JIT and enforcement
are shared. Tests run against an in-process OIDC issuer (`src/sso/testing/mock-idp.ts`, jose).

## Billing (cloud, optional)

Set `STRIPE_SECRET_KEY` (sk_…), `STRIPE_WEBHOOK_SECRET` (whsec_…), `STRIPE_PRICE_PRO` and
`STRIPE_PRICE_TEAM` (price_…). This mounts two routes:

- `POST /api/ee/billing/checkout {plan: 'pro'|'team', seats?}` returns `{url}`, a Stripe Checkout URL. Workspace owner or admin, session only.
- `POST /api/ee/billing/webhook` takes Stripe `customer.subscription.created|updated|deleted` events. It checks the `Stripe-Signature` header with a 5-minute tolerance, then upserts the workspace subscription. The workspace id comes from `metadata.workspace_id`.

Without these variables nothing billing-related is mounted, and instance admins assign plans by hand.

## Tests

`pnpm --filter @quillsign/ee-server test`. The tests use `createTestApp(overrides, { plugins: [createEePlugin({ env })] })`
and `seedUser()` from `@quillsign/server/testing`.
