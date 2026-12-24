# ops (instance operations, task #194)

Mounted at `/api/admin` (instance administrators, browser session only). No tables of its own.

- `stuck.ts` — `checkStuckEnvelopes(deps, {retry?, log?})`: `sent` envelopes whose signers all signed more than
  `STUCK_ENVELOPE_MINUTES` ago, with a reason (`retry_pending` | `in_progress` | `gave_up` | `integrity_failed`).
  Logs `ops.envelope_stuck` warnings; with `retry` calls `completeEnvelope` for `retry_pending`.
- `orphans.ts` — `sweepOrphanBlobs(deps, {dryRun?})`: deletes old blobs under managed prefixes that no `files` row
  names, skipping legal holds; aborts if holds cannot be read. Needs `Storage.list()` (fs adapter has it).
- `jobs.ts` — `registerOpsJobs(config)`: `stuck-envelopes` every 5 min, `orphan-sweep` every
  `ORPHAN_SWEEP_INTERVAL_HOURS` (0 = off).
- `routes.ts` — `GET /api/admin/health`, `POST /api/admin/orphan-sweep {dryRun?}`.
- `state.ts` — per-app last results; public `/api/health` reads only the stuck boolean from here.
