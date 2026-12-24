# Contributing to Quillsign

Thanks for helping. Quillsign handles legal documents, so we care about correctness, security and
plain language as much as features.

## Ground rules

- **Quick Sign stays client-only.** Nothing in `apps/web/src/features/quick-sign` may call the API or
  send document bytes or file names over the network. A lint rule enforces the import boundary.
- **Community code never imports `ee/`.** Use the entitlements service on the server and
  `<FeatureGate>` in the web app. The repository must build and run with `ee/` deleted.
- **The API contract is shared.** Request/response types live in `packages/core/src/api`; the
  server and the web client both use them. Contract changes go through a design discussion first.
- `packages/core` must stay DOM-free and Node-free (Web Crypto, pdf-lib, zod only), so it runs in
  the browser and on the server unchanged.

## Workflow

1. `pnpm install`, then `pnpm dev` (see README for ports and data directories).
2. Keep changes focused; small files with one concern each. Named exports (React route pages and
   the ee plugin are the only default exports).
3. Before opening a pull request, run `pnpm check` (typecheck + lint + tests). Add tests: server
   endpoints get at least a happy path, an unauthenticated call, a foreign-workspace 404 and an
   invalid-state case (`apps/server/src/testing` has `createTestApp()` and helpers).
4. UI text is sentence case and plain English; follow `docs/DESIGN.md`.

## Where code goes

| What | Where |
|---|---|
| Web feature screens | `apps/web/src/features/<feature>/` (the route is already registered in `apps/web/src/app/router.tsx`) |
| Shared UI primitives | `apps/web/src/ui/` |
| Typed API calls | `apps/web/src/lib/api/` (one function per endpoint) |
| Server module | `apps/server/src/modules/<module>/{schema,routes,service}.ts` |
| Database tables | the owning module's `schema.ts` (plus one `export *` line in `apps/server/src/db/schema.ts`) |
| Shared types, plans, PDF, hashing | `packages/core/src/` |
| Commercial features | `ee/server/src/<feature>/`, `ee/web/src/routes/` |

There are no migration files during the initial build: the server creates and updates tables on
boot in development. Destructive schema changes require deleting your local `.data/` directory.

## Security

Please report vulnerabilities privately to the maintainers rather than in a public issue. Never
log signer tokens, session tokens, passwords, access codes, document bytes or signature images.

## Licensing of contributions

Contributions outside `ee/` are accepted under the AGPL-3.0 (see `LICENSE`). Contributions to
`ee/` are accepted under the Quillsign Commercial License (see `ee/LICENSE`, section 5).
