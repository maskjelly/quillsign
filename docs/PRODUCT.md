# Quillsign: Product Definition

Owner: exec-product (executive). Status: **v1 baseline**. Binding product decisions are also recorded
in the swarm board `decisions` table (topics prefixed `product:`). If this document and the board
disagree, the newer board decision wins, and this file should then be updated.

---

## 1. Positioning

**Quillsign is the open-source way to get a PDF signed.**

Signing a PDF has always meant hacks: print, sign, scan; paste a photo of your signature into a
word processor; install a heavy desktop app; or create an account on a SaaS service just to put
your name on one page. Quillsign removes all of that.

- **Quick Sign**: open quillsign, drop a PDF, sign, download. No account, nothing uploaded, free
  forever. This is the front door of the product and it has to stay fast and perfect.
- **Send for signature**: when other people need to sign, send an *envelope* to one or more
  signers by email link, in order or all at once. Everyone gets the completed PDF and a
  certificate of completion backed by a tamper-evident audit trail.
- **Open core**: the full signing product is AGPL-3.0 and self-hostable. Teams and organizations
  that need administration, scale, branding, integrations or compliance tooling pay, either for
  Quillsign Cloud or for a self-hosted Enterprise license.

One-line pitch: *"Sign any PDF in seconds, or send it to anyone for signature. Open source,
self-hostable, and honest about what happens to your documents."*

### Product principles
1. **Quick Sign is sacred.** It never requires an account, never uploads the document, never
   adds a watermark, and is never limited or degraded to push upgrades.
2. **The free tier is useful, not a demo.** A freelancer, a small business or a self-hosting
   team can run real agreements on the Community edition with no time limit.
3. **We charge for organizational scale, not for the act of signing.** Paid features are the ones
   that matter when *many people* send *many documents* under *policy*: administration, branding,
   automation, integrations, compliance tooling, and cost-bearing services (SMS, ID checks).
4. **Evidence first.** Every signature produces evidence a court or auditor can follow: who, when,
   from where, consented to what, on exactly which bytes.
5. **Privacy by default.** Collect the minimum. Documents are only on the server when the user
   chose to send them for signature.
6. **Plain language.** All UI, emails and legal disclosures are written in plain, original wording.

---

## 2. Target users

| Segment | Who | What they need | Primary edition |
|---|---|---|---|
| Individuals | Anyone who received a PDF to sign: tenants, parents, job applicants, patients | Sign and return a PDF in under a minute, on any device, without an account | Quick Sign (free) |
| Freelancers and solo businesses | Consultants, designers, contractors, photographers | Send contracts and quotes to clients, track status, keep proof | Cloud Free / Pro, Community self-host |
| Small teams (2 to 50) | Agencies, clinics, property managers, startups, HR at small companies | Shared envelopes and templates, roles, branding, reminders, integrations | Cloud Team |
| Developers and product teams | SaaS builders who need signing inside their app | API, webhooks, embedded signing, white-label | Community API, Team / Enterprise for embedded and white-label |
| Regulated and larger orgs | Legal, finance, healthcare, public sector, privacy-sensitive EU orgs | Self-hosting or data residency, SSO/SCIM, retention policies, legal hold, stronger signer identity | Enterprise (cloud or self-hosted license) |
| Self-hosters and OSS community | IT admins, homelabbers, privacy-focused orgs | Run it on their own server with no vendor lock-in | Community (AGPL) |

---

## 3. Core user journeys

### 3.1 Quick Sign (no account, nothing uploaded)
1. User lands on the home page. The primary call to action is **"Sign a PDF now"**; the drop zone is
   visible above the fold. Secondary call to action: "Send for signature".
2. User drops or picks a PDF. It is parsed and rendered **in the browser** (pdf.js). No network
   request carries document bytes. The UI states this plainly: "Your document never leaves this device."
