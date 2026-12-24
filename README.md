# Quillsign

Open-source electronic signatures. Sign a PDF yourself in the browser in under a minute — no account,
nothing uploaded — or send documents to several people for signature, with a certificate of
completion and a tamper-evident audit trail.

- **Quick Sign** (`/`): open a PDF, draw, type or photograph your signature, place it, download.
  Runs entirely in your browser; the document never leaves your device. Free, forever, no watermark.
- **Envelopes**: upload PDFs, add signers (sequential or parallel) and CC recipients, place fields,
  send. Signers sign from an emailed link, no account needed. Everyone gets the completed PDF with a
  certificate of completion; every event is recorded in a hash-chained audit trail you can verify.

## Open core

| Part | Where | License |
|---|---|---|
| Community edition: the whole signing product (Quick Sign, accounts, envelopes, signing, certificate, audit trail, verification, API) | everything outside `ee/` | [AGPL-3.0](LICENSE) |
| Commercial features (teams, branding, SSO, bulk send, …), unlocked by a Quillsign Cloud plan or an Enterprise license key | `ee/` | [Quillsign Commercial License](ee/LICENSE) |

Community code never imports `ee/`; it asks the entitlements service whether a feature is enabled.
Delete `ee/` and you have a complete, fully working AGPL build.

## Repository layout

```
apps/web        @quillsign/web     React 19 + Vite: Quick Sign, sender app, signer pages
apps/server     @quillsign/server  Node + Hono + Drizzle (SQLite via libsql): the REST API
packages/core   @quillsign/core    shared, DOM-free TypeScript: API types, plans, ids, hashing, PDF stamping
ee/server       @quillsign/ee-server  commercial server plugin
ee/web          @quillsign/ee-web     commercial web routes
e2e             @quillsign/e2e     Playwright end-to-end tests
tools/          repo tooling (screenshot runner)
docs/           PRODUCT.md, ARCHITECTURE.md, DESIGN.md
```

## Running it

Requirements: Node 26+, pnpm 11.

```sh
pnpm install
pnpm dev            # API on :8787, web on :5173 (proxies /api to the API)
```

Open http://localhost:5173. Data (SQLite database, stored files, dev email outbox) lives in
`.data/default`; delete that folder to start fresh. Tables are created automatically on first start.

Configuration is environment-driven; see [.env.example](.env.example) (copy it to `.env`). To run
several instances side by side, give each its own ports and data directory:

```sh
PORT=8811 WEB_PORT=5311 DATA_DIR=.data/mine pnpm dev
```

In development, emails are not sent: they are written to `${DATA_DIR}/outbox/*.json` (with an `.html`
twin you can open in a browser). Each JSON file has `meta.links` with every link in the mail.

### Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | API + web dev servers together |
| `pnpm build` | build the web app (`apps/web/dist`) and the server bundle (`apps/server/dist`) |
| `pnpm start` | production server: API and built web app on `PORT` |
| `pnpm typecheck` | TypeScript across all packages |
| `pnpm test` | unit and server integration tests (Vitest) |
| `pnpm test:e2e` | Playwright against an isolated built instance (run `pnpm build` first) |
| `pnpm lint` | oxlint |
| `pnpm screenshot <url> [options]` | headless screenshots into `.swarm/screenshots` (`--help` for options) |

## Self-hosting

`pnpm build && NODE_ENV=production SMTP_URL=smtp://… APP_URL=https://sign.example.com pnpm start`
serves everything on one port. Back up by copying `DATA_DIR`.

**First administrator.** Signing up never makes an account the instance administrator by itself.
Prove you operate the server with a setup token: either set `ADMIN_BOOTSTRAP_TOKEN` (at least 24
characters, e.g. `openssl rand -base64 32`), or leave it unset and copy the one-time `setupToken`
the server logs at startup while no administrator exists (it changes on every restart until used).
Enter it as `adminBootstrapToken` when signing up, or `POST /api/auth/admin-bootstrap { "token": "…" }`
while signed in. Once an administrator exists the token does nothing; remove the variable afterwards. A Docker image and a full guide
(`docs/SELF_HOSTING.md`) are on the way.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
