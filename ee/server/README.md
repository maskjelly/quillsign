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
| Billing | `src/billing/` | A `BillingProvider` seam with a Stripe implementation. It does nothing unless the instance runs in cloud mode and all four `STRIPE_*` variables are set. |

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

## Billing (cloud, optional)

Set `STRIPE_SECRET_KEY` (sk_…), `STRIPE_WEBHOOK_SECRET` (whsec_…), `STRIPE_PRICE_PRO` and
`STRIPE_PRICE_TEAM` (price_…). This mounts two routes:

- `POST /api/ee/billing/checkout {plan: 'pro'|'team', seats?}` returns `{url}`, a Stripe Checkout URL. Workspace owner or admin, session only.
- `POST /api/ee/billing/webhook` takes Stripe `customer.subscription.created|updated|deleted` events. It checks the `Stripe-Signature` header with a 5-minute tolerance, then upserts the workspace subscription. The workspace id comes from `metadata.workspace_id`.

Without these variables nothing billing-related is mounted, and instance admins assign plans by hand.

## Tests

`pnpm --filter @quillsign/ee-server test`. The tests use `createTestApp(overrides, { plugins: [createEePlugin({ env })] })`
and `seedUser()` from `@quillsign/server/testing`.