3. User picks a tool (Signature, Initials, Text, Date, Checkmark) and clicks on the page to place it.
   Signature and initials can be drawn, typed (rendered in a script font), or uploaded as an image,
   and can be remembered on this device (localStorage, opt-in, clearable).
4. User moves and resizes fields, zooms, scrolls pages; keyboard accessible.
5. **Download signed PDF**: fields are stamped with pdf-lib, preserving the original PDF (vector text,
   links, metadata). Encrypted or restricted PDFs fall back to a flattened rebuild with a notice.
6. Optional upsell, never blocking: after download, a quiet prompt "Need someone else to sign too?
   Send it for signature." That path requires an account and uploads the document, and says so.

Quick Sign is a client-only feature and has no audit trail on a server (there is no server
involvement). It is a convenience signature, legally equivalent to signing by hand on a printout.
The existing MVP in `src/` implements this flow and must be **moved, not rewritten** into
`apps/web` (features/quick-sign).

### 3.2 Send an envelope to multiple signers (sender journey)
An **envelope** is one or more PDF documents plus recipients, fields, routing and a message.
1. **Create**: signed-in sender clicks "New envelope" (or "Send for signature" from Quick Sign,
   carrying the open PDF along). Uploads one or more PDFs (v1: one or more, max 25 MB each, max 100
   pages total for the Free tier).
2. **Recipients**: adds recipients with name, email, and role:
   - **Signer**: must complete their assigned fields.
   - **CC (copy)**: receives the completed documents, signs nothing.
   - The sender can add themselves as a signer ("I also need to sign").
3. **Routing**: toggle **"Set signing order"**. Off = **parallel** (everyone is invited at once).
   On = **sequential** by order number; recipients sharing an order number sign in parallel within
   that step. The next step is invited only when the previous step is complete.
4. **Fields**: sender places fields on the document and assigns each to a signer (color-coded per
   signer). Field types: Signature, Initials, Full name (auto-filled), Email (auto-filled), Date
   signed (auto-filled on completion), Text, Checkbox. Each field is required or optional.
   Every signer must have at least one signature field (warning, with explicit override for
   acknowledgement-only signers in later versions).
5. **Message and settings**: email subject and message, expiration (default 30 days, adjustable
   1 to 365), and an optional access code per recipient (shared by the sender out of band).
6. **Review and send**: summary screen, then Send. The original document bytes are hashed
   (SHA-256) and frozen; fields can no longer be moved. Envelope state becomes `sent`.
7. **Track**: dashboard shows status per envelope and per recipient (sent, viewed, signed,
   declined). Sender can **remind** a pending recipient, **void** the envelope with a reason,
   **correct** a recipient's email before they have signed (re-issues their link, old link dies),
   and **download** the original at any time.
8. **Complete**: when the last signer finishes, the server produces the completed PDF and the
   certificate of completion, and emails every recipient and the sender.

### 3.3 Signer experience
1. Signer receives an email: who sent it, the document name, the sender's message, and one
   button "Review and sign". The link carries a single-recipient, high-entropy token (see §6.3).
2. **Landing**: the signing page shows sender, document title, and (if configured) asks for the
   access code. No account is ever required to sign.
3. **Consent to do business electronically** (first visit only, per recipient per envelope): a short,
   plain-language disclosure (see §6.2) with a required checkbox "I agree to use electronic records
   and signatures" and a link to the full disclosure. The signer can instead choose
   **"Decline to sign"** or **"Request a paper copy"** (instructions to contact the sender).
4. **Document view**: the full PDF, with the signer's fields highlighted and a guided
   "Next field" button and progress count ("2 of 5 required fields"). Other signers' fields are
   visible but disabled; completed fields from earlier signers are shown filled.
5. **Adopt a signature**: first signature or initials field opens the adopt dialog (draw, type,
   upload, reused from Quick Sign). The dialog states: "This is the signature I will use on this
   document. By adopting it I agree it is my legally binding electronic signature, the same as
   signing by hand." Adopted marks fill subsequent fields with one click.
