# Quillsign architecture

Owner: `architect` (planning). Status: **v1 baseline, binding**. Product rules live in
`docs/PRODUCT.md`; visual rules in `docs/DESIGN.md`. Binding items here are also recorded in the
swarm board `decisions` table with topics prefixed `arch:`. If this file and a newer board decision
disagree, the board wins and this file gets updated by planning.

Contents
1. Repo layout, packages, scripts, environment
2. Server internals (modules, plugins, adapters)
3. Data model (Drizzle, schema ownership, schema sync)
4. Envelope state machine and routing
5. Signing tokens, access codes, signer sessions
6. PDF pipeline (coordinates, stamping, fonts, hashing, certificate)
7. Audit trail hashing
8. Auth design (passwords, sessions, CSRF, API keys)
9. Entitlements and the ee/ seam
10. REST API contract (complete)
11. Shared TypeScript types (`@quillsign/core`)
12. Web app structure and routes
13. Testing strategy and isolated instances
14. Conventions and security checklist

---

## 1. Repo layout, packages, scripts, environment

```
quillsign/
├── package.json                 # root scripts only, private, "packageManager": "pnpm@11"
├── pnpm-workspace.yaml          # packages: apps/*, packages/*, ee/*, e2e
├── tsconfig.base.json           # shared compiler options (strict, ES2023, bundler resolution)
├── .env.example                 # every env var below, with defaults
├── .data/                       # default DATA_DIR root (gitignored); one subdir per instance
├── docs/                        # PRODUCT.md, ARCHITECTURE.md, DESIGN.md, SELF_HOSTING.md
├── apps/
│   ├── web/                     # @quillsign/web     React 19 + Vite + TS (Quick Sign + app + signer)
│   └── server/                  # @quillsign/server  Node 26 + Hono + Drizzle (libsql)
├── packages/
│   └── core/                    # @quillsign/core    DOM-free shared TS: types, API contract, zod schemas,
│                                #                    state machine, plans, PDF stamping, certificate, hashing
├── ee/                          # Quillsign Commercial License (ee/LICENSE); never imported by community code
│   ├── server/                  # @quillsign/ee-server  server plugin: licensing, branding, ...
│   └── web/                     # @quillsign/ee-web     route/feature modules loaded by glob
└── e2e/                         # @quillsign/e2e     Playwright tests + screenshot runner
```

Rules:
- `packages/core` must not import DOM APIs, Node built-ins (`node:*`), React, Hono or Drizzle. It
  uses Web Crypto (`globalThis.crypto`) and `pdf-lib` + `@pdf-lib/fontkit` only, plus `zod`.
  It runs unchanged in the browser (Quick Sign, verify page) and in Node (server).
- Internal packages export TypeScript source (`"exports": { ".": "./src/index.ts", "./*": "./src/*.ts" }`).
  Vite consumes them directly; the server runs them through `tsx` in dev and bundles them with
  `esbuild` for production. No package build step for core.
- Community code (`apps/*`, `packages/*`) never statically imports `ee/`. See §9.
- ESM everywhere (`"type": "module"`). TypeScript `strict: true`, `noUncheckedIndexedAccess: true`,
  `verbatimModuleSyntax`, `erasableSyntaxOnly` (no enums, no namespaces, no parameter properties).

### 1.1 Package names and scripts

| Package | Path | Scripts |
|---|---|---|
| `quillsign` (root) | `/` | see below |
| `@quillsign/web` | `apps/web` | `dev` (vite, port `WEB_PORT`), `build` (vite build → `apps/web/dist`), `typecheck` (`tsc -p . --noEmit`), `test` (vitest) |
| `@quillsign/server` | `apps/server` | `dev` (`tsx watch --env-file-if-exists=../../.env src/main.ts`), `build` (esbuild → `dist/main.js`), `start` (`node dist/main.js`), `typecheck`, `test` (vitest), `db:push` (drizzle-kit push) |
| `@quillsign/core` | `packages/core` | `typecheck`, `test` (vitest) |
| `@quillsign/ee-server` | `ee/server` | `typecheck`, `test`, `license:issue` (dev license key script) |
| `@quillsign/ee-web` | `ee/web` | `typecheck` |
| `@quillsign/e2e` | `e2e` | `test` (playwright), `screenshot` (playwright project `screenshots`) |

Root scripts (binding names, other departments call them):

| Script | Does |
|---|---|
| `pnpm dev` | server + web together (`pnpm --parallel --filter @quillsign/server --filter @quillsign/web dev`). Web proxies `/api` to the server. |
| `pnpm build` | `pnpm -r build` (web dist, server bundle). |
| `pnpm start` | production: server serves API and `apps/web/dist` on `PORT`. |
| `pnpm typecheck` | `pnpm -r typecheck`. Must pass before any task is marked done. |
| `pnpm test` | `pnpm -r --if-present test` (vitest, unit + server integration). |
| `pnpm test:e2e` | Playwright against a freshly built, isolated instance (§13). |
| `pnpm screenshot` | Playwright screenshot project; writes `.swarm/screenshots/NN-slug.png`. |
| `pnpm lint` | oxlint. |
| `pnpm check` | typecheck + lint + test. |

### 1.2 Environment variables

All configuration is env-driven and parsed once in `apps/server/src/platform/config.ts` (zod,
fail fast with a readable message). Web reads only `WEB_PORT` and `PORT` (for the dev proxy) in
`vite.config.ts`; the browser bundle never sees server env.

| Var | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | Server HTTP port. |
| `HOST` | `127.0.0.1` (dev) / `0.0.0.0` (production) | Bind address. |
| `WEB_PORT` | `5173` | Vite dev server port (dev only). |
| `APP_URL` | `http://localhost:${WEB_PORT}` in dev, `http://localhost:${PORT}` in production | Public origin. Used in email links, CSRF origin check, cookie `Secure` flag (https ⇒ Secure). |
| `DATA_DIR` | `<repo>/.data/default` | Root for the SQLite DB, stored files and dev outbox. Resolved to an absolute path. |
| `DATABASE_URL` | `file:${DATA_DIR}/quillsign.db` | libsql URL. Postgres support is a later adapter. |
| `DB_AUTO_PUSH` | `1` when `NODE_ENV!=='production'` | Sync schema on boot (§3.3). Off in production: migrations run instead. |
| `STORAGE_DRIVER` | `fs` | `fs` (under `${DATA_DIR}/files`). `s3` later. |
| `MAIL_DRIVER` | `outbox` (dev/test), `smtp` (production) | `outbox` writes JSON+HTML to `${DATA_DIR}/outbox`; `smtp`; `console`. |
| `SMTP_URL` | none | e.g. `smtp://user:pass@host:587`. Required when `MAIL_DRIVER=smtp`. |
| `MAIL_FROM` | `Quillsign <no-reply@localhost>` | Sender address. |
| `QUILLSIGN_MODE` | `selfhost` | `selfhost` or `cloud`. Decides entitlement source (§9). |
| `QUILLSIGN_LICENSE_KEY` | none | Self-host enterprise license (verified by ee). |
| `QUILLSIGN_LICENSE_PUBLIC_KEY` | built into ee | Override only when `NODE_ENV!=='production'` (tests issue their own keys). |
| `MAX_UPLOAD_MB` | `25` | Per-file PDF upload limit. |
| `ENVELOPE_DEFAULT_EXPIRY_DAYS` | `30` | Default expiration (allowed 1 to 365). |
| `SIGNER_DOWNLOAD_DAYS` | `365` | After completion, how long signer tokens may still download. |
| `SESSION_TTL_DAYS` | `30` | Session lifetime (sliding). |
| `TRUST_PROXY` | `0` | Client IP from `X-Forwarded-For`, walking right-to-left past trusted proxies only (never the client-supplied first entry). `N` ⇒ N proxy hops; or a comma list of trusted proxy IPs/CIDRs/presets (`loopback`, `private`, `linklocal`). Proxy must append to XFF; see `.env.example`. |
| `RATE_LIMIT` | `on` | `off` allowed only when `NODE_ENV!=='production'` (e2e). |
| `LOG_LEVEL` | `info` | `debug|info|warn|error`. Logs never include tokens, passwords or document bytes. |
| `NODE_ENV` | `development` | `production` enables secure defaults. |

Root `.env` is optional and gitignored; `.env.example` is committed.

---

## 2. Server internals

```
apps/server/src/
├── main.ts                    # loadConfig → createApp → @hono/node-server serve; starts jobs
├── app.ts                     # createApp(deps): Hono<AppEnv>; mounts modules + plugins; error handler; static web
├── platform/                  # owned by backend foundation; other modules import, never edit casually
│   ├── config.ts              # Config type + loadConfig(env)
│   ├── db.ts                  # createDb(url) → Drizzle LibSQLDatabase<typeof schema>; type Db
│   ├── schema-sync.ts         # ensureSchema(db) (§3.3)
│   ├── context.ts             # AppEnv (Hono Variables), Deps type
│   ├── errors.ts              # AppError(code, status, message, details) + onError → ApiError JSON
│   ├── validate.ts            # parseJson(c, zodSchema), parseQuery(...)
│   ├── crypto.ts              # randomToken(), sha256Hex(), hashPassword/verifyPassword (scrypt), timingSafeEqual
│   ├── ratelimit.ts           # in-memory fixed-window limiter: rateLimit({key, limit, windowMs})
│   ├── storage/{index,fs}.ts  # Storage interface + FS adapter
│   ├── mail/{index,outbox,smtp,console}.ts  # Mailer interface + adapters
│   ├── plugins.ts             # QuillsignPlugin interface + loadPlugins()
│   ├── hooks.ts               # extension points community code calls (branding, entitlement provider)
│   └── jobs.ts                # interval runner (expiry sweep, completion retry, later reminders)
├── db/schema.ts               # aggregator: `export * from '../modules/<m>/schema'` one line per module
└── modules/<module>/
    ├── schema.ts              # Drizzle tables owned by this module
    ├── routes.ts              # export function <module>Routes(deps): Hono<AppEnv>
    ├── service.ts             # business logic, no Hono types
    └── *.test.ts
```

