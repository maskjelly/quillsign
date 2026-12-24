# completion (internal)

Completion service + retry job (docs/ARCHITECTURE.md §6.5). No routes, no tables of its own
(writes envelopes/documents/files). Owner: task #7. Register the retry job with
`registerJob()` from `platform/jobs.ts` in `main.ts`.