6. **Finish**: once all required fields are complete, "Finish signing" shows a confirmation
   ("You are about to sign *Document*. This cannot be undone.") then submits. The signer sees a
   done page with a download link for their copy so far, and is told they will receive the
   completed document by email when everyone has signed.
7. **Decline**: available at any time before finishing, with a required reason. Declining by any
   signer moves the envelope to `declined` and notifies the sender and other recipients.
8. Mobile first: the signer page must work well on a phone (most signers open email on mobile).
   Accessible (WCAG 2.2 AA target): keyboard navigation through fields, labelled controls,
   typed signature option for users who cannot draw.

### 3.4 Completed documents and certificate of completion
On completion the server, in a single idempotent job:
1. Stamps all field values onto the original PDF (reusing the Quick Sign stamping code moved into
   `packages/core`).
2. Generates the **certificate of completion** and appends it as the final page(s) of the completed
   PDF; it is also downloadable as a standalone PDF.
3. Computes the SHA-256 of the completed PDF and records it in the audit trail.
4. Emails all recipients and the sender: "Completed: *Document*" with a download link
   (authenticated for the sender; token-scoped, time-limited for recipients) and, under a
   size threshold, the completed PDF attached. Recipients protected by an access code or any
   extra verification (SMS code, future ID checks) never get the attachment: only the link,
   which asks for it again. Completion mail is durable: it is
   queued with the completion and retried until delivered.

**The certificate of completion contains:**
- Envelope ID, document title(s), page count(s).
- SHA-256 of each original document and of the completed document.
- Sender name and email; envelope created, sent and completed timestamps (UTC, ISO 8601).
- For each recipient: name, email, role, routing order, authentication used (email link,
  access code, SMS code when the signer entered one), consent timestamp and disclosure version, first viewed, signed or declined
  timestamp, IP address, user agent summary, and an image of the adopted signature.
- The full event list (audit trail) in chronological order, and the head hash of the audit chain.
- A verification note: how to check the hash (self-hosted instances expose a verify page).

Completed documents remain available in the sender's dashboard according to the plan's retention
(see §5). Recipients keep their own emailed copy; that is deliberate, since it is their record.

---

## 4. Domain vocabulary (binding names)

| Concept | Name in code and UI |
|---|---|
| A send-for-signature transaction | `Envelope` (UI: "envelope" in dashboard, "document" in signer-facing copy) |
| Envelope statuses | `draft` → `sent` → `completed`; terminal alternatives `declined`, `voided`, `expired` |
| Recipient roles | `signer`, `cc` (later: `approver`, `viewer`) |
| Recipient statuses | `pending` (not yet invited, waiting for routing order), `sent`, `viewed`, `signed`, `declined` |
| Field types | `signature`, `initials`, `name`, `email`, `date_signed`, `text`, `checkbox` |
| Routing | `routing_order` integer per recipient; equal numbers sign in parallel |
| Audit events | `envelope.created`, `envelope.sent`, `recipient.invited`, `recipient.email_failed`, `recipient.viewed`, `recipient.consented`, `recipient.access_code_passed`, `recipient.access_code_failed`, `recipient.signed`, `recipient.declined`, `recipient.reminded`, `recipient.corrected`, `envelope.completed`, `envelope.voided`, `envelope.expired`, `document.downloaded` |
| Client-only signing | `Quick Sign` |
| Plans | `community` (self-host default), cloud `free`, `pro`, `team`, `enterprise`; self-host `enterprise` via license key |

---

## 5. Open-core split

### 5.1 Editions
- **Community edition** (AGPL-3.0): everything outside `ee/`. Self-hostable, free, no envelope
  limits, no user limits, no time limits. A self-hosted Community instance behaves like the cloud
  plans' community features with *no quotas*.