Modules (directory name = owner boundary):

| Module | Owns tables | Mount |
|---|---|---|
| `auth` | users, sessions, password_reset_tokens, email_verification_tokens | `/api/auth` |
| `workspaces` | workspaces, memberships | `/api/workspaces` |
| `envelopes` | envelopes, documents, recipients, fields | `/api/envelopes` |
| `signing` | signing_tokens, signer_sessions, signatures, consents | `/api/sign` |
| `completion` | (none; writes envelopes/documents) | internal service + jobs |
| `notifications` | (none) email templates + `notify.*` functions | internal |
| `audit` | audit_events | `/api/envelopes/:id/audit`, `/api/verify` |
| `entitlements` | subscriptions, entitlement_overrides, usage counters are computed | `/api/entitlements` |
| `apikeys` | api_keys | `/api/api-keys` (v1.x, community) |
| `files` | files | internal (`FileService`), no routes of its own |
| `templates` | templates, template_documents, template_roles, template_fields | `/api/templates` (personal templates, community) |

Cross-module calls go through exported service functions (`import { recordEvent } from '../audit/service'`),
never through another module's tables directly, except read-only joins in list queries.

`Deps` (constructed once in `main.ts`, injected into `createApp`, replaced in tests):
```ts
interface Deps {
  config: Config
  db: Db
  storage: Storage
  mailer: Mailer
  clock: () => Date            // tests inject a fake clock
  hooks: Hooks                 // §9
  log: Logger
}
```

Adapters:
```ts
interface Storage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  get(key: string): Promise<Uint8Array>          // throws AppError not_found
  delete(key: string): Promise<void>
}
interface MailMessage {
  to: string; subject: string; text: string; html: string
  attachments?: { filename: string; contentType: string; content: Uint8Array }[]
  meta: { kind: MailKind; envelopeId?: string; recipientId?: string; userId?: string; links: Record<string, string> }
}
interface Mailer { send(msg: MailMessage): Promise<void> }
```
- Storage keys are generated by the server only, matching `^[a-z0-9_]+(/[a-z0-9_.-]+)*$`, never
  containing `..`. The FS adapter resolves `path.join(root, key)` and asserts the result starts with
  `root + path.sep`. Key layout: `documents/<envelopeId>/<documentId>.pdf`,
  `completed/<envelopeId>.pdf`, `certificates/<envelopeId>.pdf`,
  `signatures/<envelopeId>/<signatureId>.png`, `branding/<workspaceId>/logo.<ext>`,
  `templates/<templateId>/<templateDocumentId>.pdf`.
- Outbox adapter writes `${DATA_DIR}/outbox/<ISO-time>-<id>.json` containing the whole
  `MailMessage` (attachments as `{filename, contentType, size}` only) and a sibling `.html`.
  `meta.links` carries every URL in the mail (e.g. `{ sign: "http://.../sign/<token>" }`) so tests
  never parse HTML. `MailKind = 'sign_request' | 'reminder' | 'completed' | 'declined' | 'voided' |
  'expired' | 'password_reset' | 'verify_email' | 'corrected'`.

---

## 3. Data model

### 3.1 Conventions (Postgres-portable)
- Driver: **libsql** (`@libsql/client` + `drizzle-orm/libsql`). Async, prebuilt binaries, local
  `file:` URLs, same async transaction semantics as Postgres. Always `await` queries; transactions
  are `db.transaction(async (tx) => ...)`.
- IDs: `text` primary keys, prefixed random ids from core `newId(prefix)`: prefix + `_` + 26 chars
  Crockford base32 of 16 random bytes. Prefixes: `usr ses ws mem env doc rcp fld sig tok ssn cns evt
  key fil sub tpl tdc trl tfl`.
- Timestamps: `integer(..., { mode: 'timestamp_ms' })` (UTC). API serializes to ISO 8601 strings.
- Booleans: `integer(..., { mode: 'boolean' })`. JSON: `text(..., { mode: 'json' }).$type<T>()`.
- No SQLite-only features (no `WITHOUT ROWID`, no triggers, no `json_extract` in app queries).
- Every foreign key declared with `references()`; `onDelete: 'cascade'` only from envelope to its
  children (documents, recipients, fields, signing_tokens, signatures, consents) and draft deletes.
  `audit_events` are never cascaded except when a whole envelope is purged by retention (ee).
- Secrets are never stored in plaintext: tokens as SHA-256 hex, passwords and access codes as scrypt.

### 3.2 Tables (columns are binding; add columns freely, never rename without a decision)

