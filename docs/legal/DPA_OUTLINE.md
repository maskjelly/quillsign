# Data processing agreement: outline

> **DRAFT OUTLINE. Not an agreement.** This is a list of what the Quillsign Cloud data processing agreement (DPA) must contain, for a lawyer to draft from. It has not been reviewed by a lawyer. Text in double square brackets is a placeholder that still has to be filled in.

Draft version: 2026-12-24-draft1.

## 0. Scope of this outline

- Applies to Quillsign Cloud only. A self-hosted instance is run by its operator, and Quillsign processes no personal data for it. A separate, short clause is needed only if Enterprise support staff are given access to a self-hosted customer's data.
- Intended to be incorporated into the [terms of service](/terms) by reference and signed on request. Decision needed: click-through for all paid plans, or countersigned for Enterprise only ([[DPA_SIGNING_MODEL]]).
- Must satisfy GDPR Article 28, the UK GDPR, the Swiss FADP, and US state privacy laws that require a service-provider or processor contract.

## 1. Parties and roles

- Customer (the account holder's organization): controller, or processor acting for its own customer.
- [[LEGAL_ENTITY_NAME]]: processor, or sub-processor where the customer is itself a processor.
- State where Quillsign is an independent controller instead: account holder login and billing data, security logs, and its own legal obligations. These are covered by the privacy policy, not the DPA.

## 2. Subject matter, duration, nature and purpose

- Subject matter: providing the electronic signature service.
- Duration: the term of the customer's subscription plus the deletion period in section 10.
- Nature: storage, transmission, display, stamping of signatures onto documents, generation of certificates and audit trails, sending notification emails.
- Purpose: only to provide the service as described in the terms and in the customer's documented instructions.

## 3. Types of personal data and data subjects

- Data subjects: the customer's users (senders), the recipients of envelopes (signers and people who receive copies), and anyone named in the documents.
- Data: names, email addresses, signature and initials images, field values, IP addresses, browser and device summaries, timestamps, consent records, access-code results, phone numbers (only with SMS verification), identity-check data (only with ID verification), and whatever personal data the customer's documents contain.
- Special categories: not requested by the service, but documents may contain them. The customer is responsible for having a lawful basis.

## 4. Customer instructions

- Processing only on documented instructions: the agreement, the customer's use of the product's settings, and written requests.
- Duty to tell the customer if an instruction appears to break the law.
- Customer's responsibilities: lawful basis, notices to signers, accuracy of recipient details.

## 5. Processor obligations (Article 28(3))

- Confidentiality commitments for staff with access.
- Security measures as set out in Annex II.
- No sale of personal data, no use for advertising, no use to train machine-learning models, no combining with data from other sources except as the law allows a service provider to do.
- Help with data subject requests (section 8), security, breach notification, impact assessments and consultations with authorities.
- Make available the information needed to show compliance (section 11).

## 6. Sub-processors

- General written authorization to use the sub-processors listed in Annex III.
- Notice of a new or replacement sub-processor at least [[SUBPROCESSOR_NOTICE_DAYS]] days in advance, by [[SUBPROCESSOR_NOTICE_MECHANISM]].
- Customer's right to object on reasonable data protection grounds, and the remedy if the objection cannot be resolved (terminate the affected service with a pro-rata refund).
- Same data protection obligations passed down to each sub-processor, with Quillsign remaining liable for them.

## 7. International transfers

- Storage location: [[HOSTING_REGION]].
- Transfer mechanism for restricted transfers: [[TRANSFER_MECHANISM]] (expected: EU Standard Contractual Clauses, module two and module three, with the UK addendum and Swiss amendments; or reliance on an adequacy decision where one applies).
- Choices to complete in the clauses: governing law, courts, supervisory authority, optional docking clause.
- Data residency options for Enterprise, if offered.

## 8. Data subject requests

- Requests received by Quillsign from a signer or other data subject are forwarded to the customer without undue delay and not answered directly, unless the law requires it.
- Tools the customer can use itself (correcting a recipient, deleting drafts) and assistance on request for anything else (export, deletion of sent envelopes).
- Statement of the limit: the audit trail of a sent envelope cannot be edited or partly deleted. Deletion removes the whole envelope.

## 9. Personal data breaches

- Notify the customer without undue delay, and in any case within [[BREACH_NOTICE_HOURS]] hours of becoming aware.
- Contents of the notice: what happened, the data and people affected, likely consequences, measures taken, contact point.
- Notice is not an admission of fault.

## 10. Return and deletion

- During the term: the customer can download completed documents and certificates at any time.
- At the end of the service: export window of [[EXPORT_WINDOW_DAYS]] days, then deletion within [[ACCOUNT_DELETION_DAYS]] days. Backups expire within [[BACKUP_RETENTION_DAYS]] days.
- Exceptions: data Quillsign must keep by law, and copies already delivered to recipients, which are outside Quillsign's control.
- Interaction with plan retention periods, retention policies and legal hold (Enterprise).

## 11. Audits and demonstrating compliance

- First line: written answers to security questionnaires and any current third-party audit report or certification ([[SECURITY_ATTESTATIONS]]).
- On-site or remote audit only where the first line is not enough or an authority requires it: notice period, frequency limit, confidentiality, who pays.
- Point to make: the Community edition's source code is public and can be inspected at [[SOURCE_REPO_URL]].

## 12. Liability and order of precedence

- Liability under the DPA is subject to the limits in the terms of service, to the extent the law allows.
- If documents conflict: Standard Contractual Clauses first, then the DPA, then the terms of service.

## 13. US state privacy law terms

- Quillsign acts as a service provider or processor.
- No selling or sharing of personal data, no retention, use or disclosure outside the business purpose, no combining except as permitted.
- Right of the customer to take reasonable steps to stop and remedy unauthorized use.

## Annex I: Details of processing

- List of parties, contact points, and roles.
- The categories from sections 2 and 3, restated in the form the Standard Contractual Clauses require.
- Frequency of transfer: continuous. Retention: as in section 10.
- Competent supervisory authority: [[SUPERVISORY_AUTHORITY]].

## Annex II: Technical and organizational security measures

To be written from the measures that are actually in place. Starting list from the product as built:

- Encryption in transit. Encryption at rest: [[ENCRYPTION_AT_REST_STATEMENT]].
- Passwords and access codes hashed with scrypt. Signing links, session identifiers and API keys stored only as SHA-256 hashes.
- Signing links with at least 128 bits of randomness, limited to one recipient of one envelope, revoked on void, expiry or email correction.
- Authorization check on every endpoint. Workspace isolation. Requests for another workspace's data answered as not found.
- Access-code lockout after five failed attempts. Rate limiting on public endpoints.
- Append-only, hash-chained audit trail per envelope. SHA-256 of original and completed documents.
- Files stored under server-generated identifiers only.
- Logs that exclude tokens, passwords and document contents.
- Strict content security policy with no third-party origins.
- Organizational measures to be confirmed: staff access controls, background checks, training, incident response plan, backup and restore testing, vulnerability management, vendor review ([[ORGANIZATIONAL_MEASURES]]).

## Annex III: Sub-processors

Same list as section 9 of the privacy policy, with for each: legal name, location, what it processes, and the transfer mechanism. All entries are placeholders until providers are chosen: [[HOSTING_PROVIDER]], [[BACKUP_PROVIDER]], [[EMAIL_PROVIDER]], [[PAYMENT_PROCESSOR]], [[SMS_PROVIDER]], [[ID_VERIFICATION_PROVIDER]], [[ERROR_MONITORING_PROVIDER]], [[SUPPORT_TOOL_PROVIDER]].