- **Commercial features** (`ee/`, Quillsign Commercial License): source-available, require an
  entitlement, either a Quillsign Cloud plan or a self-hosted Enterprise license key. Code in
  `ee/` may import Community code; Community code must never import `ee/` directly; it only asks
  the entitlements service "is feature X enabled?" and degrades gracefully when it is not.

### 5.2 Feature table

Legend: **C** = Community (AGPL, free, in core). **EE** = Commercial (`ee/`, entitlement required).
"Cloud plan" = lowest cloud plan that includes it.

| Feature | Edition | Cloud plan | Rationale |
|---|---|---|---|
| Quick Sign (client-only, no account) | C | Everyone, no account | The founder's promise; the reason people find us. |
| Accounts, email sign-in, password reset | C | Free | Needed to send anything. |
| Envelopes: upload, recipients, field placement, send | C | Free | This is the core product. |
| Multiple signers, sequential and parallel routing, CC recipients | C | Free | Multi-party signing is table stakes, not a premium. |
| All field types (signature, initials, name, email, date, text, checkbox) | C | Free | Charging per field type is user-hostile. |
| Signer experience (no account, mobile, guided fields, decline) | C | Free | Signers are our best acquisition channel. |
| Consent to e-sign disclosure and record | C | Free | Legal validity must never be a paid add-on. |
| Certificate of completion and hash-chained audit trail | C | Free | Evidence is part of a valid signature. |
| Document SHA-256 hashing and verify page | C | Free | Tamper evidence is core trust. |
| Email notifications (invite, completed, declined, voided) | C | Free | Required for the flow to work. |
| Dashboard: status, filters, search, download, void, correct | C | Free | Basic envelope management. |
| Manual reminders and envelope expiration | C | Free | An envelope that can't be chased or expired is a broken flow. |
| Automatic reminder schedules (e.g. every 3 days) | C | Free | Cheap to run, high value; generosity builds the OSS base. |
| Recipient access code (shared out of band) | C | Free | Basic second factor with no per-use cost to us. |
| Personal templates with roles (reusable docs with placeholder signers) | C | Free (3 templates), Pro unlimited | Self-host unlimited; on cloud the count is a soft upgrade lever. |
| REST API with personal API keys | C | Free (rate-limited) | Developers adopt open-source tools through the API. |
| Webhooks (envelope and recipient events, signed payloads) | C | Pro | Code is open; cloud gates it at Pro because delivery infrastructure costs money. |
| Multi-user self-hosted instance with instance admin | C | n/a | A self-hosted install must be usable by a whole office without paying. |
| Organizations / teams: shared envelopes, roles (owner, admin, member, viewer) | EE | Team | Collaboration is the clearest signal of business value. |
| Shared template library with permissions | EE | Team | Built on teams. |
| Bulk send (one template, CSV of recipients, one envelope each) | EE | Team | High-volume business use; per-envelope cost on our side. |
| Custom branding: logo and accent color on signing page and emails | EE | Pro | Businesses want their brand in front of clients. |
| White-label: remove Quillsign marks, custom email sender domain, custom signing domain | EE | Enterprise | Reseller and agency value; needs deliverability and DNS support. |
| Embedded signing (signing inside your app via iframe or SDK, sender-side embedded editing) | EE | Team | A product-builder feature that replaces our own UI; priced as a platform. |
| SSO (SAML 2.0, OIDC) and SCIM provisioning | EE | Enterprise | Classic enterprise requirement; buyers expect to pay for it. |
| Advanced audit: org-wide audit log of admin and user actions, export, SIEM streaming | EE | Enterprise | Compliance teams; envelope-level audit stays free. |
| Retention policies, scheduled deletion, legal hold | EE | Enterprise (basic retention presets on Team) | Policy enforcement for regulated orgs. |
| SMS delivery and SMS one-time-code verification | EE | Team (usage credits) | Each message costs us money through a provider. |
| Government ID / identity verification | EE | Enterprise (per check) | Third-party per-check cost and liability. |
| Integrations: Google Drive, Dropbox, OneDrive import and auto-save; Slack notifications | EE | Team | Workflow convenience for businesses; maintenance cost of third-party APIs. |
| Analytics: turnaround time, completion rates, per-sender and per-template reports | EE | Team | Manager-level insight, valuable to orgs, irrelevant to individuals. |
| Advanced signatures: AdES/QES via trust service providers, PAdES long-term validation seals | EE | Enterprise | Regulated EU use; certificate costs and TSP partnerships. |
| Priority support and SLA | Service | Pro (email), Enterprise (SLA) | Support is a service, not code. |

