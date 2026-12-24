# Legal documents

Everything in this directory is a **draft written without a lawyer**. Nothing here may be published on
Quillsign Cloud, or described as in force, until a qualified lawyer has reviewed it and every
placeholder is filled in. This file is internal: it is not rendered on the site.

| File | Public route | What it is | Status |
|---|---|---|---|
| `TERMS.md` | `/terms` | Quillsign Cloud terms of service | Draft, needs lawyer review |
| `PRIVACY.md` | `/privacy` | Privacy policy (Cloud, Quick Sign, verify page) | Draft, needs lawyer review |
| `ESIGN_DISCLOSURE.md` | `/esign-disclosure` | Consumer e-sign disclosure, long form of the signer consent step | Draft, needs lawyer review |
| `DPA_OUTLINE.md` | none | Outline of the data processing agreement, for counsel to draft from | Outline only |

Board: task #50 (this work), decisions `executive:legal-docs` and `executive:public-urls`.

## Publication gate

The cloud site must not launch publicly while either is true:

1. a lawyer has not signed off on `TERMS.md`, `PRIVACY.md` and `ESIGN_DISCLOSURE.md`;
2. `grep -n '\[\[' docs/legal/TERMS.md docs/legal/PRIVACY.md docs/legal/ESIGN_DISCLOSURE.md` prints anything.

When a document is approved: remove its `> **DRAFT...` block, replace the "Draft version" line with the
real version and effective date, and note the approval (who, when) in the commit message.

These documents describe **Quillsign Cloud**, run by our company. A self-hosted instance has a different
operator, so it must not show them as its own terms. The routes are for cloud mode; self-hosters publish
their own.

## Markdown subset

The public pages are rendered by a small in-app renderer, so the three public files use only:

- `#`, `##`, `###` headings (one `#` per file, first line);
- paragraphs separated by a blank line, each on one line (no hard wrapping);
- single-level `- ` lists, one line per item;
- `**bold**`, `*italic*`, `` `code` ``;
- links as `[text](/path)`, `[text](https://...)` or `[text](mailto:...)`;
- `> ` blockquotes (used for the draft notice and the subprocessor placeholder notice).

No tables, nested lists, HTML, images or footnotes. Keep it that way when editing.

## Consent wording stays in step with the code

The wording signers actually agree to lives in `packages/core/src/consent.ts` and is the only binding
text: each consent is recorded with its version and SHA-256. `ESIGN_DISCLOSURE.md` section 1 quotes
version `2026-12-v1` word for word (hash `edbfd0d4...9f079`, checked against `consent.ts` on 2026-12-24)
and the rest of the page explains it without adding terms.

- Never edit a published version in `consent.ts`. Add a new version.
- A new version in `consent.ts` needs, in the same change: section 1 of `ESIGN_DISCLOSURE.md` updated to
  the new wording, the version line at the top updated, and a line added to its version history.
- If counsel changes the disclosure wording, the change starts in `consent.ts` (core), not here.

## Placeholders

Placeholders are written `[[UPPER_SNAKE]]` so they are easy to find. The founder fills these in; items
marked (lawyer) should be decided with counsel.

**Company and contact**

- `[[LEGAL_ENTITY_NAME]]`, `[[LEGAL_ENTITY_ADDRESS]]`: the contracting company. Needs to exist before launch.
- `[[CLOUD_URL]]`: public URL of Quillsign Cloud, for example `https://[[PRIMARY_DOMAIN]]`.
- `[[CONTACT_EMAIL_SUPPORT]]`, `[[CONTACT_EMAIL_LEGAL]]`, `[[CONTACT_EMAIL_PRIVACY]]`, `[[CONTACT_EMAIL_SECURITY]]`: working mailboxes.
- `[[DPO_CONTACT]]`, `[[EU_REPRESENTATIVE]]`, `[[UK_REPRESENTATIVE]]` (lawyer): name them, or delete the lines if not required.
- `[[EFFECTIVE_DATE]]`: set at publication.

**Public URLs** (see the plan below)

- `[[SOURCE_REPO_URL]]`, `[[STATUS_PAGE_URL]]`.

**Commercial terms** (lawyer)

- `[[MINIMUM_AGE]]` (suggest 18; signers are whoever the sender invites, so check this for signers too).
- `[[REFUND_POLICY]]`, `[[PRICE_CHANGE_NOTICE_DAYS]]` (suggest 30), `[[PAYMENT_GRACE_DAYS]]` (suggest 14).
- `[[SERVICE_CHANGE_NOTICE_DAYS]]` (suggest 30), `[[SHUTDOWN_NOTICE_DAYS]]` (suggest 90), `[[TERMS_CHANGE_NOTICE_DAYS]]` and `[[PRIVACY_CHANGE_NOTICE_DAYS]]` (suggest 30).
- `[[LIABILITY_CAP_FLOOR]]` (suggest USD 100), `[[GOVERNING_LAW]]`, `[[COURTS_VENUE]]`, `[[DISPUTE_RESOLUTION_CLAUSE]]` (arbitration or courts; delete the line if courts only).
- `[[DPA_SIGNING_MODEL]]`: click-through for all paid plans, or countersigned for Enterprise only.

**Data handling** (must match what is really deployed)

