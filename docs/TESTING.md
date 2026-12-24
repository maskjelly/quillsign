# Testing Quillsign

How to run unit tests, end-to-end tests and screenshots, including when several agents work in the repo
at the same time. The design is in `docs/ARCHITECTURE.md` §13. This page covers how to use it.

| What | Command | Isolated? |
|---|---|---|
| Unit + server integration (vitest) | `pnpm test` | Yes. No ports. Each server test app gets a temp `DATA_DIR`. |
| One package | `pnpm --filter @quillsign/server test` (or `core`, `web`, `ee-server`) | Yes |
| E2E (Playwright) | `pnpm test:e2e` | Yes. A free port, a temp `DATA_DIR` and a build snapshot per run. |
| One spec / project | `pnpm test:e2e tests/infra.spec.ts --project chromium` | Yes |
| Screenshot scenarios | `SWARM_AGENT=<you> SWARM_TASK=<id> pnpm screenshots` | Yes |
| One-off screenshot | `pnpm screenshot --isolated /pricing` | Yes |
| Typecheck | `pnpm typecheck` (or `pnpm --filter @quillsign/e2e typecheck`) | n/a |

## 1. Unit and integration tests (vitest)

- `pnpm test` runs vitest in every package except e2e. Test files sit next to the code as `*.test.ts`.
- Server modules use `createTestApp()` from `apps/server/src/testing`. It sets up a temp `DATA_DIR`, a
  `file:` libsql DB with the schema pushed, the outbox mailer, a fake clock and no rate limits. Drive
  it with `t.request()`; no port is opened. Helpers: `signupAndLogin`, `loginAs`, `seedUser`,
  `t.outbox({ kind, to })`, `fixturePdf(name)`.
- Nothing listens on a port and every test app has its own directory, so any number of agents can
  run these tests at once.

## 2. End-to-end tests (Playwright, `e2e/`)

### What one run does

`pnpm test:e2e` runs `playwright test` in `e2e/`:

1. **Port.** `playwright.config.ts` takes a free port from the OS, or `E2E_PORT` if you set it, and
   sets `E2E_BASE_URL=http://127.0.0.1:<port>`.
2. **Build.** `global-setup.ts` calls `startInstance()` in `tools/instance.ts`. If any source under
   `apps/web`, `apps/server`, `packages/core` or `ee/*/src` is newer than `apps/*/dist`, it runs
   `pnpm --filter @quillsign/server --filter @quillsign/web build`. The build holds a lock dir,
   `e2e/.cache/build.lock`, so concurrent runs take turns instead of writing `dist` at the same time.
   A lock left by a dead process is removed automatically.
3. **Snapshot.** Still holding the lock, it copies `apps/server/dist` and `apps/web/dist` into a temp
   run dir, `$TMPDIR/quillsign-e2e-XXXX/app`. Another agent can rebuild `dist` while your tests run;
   your server keeps serving its own copy.
4. **Server.** It starts `node app/apps/server/dist/main.js` with `NODE_ENV=test`, `PORT`,
   `HOST=127.0.0.1`, `APP_URL=E2E_BASE_URL`, `DATA_DIR=<run dir>/data`, `DB_AUTO_PUSH=1`,
   `MAIL_DRIVER=outbox`, `RATE_LIMIT=off` and `LOG_LEVEL=warn`. The server gets a minimal environment:
   your shell's `PORT`, `DATA_DIR`, `.env` and similar values do not leak into it. It waits for
   `/api/health` to respond.
5. **Tests.** Workers inherit `E2E_BASE_URL` and `E2E_DATA_DIR`.
6. **Teardown.** It stops the server and deletes the run dir. Set `E2E_KEEP=1` to keep the run dir;
   `server.log`, `instance.json` and `data/outbox/` are in it.

Projects: `chromium` (1440×900) and `mobile` (390×844) run `e2e/tests/**/*.spec.ts`.

### Environment knobs