**users** (auth)
| column | type | notes |
|---|---|---|
| id | text pk | `usr_…` |
| email | text unique not null | lowercased, trimmed |
| name | text not null | 1..120 |
| password_hash | text not null | `scrypt$N$r$p$saltB64$hashB64` |
| email_verified_at | ts null | |
| is_instance_admin | bool not null default false | self-host: set only by redeeming the operator setup token (ADMIN_BOOTSTRAP_TOKEN or the one-time token logged at boot; task #94) |
| created_at, updated_at | ts not null | |

**sessions** (auth)
| id (pk = sha256 hex of cookie token) | user_id fk | active_workspace_id fk workspaces | csrf_token text not null (32 random bytes b64url) | created_at | last_seen_at | expires_at | ip text null | user_agent text null |

**password_reset_tokens**, **email_verification_tokens** (auth)
| id (sha256 hex of token) | user_id fk | expires_at (reset: 1 h, verify: 7 d) | used_at null | created_at |

**workspaces** (workspaces)
| id `ws_…` | name text | kind `'personal'|'team'` | created_by fk users | created_at | updated_at |

**memberships** (workspaces)
| id `mem_…` | workspace_id fk | user_id fk | role `'owner'|'admin'|'member'|'viewer'` | created_at | unique(workspace_id,user_id) |

Signup creates a `personal` workspace with the user as `owner`. Creating `team` workspaces or adding
members requires the `teams` feature (ee). Everything a user creates belongs to a workspace.

**files** (files) — metadata for every stored blob
| id `fil_…` | workspace_id fk | storage_key text unique | content_type text | size_bytes int | sha256 text | created_at |

**envelopes** (envelopes)
| column | type | notes |
|---|---|---|
| id | text pk | `env_…` |
| workspace_id | fk workspaces | authz boundary |
| created_by | fk users | the sender |
| title | text not null | 1..200 |
| subject | text null | email subject override |
| message | text null | ≤ 2000 |
| status | text not null | `draft|sent|completed|declined|voided|expired` |
| expiry_days | int not null default 30 | 1..365, applied at send |
| sent_at, completed_at, voided_at, declined_at, expired_at | ts null | |
| expires_at | ts null | set at send |
| void_reason | text null | |
| completed_file_id | fk files null | stamped + certificate appended |
| certificate_file_id | fk files null | standalone certificate |
| completed_sha256 | text null | |
| completion_attempts | int not null default 0 | for retry job |
| created_at, updated_at | ts | |
Indexes: (workspace_id, status, updated_at), (created_by).

**documents** (envelopes) — one envelope has 1..n PDFs
| id `doc_…` | envelope_id fk cascade | position int (0-based order) | filename text (display only, sanitized) | file_id fk files | sha256 text (computed at upload, frozen at send) | page_count int | pages json `PageInfo[]` | created_at |

**recipients** (envelopes)
| column | type | notes |
|---|---|---|
| id | text pk | `rcp_…` |
| envelope_id | fk cascade | |
| name | text not null | |
| email | text not null | lowercased |
| role | text | `signer|cc` |
| routing_order | int not null default 1 | ≥ 1 |
| color_index | int not null | 0..7, assigned on creation (first unused slot, else count mod 8), stable across reordering (decision design:recipient-colors) |
| status | text | `pending|sent|viewed|signed|declined` |
| access_code_hash | text null | scrypt; null = no access code |
| access_code_failures | int default 0 | lock at 5 |
| invited_at, viewed_at, signed_at, declined_at | ts null | |
| decline_reason | text null | |
| sign_ip, sign_user_agent | text null | captured at signed/declined |
| created_at, updated_at | ts | |
Index: (envelope_id, routing_order).

**fields** (envelopes)
| id `fld_…` | envelope_id fk cascade | document_id fk cascade | recipient_id fk cascade | kind `signature|initials|name|email|date_signed|text|checkbox` | page int (0-based) | x, y, w, h real (points, display space, §6.1) | required bool default true | label text null (placeholder/tooltip) | font_size real null (default 11) | value text null (filled at signing) | signature_id fk signatures null | filled_at ts null |

**signing_tokens** (signing)
| id `tok_…` | recipient_id fk cascade | envelope_id fk cascade | token_hash text unique | purpose `'sign'` | created_at | expires_at | revoked_at null | last_used_at null |

**signer_sessions** (signing) — only for recipients with an access code
| id (sha256 hex of cookie value) | recipient_id fk cascade | expires_at (12 h) | created_at |

**consents** (signing)
| id `cns_…` | recipient_id fk cascade | envelope_id fk | disclosure_version text | disclosure_sha256 text | ip | user_agent | created_at |

**signatures** (signing) — adopted marks
| id `sig_…` | envelope_id fk cascade | recipient_id fk cascade | kind `signature|initials` | method `draw|type|upload` | file_id fk files (PNG) | sha256 text | width int | height int | created_at |

**audit_events** (audit)
| column | type | notes |
|---|---|---|
| id | text pk | `evt_…` |
| envelope_id | text not null | no FK cascade |
| seq | int not null | 1,2,3… per envelope; unique(envelope_id, seq) |
| type | text | `AuditEventType` |
| actor_type | text | `user|recipient|system|api_key` |
| actor_id | text null | |
| actor_label | text not null | e.g. `"Dana Ruiz <dana@example.com>"` or `"Quillsign"` |
| ip, user_agent | text null | |
| data | json not null | event-specific, small, no secrets |
| created_at | ts not null | |
| prev_hash | text not null | 64 hex, genesis = 64 zeros |
| hash | text not null | §7 |

**api_keys** (apikeys, v1.x)
| id `key_…` | workspace_id fk | created_by fk users | name text | prefix text (first 8 chars after `qs_`, shown in UI) | key_hash text unique (sha256) | last_used_at null | revoked_at null | created_at |

**subscriptions** (entitlements) — cloud plan assignment (no billing in v1)
| id `sub_…` | workspace_id fk unique | plan `PlanId` | status `active|trialing|past_due|canceled` | seats int null | current_period_end ts null | provider `manual|stripe` | provider_ref text null | created_at | updated_at |

**entitlement_overrides** (entitlements)
| workspace_id fk | key text (FeatureKey or LimitKey) | value json (`boolean` or `number|null`) | note text | created_at | pk(workspace_id, key) |

Plans themselves are **code, not rows**: `PLANS` in `@quillsign/core` (decision product:plans).

**templates** (templates, task #23) — personal templates: visible only to `created_by`, inside `workspace_id`
| id `tpl_…` | workspace_id fk | created_by fk users | title text | subject text null | message text null | expiry_days int null (null = instance default) | created_at | updated_at |
Index: (workspace_id, created_by, updated_at). The plan's `templates` limit counts rows per workspace.

**template_documents** (templates) — own copies of the PDFs (blobs never shared with envelopes)
| id `tdc_…` | template_id fk cascade | position int | filename text | file_id fk files | sha256 text | page_count int | pages json `PageInfo[]` | created_at |

**template_roles** (templates) — role placeholders ('Client', 'Landlord')
| id `trl_…` | template_id fk cascade | name text (unique per template, case-insensitive) | role `signer|cc` | routing_order int | position int | color_index int 0..7 | created_at | updated_at |

**template_fields** (templates)
| id `tfl_…` | template_id fk cascade | document_id fk template_documents cascade | role_id fk template_roles cascade | kind | page | x, y, w, h | required | label | font_size |

ee tables live in `ee/server/src/<feature>/schema.ts` (e.g. `branding`: workspace_id pk,
logo_file_id, accent_color, updated_at). Licenses are not stored in the DB (env key).

### 3.3 Schema ownership and sync (no shared migration file during the build)
- Each module owns `schema.ts`. `apps/server/src/db/schema.ts` is a list of `export *` lines; adding
  a module = appending one line (surgical edit, no lock needed).
- `apps/server/drizzle.config.ts` uses globs: `schema: ['./src/modules/*/schema.ts', '../../ee/server/src/*/schema.ts']`,
  `dialect: 'turso'` (libsql), `dbCredentials.url = DATABASE_URL`.
- **During the build phase there are no migration files.** On boot, when `DB_AUTO_PUSH=1`,
  `ensureSchema(db, schemaModules)` diffs and applies the schema with drizzle-kit's programmatic
  push (`drizzle-kit/api` `pushSQLiteSchema`), with non-destructive changes applied automatically and
  data-loss changes refused with a message telling the dev to delete `DATA_DIR`. If the programmatic
  API proves unusable, fallback is the `db:push --force` CLI run by `pnpm dev` and the test global
  setup. Either way the binding outcome is: **starting the server on an empty `DATA_DIR` creates every
  table; no agent ever writes or edits a migration file.**
- ee schema modules are passed to `ensureSchema` by the ee plugin (`plugin.schema`).
- **Migrations (task #121).** `apps/server/drizzle/` holds the drizzle-kit migrations for the community
  and ee tables together (baseline `0000_baseline.sql`). When `NODE_ENV=production` and `DB_AUTO_PUSH`
  is off (the image default), boot runs `runMigrations()` (`platform/migrate.ts`, drizzle `migrate()`,
  table `__drizzle_migrations`). A database created by push (tables but no `__drizzle_migrations`) is
  adopted: `ensureSchema` syncs it additively, then the baseline is recorded as applied. Dev/test keep
  `ensureSchema`. After changing any `schema.ts`, run `pnpm --filter @quillsign/server db:generate`;
  `platform/migrate.test.ts` fails when the migrations no longer match the schema files.
  `build.mjs` copies the folder to `dist/drizzle`.

---

## 4. Envelope state machine and routing

### 4.1 Envelope

```
          send()                       last signer signs
 draft ───────────► sent ──────────────────────────────► completed
   │                 │  ├── any signer declines ───────► declined
   │ delete()        │  ├── sender voids ──────────────► voided
   ▼                 │  └── now ≥ expires_at ──────────► expired
 (gone)              │
```
- Editable (title, message, documents, recipients, fields, expiry, access codes) **only in `draft`**.
- `delete` only in `draft` (hard delete, cascades). Non-draft envelopes are never deleted by users.
- `send` preconditions: ≥ 1 document; ≥ 1 signer; every signer has ≥ 1 `signature` field; every
  field belongs to a signer of this envelope and lies inside its page bounds; recipient emails
  valid; quota available (`envelopes_per_month`, `signers_per_envelope`, Free 100 pages total);
  in `cloud` mode the sender's email is verified. Violations ⇒ `422 validation_failed` with
  `details: SendProblem[]`, quota ⇒ `402 quota_exceeded` (envelope stays `draft`).
- At send: `expires_at = now + expiry_days`; document SHA-256s are already stored and become frozen
  because documents are immutable after draft; audit `envelope.sent`; invite first routing step.
- `void` allowed only in `sent`; reason 1..500 chars. Revokes all signing tokens' signing scope;
  notifies invited recipients (`voided` mail). Terminal.
- `declined`: terminal; other recipients already invited and the sender get `declined` mail.
- `expired`: by the sweep job (every 5 min) and lazily on any read of a `sent` envelope past
  `expires_at`. Terminal. Sender gets `expired` mail.
- `completed`: set by the completion service after the PDF and certificate are stored (§6.5).
  Recipients see `completed` only after the files exist.

Pure functions in `@quillsign/core/envelope` (task core #1) implement this:
`canTransition(from, to)`, `assertEditable(status)`, `invitableRecipients(recipients)`,
`isSigningComplete(recipients)`, `currentRoutingOrder(recipients)`, `validateForSend(input): SendProblem[]`.

### 4.2 Recipient and routing
- Recipient statuses: `pending → sent → viewed → signed`, or `→ declined` from `sent|viewed`.
- Routing order: signers with the lowest `routing_order` that is not fully signed form the
  **current step**. All signers in the current step are invited (`pending → sent`, audit
  `recipient.invited`, `sign_request` mail, new signing token). Parallel = everyone has order 1.
- When the last signer of a step signs, the next step is invited in the same transaction.
- `cc` recipients never act. They stay `pending` and receive the `completed` mail (with their own
  download token) when the envelope completes. They are ignored for routing.
- Signer actions are allowed only when: envelope `sent`, not expired, recipient is `signer` in
  status `sent|viewed`, and `recipient.routing_order === currentRoutingOrder`. Otherwise
  `409 not_your_turn` / `409 invalid_state`.
- `remind` (sender): recipient `sent|viewed`, envelope `sent`; issues a **new additional** token
  (old links stay valid), sends `reminder` mail, audit `recipient.reminded`. Max 1 per recipient per hour.
- `correct` (sender): change name/email of a recipient not yet `signed|declined`, envelope `sent`
  or `draft`. In `sent`: revokes all existing tokens of that recipient, and if they were invited,
  issues a new token and mails the new address; audit `recipient.corrected` with old/new email.

---

## 5. Signing tokens, access codes, signer sessions

- Token = 32 bytes from `crypto.getRandomValues`, encoded base64url without padding (43 chars).
  Link: `${APP_URL}/sign/${token}`. Stored only as `sha256Hex(token)` in `signing_tokens.token_hash`.
  Lookup is by hash (indexed), so no timing oracle on the secret.
- One recipient can have several live tokens (reminders). Each row: `expires_at = envelope.expires_at`.
- Scope resolution for a token (`resolveSignerToken(token)` in `signing/service.ts`):
  1. hash → row; missing or `revoked_at` set ⇒ `404 token_invalid` (same response for both).
  2. Envelope `completed`: token valid for **read + download only** until
     `completed_at + SIGNER_DOWNLOAD_DAYS`, then `410 token_expired`.
  3. Envelope `voided|declined|expired`: only `GET /api/sign/:token` works and returns the
     terminal state (so the page can explain); documents are not served (`410`).
  4. Envelope `sent`: full signer scope subject to routing (§4.2) and access code.
  5. `now > expires_at` and not completed ⇒ `410 token_expired`.
- Revocation: void, expire, decline (all tokens of the envelope lose signing scope by state),
  correction (that recipient's tokens get `revoked_at`).
- Access code (optional per recipient, 4..32 chars, set by sender, shared out of band): stored scrypt.
  `POST /api/sign/:token/access-code` verifies; on success creates a **signer session**: random 32
  bytes in cookie `qs_signer` (httpOnly, SameSite=Lax, Secure per APP_URL, Path=`/api/sign`,
  12 h), stored hashed in `signer_sessions` with the recipient id. Every signer endpoint except the
  initial GET requires a valid signer session *for that recipient* when the recipient has an
  access code. 5 consecutive failures lock the recipient (`423 access_code_locked`); the sender
  unlocks by `correct` (which resets the counter) or by setting a new code. Audits:
  `recipient.access_code_passed|failed`.
- Tokens never appear in logs: the request logger replaces `/sign/<token>` with `/sign/:token`.
- Rate limits: `/api/sign/*` 120 req/min per IP; access-code POST 10/min per token.

---

## 6. PDF pipeline

### 6.1 Coordinates (binding, inherited from the MVP)
Fields are stored in **display space**: PDF points of the page as displayed (pdf.js viewport at
scale 1, i.e. after `/Rotate` and with the CropBox origin), origin top-left, y down. `PageInfo`
records the displayed `width`, `height` and `rotation` (0/90/180/270).
- Browser: `page.getViewport({ scale: 1 })` gives width/height/rotation (MVP behavior).
- Node/core: `readPdfInfo(bytes)` computes the same from pdf-lib: CropBox (fallback MediaBox) and
  `/Rotate`; for 90/270 width and height swap.
- `displayToPdf(info, cropBox, x, y)` in core reproduces pdf.js `convertToPdfPoint` for the four
  rotations. Core unit tests must prove it matches pdf.js on rotated and cropped fixtures
  (pdfjs-dist legacy build is a **devDependency** of core for that test only).

### 6.2 Stamping (`@quillsign/core/pdf`)
The MVP's `src/lib/export.ts` stamper moves into core and is made DOM-free:
```ts
type StampItem =
  | { kind: 'image'; page: number; x: number; y: number; w: number; h: number; png: Uint8Array }
  | { kind: 'text'; page: number; x: number; y: number; w: number; h: number; text: string; fontSize: number }
  | { kind: 'check'; page: number; x: number; y: number; w: number; h: number }
interface StampOptions { fonts: FontSet }        // see 6.3
function stampPdf(original: Uint8Array, items: StampItem[], opts: StampOptions): Promise<Uint8Array>
function rebuildFromImages(pages: { jpg: Uint8Array; width: number; height: number }[]): Promise<Uint8Array>
```
- `check` is drawn as a **vector** path (`page.drawSvgPath`, same geometry as the MVP's
  `checkmarkPng`: polyline (0.18,0.54) (0.41,0.76) (0.84,0.24) of the box, stroke width 0.13·size,
  round caps/joins, color `#111111`), rotated with the page. No canvas.
- `text`: Helvetica (StandardFonts) when `font.encodeText` succeeds, otherwise the first font in
  `FontSet` whose fontkit `hasGlyphForCodePoint` covers every code point, embedded with
  `subset: true` via `@pdf-lib/fontkit`. If nothing covers it, the best-coverage font is used and
  missing glyphs render as the font's `.notdef` (logged as a warning, never a crash).
  Baseline maths reuse the MVP's `TEXT_PAD`, `LINE_FACTOR`, `baselineOffset` (moved to core `pdf/text.ts`).
- Encrypted PDFs: pdf-lib cannot edit them. Quick Sign keeps the MVP fallback (web renders page
  JPEGs with pdf.js, then calls core `rebuildFromImages` + `stampPdf`). The server **rejects**
  encrypted uploads with `422 pdf_encrypted`; the web composer offers "Make an editable copy" which
  runs that same client-side rebuild and uploads the result.
- The server maps envelope fields to `StampItem`s: `signature|initials` → `image` (adopted PNG);
  `name|email|date_signed|text` → `text`; `checkbox` → `check` when value is `"true"`, nothing otherwise.
  The web Quick Sign maps its own MVP field kinds (`date`→`text`, `check`→`check`).
- Multiple documents: each document is stamped separately, then merged in `position` order with
  the certificate pages appended into the single completed PDF (`PDFDocument.copyPages`).
- Completed PDF metadata: Producer `Quillsign`, Subject `Envelope <id>`, Keywords include
  `quillsign:<envelopeId>`; CreationDate preserved from the first original, ModDate = completion time.

### 6.3 Fonts
- Bundled in core: `packages/core/assets/fonts/NotoSans-Regular.ttf` (SIL OFL 1.1, license file
  alongside). It covers Latin, Greek, Cyrillic. Additional fonts (CJK, Arabic, Hebrew, Devanagari) are a
  later addition to the same `FontSet`.
- Certificate typography (DESIGN.md v2 §5.13): Inter Display SemiBold (title), Inter (body Regular,
  labels/names SemiBold), Geist Mono (hashes, ids), all SIL OFL, bundled in `packages/core/assets/fonts/`
  with license files. Each falls back to a standard PDF font (Helvetica-Bold, Helvetica, Courier) if its
  bytes are not supplied.
- `FontSet = { unicode: Uint8Array[]; display?: Uint8Array; ui?: Uint8Array; uiMedium?: Uint8Array; mono?: Uint8Array }`. Loading differs per runtime and is the caller's job:
  server reads the files once at boot via `fileURLToPath(new URL('../assets/fonts/...', import.meta.url))`
  helper exported from `@quillsign/core/fonts-node` (the only core file allowed to touch `node:fs`;
  excluded from the browser entry), web fetches `?url` imports lazily only when Helvetica fails.
- Typed signatures are PNGs produced in the browser (MVP script fonts), so the server never needs
  script fonts.

### 6.4 Hashing
- `sha256Hex(bytes)` in core (Web Crypto). Computed at upload for each document (stored on
  `documents.sha256` and `files.sha256`), and for the completed PDF (`envelopes.completed_sha256`)
  and certificate file. The send audit event records every document hash; the completed event
  records the completed hash. Verification (`POST /api/verify`) receives only a hash.

### 6.5 Completion service (`apps/server/src/modules/completion`)
Triggered in-process right after the transaction that marks the last signer `signed`; also by the
jobs runner every minute for envelopes with all signers signed but status still `sent`
(crash/retry safety, `completion_attempts` < 5). Idempotent: it re-derives everything from DB.
Safe under concurrent workers (tasks #61, #65, #66, #67):
0. Claim: one conditional write takes the envelope's lease in `envelope_completions` (status sent,
   all signers signed, under the attempt cap, no live lease, no recorded integrity failure) and
   counts the attempt; any other worker backs off without rendering.
1. Load documents, fields (with values), signatures, recipients, consents, audit events (certified
   chain). Read originals and marks back from storage and verify them against the digests on their
   rows and the digests frozen in `envelope.sent` / `recipient.signed`; on mismatch stop with an
   integrity failure (no retries) and never publish.
2. `stampPdf` per document → merge → `buildCertificate(input)` pages appended → bytes.
3. `buildCertificate(input)` standalone → bytes.
4. Hash both and store them under attempt-specific keys (`completed/<env>/<attempt>.pdf`,
   `certificates/<env>/<attempt>.pdf`); then, in one transaction and only while the lease is still
   ours: insert the `files` rows, set `completed_file_id`, `certificate_file_id`,
   `completed_sha256`, `completed_at`, `status='completed'`, append audit `envelope.completed` with
   `{ completedSha256, certificateSha256, documentSha256s }`, and insert one
   `completion_deliveries` row per party. A failed or superseded attempt deletes its own blobs.
5. Dispatch `completion_deliveries` (inline, then the `completion-mail` job every minute, backoff
   1 min doubling to 1 h, 8 attempts): sender gets the dashboard link; every recipient (signers and
   cc) gets a fresh token link per attempt (revoked if that attempt fails) valid for the download
   window; attach the completed PDF when ≤ 10 MB, never for recipients with an access code or
   for whom `hooks.recipientVerificationRequired` says yes (ee SMS; fails closed if it throws).
   Delivery is at-least-once.
Expiry and void never apply to a `sent` envelope whose signers all signed: it is owed completion.

Certificate: `buildCertificate(input: CertificateInput, opts: { fonts: FontSet }): Promise<{ pages: PDFDocument; bytes: Uint8Array }>`
in core, contents per PRODUCT.md §3.4 and layout per DESIGN.md. Note the certificate embedded in
the completed PDF cannot contain the completed PDF's own hash; it states the original hashes and
the audit head hash at completion. The standalone certificate additionally prints the completed
PDF SHA-256.

---

## 7. Audit trail hashing

```ts
interface AuditPayload {            // exactly these keys are hashed
  envelopeId: string; seq: number; type: AuditEventType
  actorType: ActorType; actorId: string | null; actorLabel: string
  ip: string | null; userAgent: string | null
  data: JsonValue; createdAt: string        // ISO 8601 UTC with ms, e.g. 2026-12-24T10:00:00.000Z
}
hash = sha256Hex( prevHash + "\n" + canonicalJson(payload) )
```
- `canonicalJson`: JSON with object keys sorted lexicographically (UTF-16 code unit order) at every
  depth, no whitespace, `undefined` keys dropped, numbers via `JSON.stringify`. Genesis
  `prevHash = "0".repeat(64)`.
- Core exports `canonicalJson`, `hashAuditEvent(prevHash, payload)`, `verifyChain(events) → { valid, brokenAtSeq | null, headHash }`.
- Server `recordEvent(tx, input)` (audit module) must run inside the same transaction as the state
  change it describes: reads the last `(seq, hash)` for the envelope, writes `seq+1`. The unique
  `(envelope_id, seq)` index makes concurrent writers fail and retry (max 3) instead of forking the chain.
- There is no update or delete API for audit events.

---

## 8. Auth design

- **Passwords**: Node `crypto.scrypt` (no native addon), N=2^15, r=8, p=1, 16-byte salt, 64-byte key,
  stored `scrypt$32768$8$1$<salt b64>$<hash b64>`; compare with `timingSafeEqual`. Policy: 10..256
  chars, not equal to email. Login with an unknown email still runs a dummy scrypt (uniform timing).
- **Sessions**: 32-byte random token in cookie `qs_session` (httpOnly, SameSite=Lax, Path=/,
  Secure when APP_URL is https, Max-Age = SESSION_TTL_DAYS). DB stores `sha256Hex(token)` as
  `sessions.id`. Sliding: `last_seen_at`/`expires_at` refreshed at most once per hour. Logout
  deletes the row and clears the cookie. Password reset deletes all sessions of that user.
- **CSRF**: every cookie-authenticated non-GET/HEAD request must
  1. carry header `X-CSRF-Token` equal to `sessions.csrf_token` (constant-time compare), and
  2. have an `Origin` header equal to the APP_URL origin (if `Origin` is absent, `Sec-Fetch-Site`
     must be `same-origin`). Failure ⇒ `403 csrf_failed`.
  The token is returned in `AuthSession.csrfToken` by signup/login/me and kept in memory by the web
  API client. Signer endpoints are authorized by the path token (not ambient) and still require the
  Origin check on POST. API-key requests (`Authorization: Bearer`) skip CSRF.
- **API keys** (v1.x): `qs_` + base64url(32 bytes). Shown once. `Authorization: Bearer qs_…`.
  Acts as the creating user within the key's workspace, `actorType: 'api_key'` in audits.
- **Email verification**: on signup a `verify_email` mail is sent; `POST /api/auth/verify-email`.
  Required to send envelopes only in `cloud` mode.
- **Self-host first administrator** needs the operator setup token (`ADMIN_BOOTSTRAP_TOKEN`, or a one-time token logged at boot while no admin exists), redeemed at signup (`adminBootstrapToken`) or via `POST /api/auth/admin-bootstrap`; a plain signup never becomes `is_instance_admin` (task #94). Instance admins may toggle open signup
  (later). 
- **Authz** helpers (`apps/server/src/modules/auth/middleware.ts`): `requireUser()` sets
  `c.var.auth = { user, session | null, apiKey | null, workspaceId, role }`; `loadEnvelopeFor(c, id, need: 'read'|'write')`
  checks the envelope's `workspace_id` is one the user is a member of (role `viewer` ⇒ read only)
  and returns `404 not_found` (never 403) for envelopes in other workspaces.
- Auth rate limits: signup 10/h per IP, login 10/min per IP+email, reset request 5/h per IP+email.

---

## 9. Entitlements and the ee/ seam

### 9.1 Catalog (core, `@quillsign/core/plans`)
Keys are binding (decision product:entitlement-keys):
```ts
type PlanId = 'community' | 'free' | 'pro' | 'team' | 'enterprise'
type FeatureKey = 'teams' | 'shared_templates' | 'bulk_send' | 'branding' | 'white_label' | 'embedded_signing'
  | 'sso' | 'scim' | 'org_audit_log' | 'retention_policies' | 'legal_hold' | 'sms_verification'
  | 'id_verification' | 'integrations' | 'analytics' | 'advanced_signatures' | 'webhooks'
type LimitKey = 'envelopes_per_month' | 'signers_per_envelope' | 'templates' | 'api_requests_per_day' | 'retention_days'
interface PlanDef { id: PlanId; name: string; priceLabel: string; features: Record<FeatureKey, boolean>; limits: Record<LimitKey, number | null> }
const PLANS: Record<PlanId, PlanDef>
const COMMERCIAL_FEATURES: FeatureKey[]   // everything except 'webhooks'
```
`community`: all commercial features false, `webhooks` true, all limits null.

### 9.2 Resolution (server `entitlements` module)
```ts
interface EntitlementProvider {             // registered by ee; community has a default
  resolve(workspaceId: string): Promise<{ plan: PlanId; source: EntitlementSource; license?: LicenseInfo }>
}
```
- Default provider (community, no ee loaded): `selfhost` ⇒ `community`; `cloud` ⇒ subscription row
  plan or `free`.
- ee provider (`ee/server/src/licensing`): `selfhost` + valid `QUILLSIGN_LICENSE_KEY` ⇒ license plan
  (`enterprise`), invalid/expired ⇒ `community` + `warning`; `cloud` ⇒ subscription plan.
- `entitlementsFor(workspaceId)` = plan definition ⊕ `entitlement_overrides`, cached per request.
  API: `has(feature)`, `limit(key)`, `usage(key)`.
- Gates: `requireFeature('branding')` middleware ⇒ `402 feature_locked` with `details: { feature, plan }`;
  `checkLimit('envelopes_per_month', n)` at send ⇒ `402 quota_exceeded` with `details: { limit, used }`.
  Usage `envelopes_per_month` = envelopes of the workspace with `sent_at` in the current UTC month.
- License key format: `qsl1.<base64url(payload JSON)>.<base64url(Ed25519 signature)>`, payload
  `{ licensee, plan: 'enterprise', seats, features?: FeatureKey[], issuedAt, expiresAt }`. Verified offline
  with the public key in ee; `ee/server` script `license:issue` creates dev keys from a dev private key.

### 9.3 Plugin seam
```ts
interface QuillsignPlugin {
  name: string
  schema?: Record<string, unknown>                 // drizzle tables, passed to ensureSchema
  register(app: Hono<AppEnv>, deps: Deps): void | Promise<void>   // mount routes under /api/ee/*
}
interface Hooks {                                  // community calls these, ee may replace them
  entitlementProvider: EntitlementProvider
  branding(workspaceId: string): Promise<Branding | null>        // default: null
}
```
- `loadPlugins()` does `await import('@quillsign/ee-server')` inside try/catch; if the package is
  absent (community-only build) the server runs with defaults. `@quillsign/ee-server` default-exports
  `QuillsignPlugin` and may mutate `deps.hooks`.
- Web: `apps/web/src/app/ee.ts` uses `import.meta.glob('../../../../ee/web/src/routes/*.tsx')` so the
  community build works with `ee/` removed. ee web modules export `{ path, element, nav? }`.
- UI never hides locked features: `<FeatureGate feature="branding">` renders children when entitled,
  otherwise an upgrade card (copy per DESIGN.md) with the plan that unlocks it (`lowestPlanWith(feature)` from core).

---

## 10. REST API contract

Base path `/api`. JSON in and out (`Content-Type: application/json; charset=utf-8`) unless noted.
Times are ISO 8601 UTC strings. Ids are opaque strings. All types are in §11.

**Errors**: non-2xx bodies are always `ApiError`:
`{ "error": { "code": ErrorCode, "message": string, "details"?: unknown } }`.

| Status | Codes |
|---|---|
| 400 | `bad_request` |
| 401 | `unauthenticated` |
| 402 | `feature_locked`, `quota_exceeded` |
| 403 | `forbidden`, `csrf_failed`, `access_code_required` |
| 404 | `not_found`, `token_invalid` |
| 409 | `conflict`, `email_taken`, `invalid_state`, `not_your_turn` |
| 410 | `token_expired`, `envelope_closed` |
| 413 | `payload_too_large` |
| 415 | `unsupported_media_type` |
| 422 | `validation_failed` (details: `{ path: string, message: string }[]`), `pdf_invalid`, `pdf_encrypted`, `send_blocked` (details: `SendProblem[]`) |
| 423 | `access_code_locked` |
| 429 | `rate_limited` (header `Retry-After`) |
| 500 | `internal` |

**Auth column**: `public`, `user` (session cookie + CSRF on mutations, or API key), `token` (signer path token).
Every `user` endpoint scopes to workspaces the user belongs to; foreign ids return 404.

### 10.1 Health
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/health` | public | | `200 { ok: true, version: string, mode: 'selfhost'|'cloud' }` |

### 10.2 Auth
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| POST | `/api/auth/signup` | public | `SignupRequest` | `201 AuthSession` + sets `qs_session`. `409 email_taken`. |
| POST | `/api/auth/login` | public | `LoginRequest` | `200 AuthSession` + cookie. `401 unauthenticated` with message "Email or password is incorrect." |
| POST | `/api/auth/logout` | user | `{}` | `204`, clears cookie. |
| GET | `/api/auth/me` | user | | `200 AuthSession` or `401`. |
| POST | `/api/auth/password-reset/request` | public | `{ email }` | `202 {}` always (no enumeration). Mail `password_reset` with link `${APP_URL}/reset?token=…`. |
| POST | `/api/auth/password-reset/confirm` | public | `{ token, password }` | `200 AuthSession` (logged in, other sessions revoked). `404 token_invalid`, `410 token_expired`. |
| POST | `/api/auth/verify-email` | public | `{ token }` | `200 { verified: true }`. Link in mail: `${APP_URL}/verify-email?token=…`. |
| POST | `/api/auth/verify-email/resend` | user | `{}` | `202 {}` |
| PATCH | `/api/auth/me` | user | `{ name?: string }` | `200 AuthSession` |
| POST | `/api/auth/password` | user | `{ currentPassword, newPassword }` | `204`; other sessions revoked. |

### 10.3 Workspaces
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/workspaces` | user | | `200 { items: WorkspaceSummary[] }` |
| POST | `/api/workspaces/:id/activate` | user | `{}` | `200 AuthSession` (sets `active_workspace_id`). |
| POST | `/api/workspaces` | user + `teams` | `{ name }` | `201 WorkspaceSummary` (ee-gated; `402 feature_locked` otherwise). |

Envelopes listed/created by `user` endpoints use the session's active workspace; access to a
specific envelope id is allowed in any workspace the user is a member of.

### 10.4 Envelopes (sender)
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/envelopes` | user | query `ListEnvelopesQuery` | `200 Paginated<EnvelopeSummary>` |
| POST | `/api/envelopes` | user | `CreateEnvelopeRequest` | `201 Envelope` (status `draft`, audit `envelope.created`) |
| GET | `/api/envelopes/:id` | user | | `200 Envelope` |
| PATCH | `/api/envelopes/:id` | user | `UpdateEnvelopeRequest` | `200 Envelope`. Draft only else `409 invalid_state`. |
| DELETE | `/api/envelopes/:id` | user | | `204`. Draft only. |
| POST | `/api/envelopes/:id/documents` | user | `multipart/form-data`, field `file` (one PDF per request; ≤ MAX_UPLOAD_MB) | `201 DocumentInfo`. Draft only. `415` not PDF, `422 pdf_invalid|pdf_encrypted`, `413`. Appended at the end. |
| PATCH | `/api/envelopes/:id/documents/:docId` | user | `{ filename?: string, position?: number }` | `200 Envelope` (positions renumbered 0..n-1). Draft only. |
| DELETE | `/api/envelopes/:id/documents/:docId` | user | | `200 Envelope` (its fields deleted). Draft only. |
| GET | `/api/envelopes/:id/documents/:docId/file` | user | | `200 application/pdf` original bytes, `Content-Disposition: attachment; filename*=UTF-8''…`, `Cache-Control: private, no-store`. Audit `document.downloaded` when status ≠ draft. |
| GET | `/api/envelopes/:id/documents/:docId/preview` | user | | `200 application/pdf` same original and authz as `/file`, `Content-Disposition: inline`, `Cache-Control: private, no-store`. **Not audited**: for on-screen page rendering only (web thumbnails, composer). Download links must use `/file`. |
| PUT | `/api/envelopes/:id/recipients` | user | `PutRecipientsRequest` | `200 Envelope`. Draft only. Full replace: items with `id` update that recipient, items without are created, missing ones deleted with their fields. |
| PUT | `/api/envelopes/:id/fields` | user | `PutFieldsRequest` | `200 Envelope`. Draft only. Full replace with the same id semantics. Validates recipient is a `signer` of this envelope, document belongs to it, page in range, box within page. |
| POST | `/api/envelopes/:id/send` | user | `SendEnvelopeRequest` | `200 Envelope` (status `sent`). `422 send_blocked`, `402 quota_exceeded`. |
| POST | `/api/envelopes/:id/void` | user | `{ reason: string }` | `200 Envelope` |
| PATCH | `/api/envelopes/:id/recipients/:rid` | user | `CorrectRecipientRequest` | `200 Envelope` (draft: plain edit; sent: correction per §4.2) |
| POST | `/api/envelopes/:id/recipients/:rid/remind` | user | `{}` | `200 Recipient`. `429` if reminded < 1 h ago. |
| POST | `/api/envelopes/:id/sign-link` | user | `{}` | `200 { url: string }`. For a sender who is also a signer: issues a fresh token for the recipient whose email equals the current user's email and whose turn it is; `409 not_your_turn` otherwise. Powers "Action required → Sign now". |
| GET | `/api/envelopes/:id/completed` | user | | `200 application/pdf` completed PDF (certificate appended). `409 invalid_state` if not completed. |
| GET | `/api/envelopes/:id/certificate` | user | | `200 application/pdf` standalone certificate. |
| GET | `/api/envelopes/:id/audit` | user | | `200 AuditTrail` |

`ListEnvelopesQuery`: `view?: 'action_required'|'waiting'|'completed'|'drafts'|'closed'|'all'` (default
`all`; `action_required` = sent envelopes where the current user is a signer whose turn it is;
`waiting` = sent envelopes created by the user not needing their action; `closed` = declined|voided|expired),
`q?: string` (title or recipient name/email, case-insensitive substring), `cursor?: string`, `limit?: number` (1..100, default 25).
Order: `updated_at desc, id desc`; `cursor` is opaque.

### 10.5 Signer (token)
All under `/api/sign/:token`. No cookies needed except `qs_signer` for access-code recipients.
Every response sets `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/sign/:token` | | `200 SignerView`. First successful GET by a `sent` recipient sets `viewed` and audits `recipient.viewed` (only if access code not required or already passed). Terminal envelopes return a `SignerView` with `state` explaining (no documents). |
| POST | `/api/sign/:token/access-code` | `{ code: string }` | `200 SignerView` + `qs_signer` cookie. `403 access_code_required` (wrong code, `details: { attemptsLeft }`), `423 access_code_locked`. |
| GET | `/api/sign/:token/documents/:docId` | | `200 application/pdf` original bytes while the envelope is `sent` and the signer may view. After completion use `/completed`; terminal states return `410 envelope_closed`. |
| POST | `/api/sign/:token/consent` | `ConsentRequest` | `200 SignerView` (consent recorded, audit `recipient.consented` with version + sha256). `422` unknown disclosure version. |
| POST | `/api/sign/:token/submit` | `SubmitSigningRequest` | `200 SubmitSigningResponse`. Requires consent (`409 invalid_state` "Consent required"), routing turn, all required own fields valued, adopted marks for any signature/initials field. Atomic: values + signatures stored, recipient `signed`, audit `recipient.signed`, next step invited or completion triggered. Idempotency: a second submit returns `409 invalid_state`. |
| POST | `/api/sign/:token/decline` | `{ reason: string }` (1..500) | `200 SignerView`; envelope `declined`. |
| GET | `/api/sign/:token/completed` | | `200 application/pdf` (completed envelopes only, within download window). Audit `document.downloaded`. |
| GET | `/api/sign/:token/certificate` | | `200 application/pdf` standalone certificate. |

Draft field values are kept client-side until submit (v1: no partial save).

### 10.6 Audit and verification
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/envelopes/:id/audit` | user | | `200 AuditTrail` |
| POST | `/api/verify` | public, 30/min per IP | `{ sha256: string }` (64 lowercase hex) | `200 VerifyResult` |

### 10.7 Entitlements and plans
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/entitlements` | user | | `200 Entitlements` for the active workspace |
| GET | `/api/plans` | public | | `200 { items: PlanDef[] }` (for pricing page; web may also import `PLANS` directly) |
| PUT | `/api/ee/admin/workspaces/:id/plan` | instance admin, cloud mode, ee | `{ plan: PlanId, seats?: number }` | `200 Entitlements` (manual plan assignment) |

### 10.8 API keys (v1.x, community)
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/api-keys` | user (session only) | | `200 { items: ApiKey[] }` |
| POST | `/api/api-keys` | user (session only) | `{ name: string }` | `201 CreateApiKeyResponse` (secret shown once) |
| DELETE | `/api/api-keys/:id` | user (session only) | | `204` (revokes) |

### 10.9 ee: branding (first commercial feature)
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/ee/branding` | user | | `200 Branding` (`{ logoUrl: null, accentColor: null }` if unset). Readable without entitlement so UI can preview. |
| PUT | `/api/ee/branding` | user + `branding` (owner/admin) | `{ accentColor: string | null }` (`#rrggbb`, contrast-checked ≥ 4.5:1 on white) | `200 Branding`; `402 feature_locked` |
| POST | `/api/ee/branding/logo` | user + `branding` | multipart `file` PNG/JPEG ≤ 1 MB (SVG rejected) | `200 Branding` |
| DELETE | `/api/ee/branding/logo` | user + `branding` | | `200 Branding` |
| GET | `/api/branding/:workspaceId/logo` | public | | image bytes; only served when the workspace's entitlement is active. |
The signer view and emails include `branding` via `hooks.branding(workspaceId)`.

### 10.10 Templates (personal templates with roles, community; task #23)
A template is a reusable draft: documents + role placeholders + fields per role. Personal: only its creator
sees it (in any workspace they belong to; co-members get 404 — the shared library is ee `shared_templates`).
List/create use the active workspace. Writes need owner|admin|member in the template's workspace (viewer 403).

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/templates` | user | | `200 { items: TemplateSummary[] }` (yours in the active workspace, `updated_at desc`) |
| POST | `/api/templates` | user | `CreateTemplateRequest` | `201 Template`. `402 quota_exceeded` (`details {key:'templates', limit, used}`) when the workspace is at its plan's `templates` limit (free 3). With `fromEnvelopeId` (an envelope you can read, any status): copies its documents, recipients as roles named `Signer 1`, `CC 1`… and their fields (no people, no values); `404` if not readable. |
| GET | `/api/templates/:id` | user | | `200 Template` |
| PATCH | `/api/templates/:id` | user | `UpdateTemplateRequest` | `200 Template` |
| DELETE | `/api/templates/:id` | user | | `204` (envelopes created from it are untouched) |
| POST | `/api/templates/:id/documents` | user | multipart `file` (same rules as envelope uploads: `415`, `422 pdf_invalid|pdf_encrypted`, `413`; max 20 per template) | `201 DocumentInfo` |
| PATCH | `/api/templates/:id/documents/:docId` | user | `UpdateDocumentRequest` | `200 Template` |
| DELETE | `/api/templates/:id/documents/:docId` | user | | `200 Template` (its fields deleted) |
| GET | `/api/templates/:id/documents/:docId/file` | user | | `200 application/pdf` |
| PUT | `/api/templates/:id/roles` | user | `PutTemplateRolesRequest` | `200 Template`. Full replace (id semantics as recipients); removing a role, or turning a signer role into cc, deletes its fields. Names unique (case-insensitive). |
| PUT | `/api/templates/:id/fields` | user | `PutTemplateFieldsRequest` | `200 Template`. Full replace; role must be a signer role of this template, document/page/box validated like envelope fields. |
| POST | `/api/templates/:id/envelopes` | user | `CreateEnvelopeFromTemplateRequest` | `201 Envelope` (draft, or `sent` with `send: true`). Exactly one person per role (`422` otherwise; missing role → `{path:'recipients', message:'Choose someone for the <Role> role.'}`); `409 invalid_state` if the template has no documents or roles. Built with the envelope services (documents copied, recipients keep role order/routing/colour, fields mapped); audit `envelope.created` carries `data.templateId` + `templateTitle`. Title/subject/message/expiry default to the template's. `send: true` applies every send check (`422 send_blocked`, `402 quota_exceeded`) and is all-or-nothing: on failure no draft is left behind. |

---

## 11. Shared TypeScript types (`packages/core/src/api/*.ts`, exported from `@quillsign/core`)

These are the contract. Server responses must satisfy them; the web client is typed by them.
Request bodies also get zod schemas in `packages/core/src/api/schemas.ts` (`signupRequestSchema`,
… one per request type, `satisfies z.ZodType<T>`), used by the server for validation and by web forms.

```ts
// ---- primitives ----
export type Id = string
export type IsoDateTime = string
export type Sha256Hex = string

export type EnvelopeStatus = 'draft' | 'sent' | 'completed' | 'declined' | 'voided' | 'expired'
export type RecipientRole = 'signer' | 'cc'
export type RecipientStatus = 'pending' | 'sent' | 'viewed' | 'signed' | 'declined'
export type FieldKind = 'signature' | 'initials' | 'name' | 'email' | 'date_signed' | 'text' | 'checkbox'
export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer'
export type MarkMethod = 'draw' | 'type' | 'upload'
export type ActorType = 'user' | 'recipient' | 'system' | 'api_key'

export type ErrorCode =
  | 'bad_request' | 'unauthenticated' | 'feature_locked' | 'quota_exceeded' | 'forbidden' | 'csrf_failed'
  | 'access_code_required' | 'not_found' | 'token_invalid' | 'conflict' | 'email_taken' | 'invalid_state'
  | 'not_your_turn' | 'token_expired' | 'envelope_closed' | 'payload_too_large' | 'unsupported_media_type'
  | 'validation_failed' | 'pdf_invalid' | 'pdf_encrypted' | 'send_blocked' | 'access_code_locked'
  | 'rate_limited' | 'internal'
export interface ApiError { error: { code: ErrorCode; message: string; details?: unknown } }

export interface Paginated<T> { items: T[]; nextCursor: string | null }

/** Displayed page geometry at scale 1 (after /Rotate, CropBox origin), in PDF points. */
export interface PageInfo { width: number; height: number; rotation: 0 | 90 | 180 | 270 }

// ---- auth / workspaces ----
export interface User { id: Id; email: string; name: string; emailVerified: boolean; isInstanceAdmin: boolean; createdAt: IsoDateTime }
export interface WorkspaceSummary { id: Id; name: string; kind: 'personal' | 'team'; role: WorkspaceRole }
export interface AuthSession { user: User; workspaces: WorkspaceSummary[]; activeWorkspaceId: Id; csrfToken: string }
export interface SignupRequest { name: string; email: string; password: string }
export interface LoginRequest { email: string; password: string }
export interface PasswordResetRequest { email: string }
export interface PasswordResetConfirm { token: string; password: string }

// ---- envelopes ----
export interface DocumentInfo {
  id: Id; filename: string; position: number; sizeBytes: number; sha256: Sha256Hex
  pageCount: number; pages: PageInfo[]; createdAt: IsoDateTime
}
export interface Recipient {
  id: Id; name: string; email: string; role: RecipientRole; routingOrder: number; status: RecipientStatus
  colorIndex: number                   // 0..7, stable; maps to --qs-recipient-{colorIndex+1}-*
  hasAccessCode: boolean; accessCodeLocked: boolean
  invitedAt: IsoDateTime | null; viewedAt: IsoDateTime | null; signedAt: IsoDateTime | null
  declinedAt: IsoDateTime | null; declineReason: string | null
}
export interface Field {
  id: Id; recipientId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number      // display-space points, page 0-based
  required: boolean; label: string | null; fontSize: number | null
  value: string | null                 // filled after the recipient signed (checkbox: 'true'|'false')
  signatureId: Id | null               // for signature/initials after signing
}
export interface UserRef { id: Id; name: string; email: string }
export interface EnvelopeSummary {
  id: Id; title: string; status: EnvelopeStatus
  createdAt: IsoDateTime; updatedAt: IsoDateTime; sentAt: IsoDateTime | null; completedAt: IsoDateTime | null
  expiresAt: IsoDateTime | null
  sender: UserRef
  recipients: Pick<Recipient, 'id' | 'name' | 'email' | 'role' | 'status' | 'routingOrder' | 'colorIndex'>[]
  actionRequired: boolean              // current user is a signer whose turn it is
}
export interface Envelope extends EnvelopeSummary {
  subject: string | null; message: string | null; expiryDays: number
  voidedAt: IsoDateTime | null; voidReason: string | null; declinedAt: IsoDateTime | null; expiredAt: IsoDateTime | null
  documents: DocumentInfo[]; recipients: Recipient[]; fields: Field[]
  completedSha256: Sha256Hex | null
  signatures: { id: Id; recipientId: Id; kind: 'signature' | 'initials'; imageDataUrl: string }[]  // after signing
}
export interface CreateEnvelopeRequest { title: string; subject?: string | null; message?: string | null; expiryDays?: number }
export interface UpdateEnvelopeRequest { title?: string; subject?: string | null; message?: string | null; expiryDays?: number }
export interface RecipientInput {
  id?: Id; name: string; email: string; role: RecipientRole; routingOrder: number
  colorIndex?: number                  // optional; server assigns on create, keeps on update
  accessCode?: string | null          // undefined = keep, null = remove, string = set (4..32 chars)
}
export interface PutRecipientsRequest { recipients: RecipientInput[] }   // 1..(signers_per_envelope limit)
export interface FieldInput {
  id?: Id; recipientId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number
  required?: boolean; label?: string | null; fontSize?: number | null
}
export interface PutFieldsRequest { fields: FieldInput[] }                // max 500
export interface SendEnvelopeRequest { subject?: string | null; message?: string | null }
export interface VoidEnvelopeRequest { reason: string }
export interface CorrectRecipientRequest { name?: string; email?: string; accessCode?: string | null }
export type SendProblem =
  | { code: 'no_documents' }
  | { code: 'no_signers' }
  | { code: 'signer_without_signature_field'; recipientId: Id }
  | { code: 'field_out_of_bounds'; fieldId: Id }
  | { code: 'too_many_pages'; limit: number; pages: number }
  | { code: 'too_many_signers'; limit: number; signers: number }
  | { code: 'email_not_verified' }
export interface ListEnvelopesQuery {
  view?: 'action_required' | 'waiting' | 'completed' | 'drafts' | 'closed' | 'all'
  q?: string; cursor?: string; limit?: number
}

// ---- signer ----
export interface Disclosure { version: string; title: string; bodyMarkdown: string; sha256: Sha256Hex }
export type SignerState =
  | 'access_code_required' | 'consent_required' | 'ready'      // can act
  | 'not_your_turn' | 'signed' | 'declined'                      // this recipient cannot act now
  | 'envelope_completed' | 'envelope_declined' | 'envelope_voided' | 'envelope_expired'
export interface SignerField extends Omit<Field, 'value' | 'signatureId'> {
  mine: boolean
  recipientName: string                // for labelling other signers' fields
  prefill: string | null               // mine: name/email/date_signed suggestion
  value: string | null                 // others' completed values (text/checkbox), null for mine until submit
  imageDataUrl: string | null          // others' completed signature/initials
}
export interface SignerView {
  state: SignerState
  envelope: { id: Id; title: string; message: string | null; status: EnvelopeStatus; expiresAt: IsoDateTime | null }
  sender: { name: string; email: string }
  recipient: { id: Id; name: string; email: string; role: RecipientRole; status: RecipientStatus; consentedAt: IsoDateTime | null }
  documents: DocumentInfo[]            // empty when state is access_code_required or envelope_voided/declined/expired
  fields: SignerField[]                // empty when documents is empty
  disclosure: Disclosure               // current version, shown when state === 'consent_required'
  downloads: { completed: boolean; certificate: boolean }
  branding: Branding | null
  accessCodeAttemptsLeft: number | null
}
export interface ConsentRequest { agreed: true; disclosureVersion: string }
export interface AdoptedMark { method: MarkMethod; imagePng: string }   // data:image/png;base64,…  ≤ 1 MB, ≤ 2000×1000 px
export interface SubmitSigningRequest {
  values: { fieldId: Id; value: string }[]   // text ≤ 1000 chars, name/email editable text, checkbox 'true'|'false'
  signature?: AdoptedMark                    // required if any own signature field
  initials?: AdoptedMark                     // required if any own initials field
  timeZone?: string                          // IANA, used to format date_signed (default UTC)
}
// date_signed values are always set by the server: formatted with Intl 'en-US' { dateStyle: 'long' } in timeZone.
// email fields are always the recipient's email (client value ignored).
export interface SubmitSigningResponse { recipientStatus: 'signed'; envelopeStatus: EnvelopeStatus; view: SignerView }
export interface DeclineRequest { reason: string }

// ---- audit / verify ----
export type AuditEventType =
  | 'envelope.created' | 'envelope.sent' | 'recipient.invited' | 'recipient.email_failed' | 'recipient.viewed'
  | 'recipient.consented' | 'recipient.access_code_passed' | 'recipient.access_code_failed' | 'recipient.signed'
  | 'recipient.declined' | 'recipient.reminded' | 'recipient.corrected' | 'envelope.completed'
  | 'envelope.voided' | 'envelope.expired' | 'document.downloaded'
export interface AuditEvent {
  id: Id; seq: number; type: AuditEventType
  actor: { type: ActorType; id: Id | null; label: string }
  ip: string | null; userAgent: string | null
  data: Record<string, unknown>; createdAt: IsoDateTime
  prevHash: Sha256Hex; hash: Sha256Hex
}
export interface AuditTrail { envelopeId: Id; events: AuditEvent[]; chain: { valid: boolean; brokenAtSeq: number | null; headHash: Sha256Hex } }
export interface VerifyRequest { sha256: Sha256Hex }
export type VerifyResult =
  | { match: 'none' }
  | { match: 'original' | 'completed' | 'certificate'; envelopeId: Id; title: string; status: EnvelopeStatus; completedAt: IsoDateTime | null }

// ---- entitlements ----
export type EntitlementSource = 'community' | 'subscription' | 'license'
export interface Entitlements {
  plan: { id: PlanId; name: string }
  source: EntitlementSource
  features: Record<FeatureKey, boolean>
  limits: Record<LimitKey, number | null>
  usage: { envelopes_per_month: number; templates: number }
  license: { licensee: string; expiresAt: IsoDateTime } | null
  warning: string | null                        // e.g. "License expired on …; running as Community."
}
export interface ApiKey { id: Id; name: string; prefix: string; createdAt: IsoDateTime; lastUsedAt: IsoDateTime | null; createdBy: UserRef }
export interface CreateApiKeyResponse { apiKey: ApiKey; secret: string }
export interface Branding { logoUrl: string | null; accentColor: string | null }

// ---- templates (§10.10; packages/core/src/api/templates.ts) ----
export interface TemplateRole { id: Id; name: string; role: RecipientRole; routingOrder: number; colorIndex: number }
export interface TemplateField {
  id: Id; roleId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number
  required: boolean; label: string | null; fontSize: number | null
}
export interface TemplateSummary {
  id: Id; title: string; createdAt: IsoDateTime; updatedAt: IsoDateTime
  documentCount: number; pageCount: number; roles: TemplateRole[]
}
export interface Template extends TemplateSummary {
  subject: string | null; message: string | null; expiryDays: number | null
  documents: DocumentInfo[]; fields: TemplateField[]
}
export interface CreateTemplateRequest { title: string; subject?: string | null; message?: string | null; expiryDays?: number | null; fromEnvelopeId?: Id }
export interface UpdateTemplateRequest { title?: string; subject?: string | null; message?: string | null; expiryDays?: number | null }
export interface TemplateRoleInput { id?: Id; name: string; role: RecipientRole; routingOrder: number; colorIndex?: number }
export interface PutTemplateRolesRequest { roles: TemplateRoleInput[] }
export interface TemplateFieldInput {
  id?: Id; roleId: Id; documentId: Id; kind: FieldKind
  page: number; x: number; y: number; w: number; h: number
  required?: boolean; label?: string | null; fontSize?: number | null
}
export interface PutTemplateFieldsRequest { fields: TemplateFieldInput[] }
export interface TemplateRoleAssignment { roleId: Id; name: string; email: string; accessCode?: string | null }
export interface CreateEnvelopeFromTemplateRequest {
  recipients: TemplateRoleAssignment[]
  title?: string; subject?: string | null; message?: string | null; expiryDays?: number
  send?: boolean
}
// zod: createTemplateRequestSchema, updateTemplateRequestSchema, putTemplateRolesRequestSchema,
// putTemplateFieldsRequestSchema, createEnvelopeFromTemplateRequestSchema (core/api/schemas)

// ---- certificate input (core, used by server completion) ----
export interface CertificateInput {
  envelope: { id: Id; title: string; createdAt: IsoDateTime; sentAt: IsoDateTime; completedAt: IsoDateTime }
  sender: UserRef
  documents: { filename: string; pageCount: number; sha256: Sha256Hex }[]
  completedSha256: Sha256Hex | null              // null when embedding in the completed PDF itself
  recipients: {
    name: string; email: string; role: RecipientRole; routingOrder: number
    authentication: ('email_link' | 'access_code')[]
    consent: { at: IsoDateTime; disclosureVersion: string; disclosureSha256: Sha256Hex } | null
    viewedAt: IsoDateTime | null; signedAt: IsoDateTime | null; declinedAt: IsoDateTime | null
    ip: string | null; userAgent: string | null
    signaturePng: Uint8Array | null
  }[]
  events: AuditEvent[]
  auditHeadHash: Sha256Hex
  verifyUrl: string                              // `${APP_URL}/verify`
  branding: Branding | null
}
```
Core also exports: `newId`, `sha256Hex`, `canonicalJson`, `hashAuditEvent`, `verifyChain`,
`CONSENT_DISCLOSURE` (current `Disclosure`, text per PRODUCT.md §6.4 with `{senderName}`/`{senderEmail}`
placeholders; the hash is over the template text), `PLANS`, `lowestPlanWith`, the state machine
functions (§4), `readPdfInfo`, `stampPdf`, `rebuildFromImages`, `buildCertificate`, `TEXT_PAD`,
`LINE_FACTOR`, `baselineOffset`.

---

## 12. Web app structure and routes

Stack: React 19, Vite, TypeScript, **react-router v7** (data router, `createBrowserRouter`),
**TanStack Query v5** for server state, plain CSS with design tokens (`docs/design-tokens.css`
copied to `apps/web/src/styles/tokens.css`, owned by design). No CSS framework.

```
apps/web/src/
├── main.tsx
├── app/                      # frontend-shell: router.tsx, AppShell, PublicShell, RequireAuth, ee.ts, NotFound
├── lib/
│   ├── api/                  # frontend-shell: client.ts (fetch wrapper, CSRF header, ApiError → ApiClientError),
│   │                         #   auth.ts, envelopes.ts, signing.ts, entitlements.ts, verify.ts (one fn per endpoint)
│   ├── pdf.ts                # pdf.js loader (from MVP)
│   └── session.tsx           # AuthProvider/useSession, useEntitlements, FeatureGate
├── components/
│   └── pdf/                  # shared viewer pieces moved from MVP: PageView, FieldBox, SignatureModal
├── ui/                       # design-system primitives (decision design:ui-kit, owned by frontend-shell)
├── features/
│   ├── quick-sign/           # MVP App.tsx moved here, home route
│   ├── marketing/            # landing sections, pricing
│   ├── auth/                 # login, signup, reset, verify-email
│   ├── dashboard/            # envelope list
│   ├── envelope/             # envelope detail (status, audit timeline, actions)
│   ├── composer/             # create/edit draft and send
│   ├── signing/              # signer flow incl. ConsentStep
│   ├── settings/             # profile, workspace, plan, branding (ee gate), api keys
│   └── verify/               # public verify page
└── styles/
```

| Route | Feature | Auth |
|---|---|---|
| `/` | quick-sign (+ marketing sections when no document is open) | public |
| `/pricing` | marketing | public |
| `/verify` | verify | public |
| `/login`, `/signup`, `/reset`, `/verify-email` | auth | public |
| `/sign/:token` | signing | token |
| `/dashboard` | dashboard | user |
| `/envelopes/new` | composer (creates draft then redirects to edit) | user |
| `/envelopes/:id/edit` | composer (draft only; non-draft redirects to detail) | user |
| `/envelopes/:id` | envelope detail | user |
| `/settings`, `/settings/:section` | settings | user |

- API client: `api.get/post/put/patch/del<T>(path, body?)`, `credentials: 'same-origin'`,
  adds `X-CSRF-Token` from the session on mutations, throws `ApiClientError { status, code, message, details }`.
  Downloads use plain links (`<a href="/api/envelopes/:id/completed">`), which send the cookie.
- Quick Sign stays client-only: its feature folder must not import `lib/api`. A lint rule
  (`no-restricted-imports` in oxlint config for `features/quick-sign/**`) enforces it.
- "Send for signature" from Quick Sign hands the in-memory PDF bytes to the composer through a
  module-level handoff store (`features/composer/handoff.ts`), and only after the user is signed in
  and confirms that the document will be uploaded.

---

## 13. Testing strategy and isolated instances

- **Unit (vitest)**: core (state machine, routing, canonical JSON/hash chain, `displayToPdf` vs
  pdf.js, stamping round-trip by re-reading with pdf-lib, certificate renders with Unicode names),
  web pure logic. Co-located `*.test.ts`.
- **Server integration (vitest)**: `createTestApp()` in `apps/server/src/testing/` builds `Deps` with
  a temp `DATA_DIR` (`fs.mkdtemp`), `file:` libsql DB, outbox mailer, fake clock, `RATE_LIMIT=off`;
  drives the Hono app with `app.request()` (no port). Helpers: `signupAndLogin()` returning a cookie
  jar + csrf, `readOutbox(dataDir, filter)` returning parsed `MailMessage`s, `fixturePdf(name)`.
  Fixtures in `packages/core/test-fixtures/` (simple, rotated 90, cropbox offset, multi-page, encrypted).
  Every endpoint gets at least: happy path, unauthenticated, other-workspace 404, invalid state.
- **E2E (Playwright, `e2e/`)**: `globalSetup` builds web + server once, then starts the production
  server (`node apps/server/dist/main.js`) with `PORT=${E2E_PORT:-4700}`, `DATA_DIR=$(mktemp -d)`,
  `APP_URL=http://127.0.0.1:${PORT}`, `MAIL_DRIVER=outbox`, `RATE_LIMIT=off`. Tests read signing links
  from `${DATA_DIR}/outbox/*.json` `meta.links.sign`. Core flows: Quick Sign (asserts no request body
  contains PDF bytes), signup → compose → send → two sequential signers → completed → certificate
  hash verifies; decline; void; access code.
- **Screenshots**: `pnpm screenshot` runs the `screenshots` Playwright project (desktop 1440×900 and
  mobile 390×844) against the same isolated instance, saving to `.swarm/screenshots/NN-slug.png`.
- **Isolated instances for agents**: every agent running anything long-lived picks its own ports and
  data dir, e.g.
  `PORT=8811 WEB_PORT=5311 DATA_DIR=.data/frontend-signing pnpm dev`.
  Convention: choose `k` in 10..99 not in use (`lsof -i :88k`), `PORT=88k`, `WEB_PORT=53k`,
  `DATA_DIR=.data/<agent-name>`; put the ports in your board `agents.focus`. Never use the defaults
  for long-running processes; kill your servers when done. `.data/` is disposable: delete your own
  subdir to reset schema.

---

## 14. Conventions and security checklist

- Small files (aim < 300 lines), one concern each. Named exports. No default exports except
  React route modules and the ee plugin.
- No `any` in exported signatures. Validate every request body/query with the core zod schemas.
- Every route handler: authenticate → authorize (workspace or token scope) → validate → act →
  audit (in the same transaction) → respond. Foreign ids ⇒ 404.
- Uploads: check `Content-Length` and stream limit, magic bytes `%PDF-`, parse with pdf-lib
  (`ignoreEncryption: false`) to reject broken/encrypted, page count > 0, sanitize filename (strip path
  separators/control chars, ≤ 200 chars, ensure `.pdf`). Never use client names in storage keys.
- Signature PNGs: decode header, check magic + IHDR dims, ≤ 1 MB.
- Response headers on all routes: `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`
  (`no-referrer` on `/sign`), CSP on the HTML (`default-src 'self'; img-src 'self' data: blob:;
  worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'`), `frame-ancestors 'none'`.
- PDFs are served with `Content-Disposition: attachment` from the API (the web viewer fetches bytes
  and renders with pdf.js), never inline HTML.
- Logs: structured JSON lines, no tokens, passwords, access codes, document bytes, or signature images.
- Clock: always `deps.clock()` on the server, so tests control expiry.