### 5.3 Quillsign Cloud plans

Prices in USD, billed monthly; annual billing gives two months free. An **envelope counts against
the quota when it is sent**; drafts, voided-before-send, and Quick Sign never count. Signers never
pay and never need an account.

| | **Free** | **Pro** | **Team** | **Enterprise** |
|---|---|---|---|---|
| Price | $0 | $12 per month (1 user) | $25 per user per month (min 2 users) | Custom, from $1,000 per month (annual) |
| Who | Individuals, occasional senders | Freelancers, solo professionals | Teams and small businesses | Regulated and larger orgs |
| Quick Sign | Unlimited | Unlimited | Unlimited | Unlimited |
| Envelopes sent per month | 10 | 200 | 500 per user, pooled | Unlimited (fair use) |
| Signers per envelope | 10 | 50 | 100 | Unlimited |
| Templates | 3 | Unlimited | Unlimited, shared | Unlimited, shared |
| Document retention | 1 year after completion (downloadable; recipients keep emailed copies) | Unlimited | Unlimited, retention presets | Custom policies, legal hold |
| API | 100 requests per day | 10,000 per day | 50,000 per day | Custom |
| Webhooks | No | Yes | Yes | Yes |
| Branding (logo, color) | No | Yes | Yes | Yes + full white-label |
| Teams and roles, shared envelopes | No | No | Yes | Yes |
| Bulk send | No | No | Yes (up to 500 per batch) | Yes |
| Embedded signing | No | No | Yes | Yes |
| Integrations (Drive, Dropbox, Slack) | No | No | Yes | Yes |
| Analytics | No | No | Yes | Yes |
| SMS verification | No | No | 50 credits per user per month, then $0.10 each | Included volume |
| ID verification | No | No | No | Per check |
| SSO / SCIM, org audit log, legal hold, data residency | No | No | No | Yes |
| Support | Community forum | Email | Email, 1 business day | Dedicated, SLA |

Over-quota behavior: soft limit. The 11th envelope on Free shows an upgrade prompt and is held as
a draft; nothing in flight is ever blocked, and signers are never affected.

### 5.4 Self-hosted
- **Community**: free, AGPL-3.0, no quotas, all Community features.
- **Enterprise license**: unlocks all `ee/` features on a self-hosted instance via a signed,
  offline-verifiable license key (no phone-home required). Priced per active sender: from
  $20 per user per month billed annually, minimum 25 users. Includes support and security advisories.

---

## 6. Legal and compliance

> This section describes how product features map to e-signature law. It is product guidance,
> not legal advice; marketing copy must not claim Quillsign is "legally binding everywhere".

### 6.1 Legal frameworks we target
- **United States: ESIGN Act (15 U.S.C. §7001 et seq.)** and **UETA** (adopted by nearly every
  state; New York has its own equivalent statute). An electronic signature cannot be denied legal
  effect solely because it is electronic, provided the elements below are met.
- **European Union: eIDAS (Regulation (EU) No 910/2014, as amended by Regulation (EU) 2024/1183)**.
  Quillsign v1 produces **Simple Electronic Signatures (SES)**: admissible as evidence and not
  denied effect solely for being electronic. Advanced (AdES) and Qualified (QES) signatures are a
  later, commercial capability through qualified trust service providers.