| Variable | Effect |
|---|---|
| `E2E_PORT` | Fixed port instead of a free one |
| `E2E_BUILD` | `auto` (default: build only if stale), `always`, or `never` (test the existing `dist`, for example while someone else's work in progress breaks the build) |
| `E2E_KEEP=1` | Keep `$TMPDIR/quillsign-e2e-XXXX` (server log, DB, outbox) |
| `E2E_DATA_DIR` | Use this `DATA_DIR`; it is never deleted |
| `E2E_SERVER_<NAME>=v` | Pass `<NAME>=v` to the server, e.g. `E2E_SERVER_QUILLSIGN_MODE=cloud` |
| `E2E_BASE_URL` + `E2E_DATA_DIR` | Test an instance that is **already running** (for example your `pnpm dev` on 53k/88k). Nothing is built or started. |

### Writing a spec

Import `test` and `expect` from `e2e/helpers/test.ts` and the helpers from `e2e/helpers/index.ts`:

```ts
import { expect, test } from '../helpers/test.ts'
import { createEnvelope, pathOf, signingLink, signInBrowser } from '../helpers/index.ts'

test('first signer opens the link', async ({ page, sender }) => {
  // sender = a freshly signed-up account (SignedInClient), new for every test
  const env = await createEnvelope(sender, { recipients: [{ name: 'Rina Okafor' }, { name: 'Tomas Lind' }] })
  const link = await signingLink(env.recipients[0]!.email, { envelopeId: env.id })   // from the dev outbox
  await page.goto(pathOf(link))
  await expect(page.getByRole('heading', { name: 'Consulting Services Agreement' })).toBeVisible()
})

test('sender sees the dashboard', async ({ page, sender }) => {
  await signInBrowser(page.context(), sender)   // copies the session cookie; no login form
  await page.goto('/dashboard')
})
```

Fixtures (`helpers/test.ts`): `instance` (`{ baseURL, dataDir }`), `sender` (a new signed-in API
client) and `shoot` (see §3).

Helpers (`helpers/index.ts`):

- **API** (`api.ts`): `signup({ name?, email?, password? })` and `login(email, password)` return a
  `SignedInClient`. It has `get/post/put/patch/delete<T>()`, which throw `ApiError` with `status` and
  `code` on non-2xx, plus `fetch()` for the raw response and `bytes()` for PDFs. It keeps its own
  cookie jar and sends `X-CSRF-Token` and `Origin` on mutations. `uniqueEmail(prefix)`.
- **Envelopes** (`envelopes.ts`): `createEnvelope(client, spec)` creates the envelope, uploads PDFs,
  sets recipients and fields, and sends it. Spec fields: `documents` (fixture names or
  `{ name, bytes }`, default `sample-agreement.pdf`), `recipients` (`name`, `email`, `role`,
  `routingOrder`, `accessCode`), `routing: 'sequential' | 'parallel'`, `fields: 'signature'` (default:
  one signature field per signer on the last page) or `'none'` or `FieldSpec[]`
  (`{ recipient: index, kind, page, x, y, w?, h? }` in display-space points), and `send: false` for a
  draft. `uploadDocument()`.
- **Outbox** (`outbox.ts`): `readOutbox({ kind, to, envelopeId, recipientId, after })`,
  `waitForMail(filter)` (polls; returns the newest match), `signingLink(email, { envelopeId })` (the
  `meta.links.sign` of the newest `sign_request`), `tokenFromLink(link)` for `/api/sign/:token`
  calls, and `pathOf(link)` for `page.goto`. Read links from `meta.links`, never from the HTML.
- **PDFs** (`pdfs.ts`): `fixturePath`, `fixtureBytes` and `fixtureFile(name)` (for `setInputFiles`).
  Realistic samples are in `e2e/fixtures/` (see its README). Edge cases are in
  `packages/core/test-fixtures/`.
- **Browser** (`browser.ts`): `signInBrowser(context, client)`.

Conventions: every test creates its own account and envelopes, so tests stay independent and can
run in parallel against one instance. Do not depend on other tests' data. Keep product flows in
`e2e/tests/<flow>.spec.ts`. `tests/infra.spec.ts` only proves that the helpers work.

## 3. Screenshots

All screenshots go to `.swarm/screenshots/<NN>-<slug>.png` with a row in the board's `screenshots`
table (PROTOCOL §7). Numbering is safe when several agents take screenshots at once
(`tools/shots.ts`). Set `SWARM_AGENT=<your name>` and `SWARM_TASK=<task id>` so the rows are
attributed to you.

**Scenario screenshots (preferred for anything past a public page):** write
`e2e/screenshots/<area>.shot.ts` with the same fixtures and helpers as the specs, and call
`await shoot('slug', { caption })`. Then run:

```sh
SWARM_AGENT=frontend-signing SWARM_TASK=14 pnpm screenshots
SWARM_AGENT=frontend-signing pnpm screenshots screenshots/signing.shot.ts   # one file
```

Each scenario runs at desktop 1440×900 @2x and mobile 390×844 @3x (`-mobile` is appended to the
slug), on its own isolated instance. These projects only exist when `E2E_SCREENSHOTS=1`, which
`pnpm screenshots` sets, so `pnpm test:e2e` never takes screenshots.

**One-off screenshots:** `pnpm screenshot` (`tools/screenshot.mjs`, `--help` for every option):

```sh
pnpm screenshot --isolated /pricing --mobile                   # own build snapshot + port, stopped after
pnpm screenshot --isolated --login /dashboard                  # signs up a fresh account first
pnpm screenshot http://localhost:5311/ --caption "Home, dev"   # your own running dev instance
pnpm screenshot --base http://localhost:5311 /verify --click 'text=Verify'
```

## 4. Running your own long-lived instance

For a manual `pnpm dev`, follow ARCHITECTURE §13: pick a free `k` from 10 to 99, then run
`PORT=88k WEB_PORT=53k DATA_DIR=.data/<agent> pnpm dev`. Put the ports in your board `agents.focus`
and kill the servers when you are done. Point e2e at it with
`E2E_BASE_URL=http://localhost:53k E2E_DATA_DIR=.data/<agent> pnpm test:e2e`.

## 5. Troubleshooting

- **The build fails during e2e.** Someone's work in progress is broken. Use `E2E_BUILD=never` to
  test the last good `dist`, or fix the build.
- **"waiting for another e2e run to finish building".** Another run holds `e2e/.cache/build.lock`.
  It is removed automatically if its owner died. Otherwise delete it once no e2e run is active.
- **The server did not become healthy.** The error includes the end of `server.log`. Use
  `E2E_KEEP=1` to inspect the run dir.
- **Playwright browser.** Playwright 1.64.1 is pinned in root and in `e2e/` so both use the same
  cached Chromium. Run `pnpm exec playwright install chromium` if it is missing.