- `[[HOSTING_PROVIDER]]`, `[[HOSTING_REGION]]`, `[[BACKUP_PROVIDER]]`, `[[BACKUP_REGION]]`, `[[BACKUP_RETENTION_DAYS]]`.
- `[[EMAIL_PROVIDER]]`, `[[PAYMENT_PROCESSOR]]`, `[[SMS_PROVIDER]]`, `[[ID_VERIFICATION_PROVIDER]]`, `[[ERROR_MONITORING_PROVIDER]]`, `[[SUPPORT_TOOL_PROVIDER]]`: name each, or delete the line if not used.
- `[[LOG_RETENTION_DAYS]]` (suggest 30), `[[ACCOUNT_DELETION_DAYS]]` (suggest 30), `[[EXPORT_WINDOW_DAYS]]` (suggest 30), `[[BILLING_RECORD_RETENTION]]`.
- `[[SIGNER_DOWNLOAD_PERIOD]]`: must equal the cloud value of `SIGNER_DOWNLOAD_DAYS` (default 365, so "12 months").
- `[[ENCRYPTION_AT_REST_STATEMENT]]`: one sentence, true for the chosen hosting, or delete.
- `[[ANALYTICS_STATEMENT]]`: today the product has no usage analytics. Either "We do not run usage analytics." or a description of what is added. PRODUCT.md 6.3 already forbids any analytics event containing document data or file names.
- `[[TRANSFER_MECHANISM]]`, `[[SUPERVISORY_AUTHORITY]]`, `[[SUBPROCESSOR_NOTICE_DAYS]]`, `[[SUBPROCESSOR_NOTICE_MECHANISM]]`, `[[BREACH_NOTICE_HOURS]]`, `[[RIGHTS_RESPONSE_DAYS]]` (suggest 30), `[[US_STATE_PRIVACY_STATEMENT]]`, `[[SECURITY_ATTESTATIONS]]`, `[[ORGANIZATIONAL_MEASURES]]` (lawyer).

## Public URL plan (proposed, board decision `executive:public-urls`)

Marketing links are build-time env, hidden when unset (decision `frontend:marketing-links`). Proposed
values for the cloud build:

| What | Env var or route | Proposed value | Founder fills in |
|---|---|---|---|
| Source repository (AGPL source offer) | `VITE_SOURCE_URL` | `[[SOURCE_REPO_URL]]`, suggested `https://github.com/[[GITHUB_ORG]]/quillsign` | Host and org. Repository must be public before cloud launch. |
| Self-hosting guide | `VITE_SELF_HOST_URL` | `[[SOURCE_REPO_URL]]/blob/main/docs/SELF_HOSTING.md` (written in task #40) | Nothing, follows from the repository URL. Move to a docs site later. |
| Enterprise sales contact | `VITE_SALES_URL` | `mailto:[[CONTACT_EMAIL_SALES]]`, suggested `sales@[[PRIMARY_DOMAIN]]` | Mailbox, or a booking/form URL instead. Unset keeps the `/signup?plan=enterprise` fallback. |
| Status page | `VITE_STATUS_URL` (new) | `[[STATUS_PAGE_URL]]`, suggested `https://status.[[PRIMARY_DOMAIN]]` | Provider. Must run on infrastructure separate from the app. |
| Terms, privacy, e-sign disclosure | `/terms`, `/privacy`, `/esign-disclosure` | Rendered from this directory | Lawyer sign-off and placeholders. |
| Security contact | none | `[[CONTACT_EMAIL_SECURITY]]`, suggested `security@[[PRIMARY_DOMAIN]]`; add `SECURITY.md` to the repository | Mailbox. |

Until the founder supplies real values the variables stay unset, so no link points at a placeholder.

## Open questions for counsel

1. **Consent wording (`consent.ts` 2026-12-v1) against ESIGN section 101(c).** The in-flow text says paper copies are "at no charge from Quillsign" but cannot say whether the *sender* charges; it does not spell out the consequences of withdrawing (the request ends for everyone); and consent is requested from every signer, consumer or not. Is the wording sufficient, and should senders be able or required to add their own fee and contact terms?
2. **Roles.** The drafts treat the sender as controller and Quillsign as processor for documents and signer data, and Quillsign as controller for account, billing and security-log data. Confirm, including for the evidence on the certificate.
3. **Evidence versus erasure.** A signer's name, email, IP address and signature image are on a certificate held by every party. The drafts say this may be kept despite an erasure request while others rely on the document. Confirm the legal basis and wording.
4. **IP address and device summary shared with all recipients** on the certificate. Acceptable, or should recipients see less than the sender?
5. **Free-plan retention.** Completed envelopes on Free are kept one year. Is deleting a sender's only server copy after a year acceptable given the "retained and reproducible" requirement, given every party is emailed the completed PDF?
6. **No machine-learning use, no staff access by default** (TERMS 9, PRIVACY 7). These are commitments the drafts make on the founder's behalf. Keep, soften or remove.
7. **Consumer law.** Refunds, withdrawal rights for consumers buying Pro, auto-renewal notice rules, and whether arbitration is wanted.
8. **Excluded document list** (TERMS 7, ESIGN_DISCLOSURE 10). Taken from PRODUCT.md 6.1. Confirm per launch jurisdiction.
9. **Minimum age** for signers, who never accept the terms of service as account holders do.

## Product gaps these drafts exposed

- There is no self-service way to delete an account, delete a sent envelope, or export account data. The
  drafts therefore route those requests to `[[CONTACT_EMAIL_PRIVACY]]`. Filed as a backend task.
- Sender-supplied disclosure text (PRODUCT.md 6.2) is not described in `ESIGN_DISCLOSURE.md` because it is
  not in the v1 consent flow. Add a section if it ships.
- Whether cloud runs any usage analytics or error monitoring is undecided, so both are placeholders.
