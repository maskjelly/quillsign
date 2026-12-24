# notifications (internal)

Email templates + `notify.*` functions for every `MailKind` (docs/ARCHITECTURE.md §2,
DESIGN.md §5.13). No routes, no tables. Send through `deps.mailer`; always fill `meta.links`
with every URL in the mail. Owner: task #7.