- **United Kingdom**: Electronic Communications Act 2000 and common law; SES is generally accepted.
- **Excluded document types** (product copy and docs must say this): wills and testamentary
  trusts, many family-law matters, court orders and notices, certain notices of utility
  cancellation, foreclosure, eviction, insurance cancellation, product recalls, and documents
  required to accompany hazardous materials (US); notarized deeds and some real-estate transfers
  in many jurisdictions. Users are responsible for choosing an appropriate signing method.

### 6.2 Requirements and the features that satisfy them

| Requirement | What the law asks | Quillsign feature |
|---|---|---|
| **Intent to sign** | The signer meant to sign this record. | Signer must actively adopt a signature (draw, type, upload) with an explicit adoption statement; signature fields are placed deliberately; a final "Finish signing" confirmation step; signing is a distinct, recorded `recipient.signed` event. Declining is always available, so continuing is a choice. |
| **Consent to do business electronically** | Parties agree to transact electronically; for US consumers (ESIGN §101(c)) a prior disclosure covering: right to paper copy, right to withdraw consent and its consequences, scope of consent, how to update contact info, hardware/software requirements, and an affirmative consent that shows the consumer can access the records. | Mandatory **consent step** before a signer can view fields: a versioned plain-language disclosure covering all of those points; required checkbox; the consent is recorded as `recipient.consented` with timestamp, IP, user agent and the disclosure **version ID and hash**. Withdraw/decline path and "request paper copy" instructions. Opening the document in the browser after the disclosure demonstrates ability to access. Senders (and organizations on EE plans) may add their own disclosure text, still versioned and hashed. |
| **Attribution** | The signature is the act of the person; identity evidence. | Per-recipient unguessable token delivered only to the recipient's email (email possession); optional access code; optional SMS code and ID verification (EE). IP address, user agent and timestamps recorded on every event. Changing a recipient's email invalidates the old link. Authenticated sender actions tied to their account. |
| **Association of signature with the record** | The signature is logically attached to the specific record. | Field values are stamped onto the exact document whose SHA-256 was frozen at send time; the certificate binds signer, signature image and hashes of original and completed documents; the certificate is appended to the completed PDF. |
| **Record integrity and retention** | The record must be accurately reproducible and retained for those entitled to it; it must be capable of being retained by the signer. | Every party receives the completed PDF (link and, under a size threshold, attachment). Server keeps originals, completed PDF and audit trail per plan retention. SHA-256 of originals and completed document; public verify page that checks an uploaded PDF's hash against our records. Storage behind an adapter so self-hosters choose durable storage. |
| **Audit trail** | Evidence of the process: who did what, when. | Append-only, **hash-chained** audit events per envelope (each event stores the hash of the previous event plus its own canonical payload); head hash printed on the certificate; events can never be edited or deleted by any user, including admins (retention deletion removes the whole envelope and records a deletion tombstone in the org audit log). |
| **Signer access to records** | Recipients must be able to get copies. | Download link on the done page and in the completion email; signer can download the completed PDF for the retention period without an account. |

### 6.3 Security requirements that support the legal position
- Signer tokens: at least 128 bits of entropy from a CSPRNG, stored **hashed** server-side, scoped
  to exactly one recipient of one envelope, revoked on void, expiry, completion (after a
  grace window for download only), or email correction. Tokens never appear in logs.
- Every API endpoint enforces authorization: sender endpoints check envelope ownership (or team
  permission in EE); signer endpoints check the token's recipient and the envelope state and
  routing order (a sequential signer cannot act before their turn).
- Rate-limit access-code attempts (lock after 5 failures, logged as `recipient.access_code_failed`).
- Documents are stored under server-generated IDs, never user-supplied paths.
- Quick Sign remains client-only: no analytics event may contain document data or file names.

