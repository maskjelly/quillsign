# completion (internal)

Completion service + jobs (docs/ARCHITECTURE.md §6.5). No routes. Tables (schema.ts):
`envelope_completions` (per-envelope completion lease, attempt bookkeeping, integrity failure) and
`completion_deliveries` (completion-mail outbox, one row per party). Writes envelopes/files/audit.

- `service.ts` — `completeEnvelope(deps, id)`: claim lease → verify digests (`integrity.ts`) → render →
  store under attempt keys → publish atomically while the lease is ours → dispatch mail.
- `mail.ts` — `dispatchCompletionMail(deps)`: durable, retried, idempotent per party; no attachment for
  access-code recipients (`completionAttachmentAllowed`).
- `jobs.ts` — `registerEnvelopeJobs()`: completion-retry (1 min), completion-mail (1 min), envelope-expiry (5 min).

An envelope stuck with `envelope_completions.failure = 'integrity'` needs an operator: restore the right
bytes, then clear the row's `failure` to let the retry job try again.