### 6.4 Consent disclosure (v1 default wording; legal review required before GA)
> **Using electronic records and signatures**
> *Sender name* has asked you to sign documents through Quillsign. Before you continue, please
> confirm you agree to receive and sign these documents electronically.
> - This consent covers only the documents in this request.
> - You may ask *Sender name* for a paper copy instead, at no charge from Quillsign, by contacting
>   them at *sender email*.
> - You may withdraw your consent at any time before you finish signing by choosing
>   "Decline to sign". Withdrawing does not affect anything already signed.
> - To update your email address, contact the sender.
> - You need a current web browser and the ability to open or save PDF files. Being able to read
>   this page means your device meets these requirements.
>
> [ ] I agree to use electronic records and signatures for this request.

---

## 7. v1 release scope

### 7.1 Must ship in v1 (this build)
1. **Monorepo** (pnpm): `apps/web`, `apps/server`, `packages/core`, `ee/`; env-configurable ports
   and data directory; dev email outbox on disk.
2. **Quick Sign** migrated into `apps/web` unchanged in behavior (account-free, client-only), now
   the home route.
3. **Accounts**: sign up, sign in, sign out, password reset via email; session cookies.
4. **Envelope lifecycle**: draft, upload PDF(s), recipients (signer, cc), sequential or parallel
   routing, field placement per signer, message, expiration, send, remind (manual), correct
   recipient email, void, decline, expire, complete.
5. **Signer experience**: email link, optional access code, consent step, guided fields, adopt
   signature, finish, decline, done page, mobile-friendly.
6. **Completion**: stamped PDF, certificate of completion appended and standalone, hashes, emails
   to all parties with downloads.
7. **Audit**: hash-chained audit events for the full vocabulary in §4; visible as a timeline on the
   envelope detail page; public verify page (upload PDF to check it against recorded hashes).
8. **Dashboard**: envelope list with status filters (Action required, Waiting for others,
   Completed, Drafts, Declined/Voided/Expired) and search; envelope detail page.
9. **Entitlements**: plan catalog (§5.3) and feature keys in core; `entitlements.has(feature)`
   and `entitlements.limit(key)` service; Community default = all community features with no
   quotas; `ee/` license key verification (signed, offline); cloud plan assignment per account;
   UI shows locked features with an upgrade hint instead of hiding them.
10. **One commercial feature end to end**: **custom branding** (logo and accent color on signing
    page and emails), gated by entitlement, to prove the `ee/` seam works.
11. **Marketing**: landing page (Quick Sign as hero, send-for-signature, open source, trust/legal
    section) and pricing page reflecting §5.3, plus a self-host section.
12. **Personal templates with roles** are *stretch* for v1 (ship if lifecycle is done).

### 7.2 Later (v1.x and beyond)
- Automatic reminder schedules (Community), webhooks and public REST API with API keys
  (Community), personal templates if not in v1.
- Teams and roles, shared templates, bulk send, embedded signing, integrations, analytics,
  SMS verification (EE).
- SSO/SAML/SCIM, org audit log and SIEM export, retention policies and legal hold, white-label,
  data residency, ID verification, AdES/QES and PAdES seals (EE).
- Signer attachments, in-person signing, approver and viewer roles, conditional fields,
  formulas, payment collection, document generation from data.
- Platform-level digital seal on completed PDFs (Community, after v1) so standard PDF viewers can
  show tamper evidence.
- Localization (UI and disclosure in multiple languages).
- Billing integration for cloud plans (v1 assigns plans administratively).

### 7.3 v1 success criteria
- A first-time visitor can sign a PDF with Quick Sign in under 60 seconds with zero network
  requests carrying the document.
- A sender can send a 2-signer sequential envelope in under 3 minutes; an automated test can
  complete it using links read from the dev outbox, and the resulting certificate lists both
  signers with consent, view and sign events, and the hashes verify.
- Typecheck and tests pass across the workspace; no endpoint without an authorization check.
