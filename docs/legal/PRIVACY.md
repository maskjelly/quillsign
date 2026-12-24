# Quillsign privacy policy

> **DRAFT. Not in force.** This document has not been reviewed by a lawyer and must not be published or relied on until it has been. Text in double square brackets, such as [[LEGAL_ENTITY_NAME]], is a placeholder that still has to be filled in.

Draft version: 2026-12-24-draft1. Effective date: [[EFFECTIVE_DATE]].

## 1. The short version

- **Quick Sign never uploads your document.** When you sign a PDF yourself with Quick Sign, the file is opened, signed and saved inside your browser. It is not sent to us, and neither is its file name.
- **Sending for signature does upload your document.** When you send a document to other people to sign, Quillsign Cloud stores it on our servers so they can view and sign it.
- **Signing leaves evidence.** When you sign a document someone sent you, we record when and how you signed, including your IP address, and put that on a certificate shared with the sender and the other recipients.
- **No ads, no selling, no tracking cookies.** We do not sell personal data, show advertising, or load third-party trackers.

The rest of this policy gives the detail.

## 2. Who is responsible for your data

Quillsign Cloud, the hosted service at [[CLOUD_URL]], is run by [[LEGAL_ENTITY_NAME]], [[LEGAL_ENTITY_ADDRESS]] ("Quillsign", "we", "us").

Our role depends on the data:

- **Account and website data.** For information about account holders and visitors, we decide how and why it is used. In data protection terms we are the controller.
- **Documents and signer data.** For the documents a sender uploads and the information about the people who sign them, the sender decides what is sent and to whom. The sender is the controller and we act on the sender's behalf as a processor. If you are a signer and have a question about why you received a document or what is in it, ask the sender first.

**Self-hosted Quillsign is different.** Anyone can run the Quillsign software on their own server. If the site you are using is not [[CLOUD_URL]], it is operated by someone else. That operator is responsible for your data, this policy does not apply, and we receive no data from that server. The software does not report back to us, and Enterprise license keys are checked on the server itself.

## 3. Quick Sign: what stays on your device

Quick Sign is built so that we never receive your document.

- The PDF is read, displayed and signed by code running in your browser. No request to our servers contains the document, any part of it, or its file name.
- The signed PDF is created in your browser and saved straight to your device.
- If you choose to remember your signature, initials or name for next time, they are saved in your browser's local storage on that device only. You can clear them at any time from Quick Sign or by clearing your browser's site data.
- Because we never have the document, we cannot recover it, look it up or share it with anyone.

Loading the Quick Sign page is an ordinary web request, so our servers see what any website sees: your IP address, your browser type and the time. See section 6.

## 4. The verify page

The verify page checks whether a PDF matches a document completed through Quillsign Cloud. The file you choose is not uploaded. Your browser calculates a fingerprint of the file (a SHA-256 hash) and sends only that fingerprint to us. A fingerprint cannot be turned back into the document.

## 5. Data we handle in Quillsign Cloud

### When you create an account

- Your name and email address.
- Your password, stored only as a salted, one-way hash. We cannot read it.
- Whether your email address has been verified.
- Your workspaces, your role in them, and your settings.
- A record of each signed-in session: when it started, when it was last used, and the IP address and browser it came from.
- API keys you create. We store a fingerprint of each key and its first few characters so you can recognize it. We cannot show a key again after it is created.
- Your plan, number of users and subscription status. Payment card details are collected and held by [[PAYMENT_PROCESSOR]]. We do not receive or store full card numbers.

### When you send a document for signature

- The PDF documents you upload, and the completed PDF with its certificate of completion.
- The envelope's title, email subject and message.
- Each recipient's name, email address, role and signing order, and an access code if you set one (stored only as a one-way hash).
- The fields you place and the values entered in them.
- Fingerprints (SHA-256 hashes) of the original and completed documents.
- The audit trail: a tamper-evident list of events such as created, sent, viewed, consented, signed, declined, reminded, completed, voided, expired and downloaded, each with a time and, where a person acted, their IP address and browser.

### When you sign a document someone sent you

You do not need an account. We handle:

- Your name and email address, as given to us by the sender.
- The signature and initials you adopt, and anything you type or tick in the document's fields.
- Your consent to use electronic records and signatures: the time you agreed and the exact version of the disclosure you were shown.
- The time you first opened the document and the time you signed or declined, with the IP address and browser used. If you decline, the reason you enter, which is passed on to the sender and to recipients who were already invited.
- If the sender set an access code, a record of failed attempts.

**This evidence is shared.** The certificate of completion attached to the finished document lists each recipient's name, email address, the times above, IP address, a summary of the browser and device, and an image of the adopted signature. The sender and every recipient of the envelope receive it. This is what makes the signature provable later.

### Emails we send

We send emails that the service needs: signing requests, reminders, notices that a document was completed, declined, voided or expired, corrections, email verification and password resets. Completion emails include a link to the finished document and, for smaller files, the PDF itself as an attachment. We record whether an email could be delivered. We do not send marketing email unless you have asked for it.

## 6. Technical data, cookies and local storage

**Server logs.** Like any web service, our servers log requests: IP address, browser type, the page or API route requested, the time and the result. Signing links and passwords are never written to logs, and neither are document contents. We keep logs for [[LOG_RETENTION_DAYS]] days to keep the service secure and fix problems.

**Cookies.** We use only cookies the service cannot work without:

- `qs_session` keeps you signed in to your account. It lasts up to 30 days from your last visit.
- `qs_signer` is set only when a signer enters an access code, and remembers for up to 12 hours that the code was entered.

We do not use advertising or analytics cookies, so there is no cookie banner to accept.

**Local storage on your device.** Your browser stores your light or dark theme choice and, if you choose to remember them, your signature, initials and name. This stays on your device and is not sent to us.

**No third-party trackers.** Our pages load no scripts, fonts or images from other companies. [[ANALYTICS_STATEMENT]]

## 7. What we use data for, and our legal grounds

- **To provide the service**: creating accounts, delivering documents to recipients, recording signatures, producing certificates, sending service emails. Ground: performing our contract with the account holder, and for signer data, the sender's instructions.
- **To keep evidence of signing**: the audit trail and certificate. Ground: the legitimate interest of the sender, the signers and us in being able to prove what was signed, by whom and when.
- **To keep the service secure**: detecting abuse, limiting repeated access-code attempts, investigating incidents. Ground: our legitimate interest in a safe service.
- **To bill paid plans.** Ground: contract, and legal obligations to keep financial records.
- **To answer you** when you contact support. Ground: contract or our legitimate interest in helping you.
- **To comply with the law.** Ground: legal obligation.

We do not use your documents or their contents for advertising, profiling, or training machine-learning models. We do not make decisions about you by automated means that have legal or similarly significant effects.

## 8. Who we share data with

- **The people in the envelope.** The sender and the recipients of an envelope see the documents, each other's names and email addresses, and the certificate of completion.
- **Companies that process data for us** (subprocessors), listed in section 9, under contracts that limit them to our instructions.
- **Services a sender connects.** If a sender switches on an integration or a webhook, data about their envelopes is sent to the service they chose.
- **Authorities**, when the law requires it. We check that a request is valid, limit what we hand over to what is required and, where we are allowed to, tell the account holder first.
- **A successor**, if our business is merged or sold. The data stays subject to this policy, and we will tell you.

We do not sell personal data and do not share it for advertising.

## 9. Subprocessors

> This list is a placeholder. It must name the real providers before publication.

- **Hosting, database and file storage**: [[HOSTING_PROVIDER]], located in [[HOSTING_REGION]]. Stores all Quillsign Cloud data.
- **Backups**: [[BACKUP_PROVIDER]], located in [[BACKUP_REGION]].
- **Email delivery**: [[EMAIL_PROVIDER]]. Receives recipient email addresses and the content of service emails, including attached completed PDFs.
- **Payments**: [[PAYMENT_PROCESSOR]]. Receives billing details of paying account holders.
- **SMS verification** (only when a sender switches it on): [[SMS_PROVIDER]]. Receives the signer's phone number.
- **Identity verification** (only when a sender switches it on): [[ID_VERIFICATION_PROVIDER]]. Receives the identity information the signer submits.
- **Error monitoring**: [[ERROR_MONITORING_PROVIDER]].
- **Customer support**: [[SUPPORT_TOOL_PROVIDER]]. Receives what you send us in support requests.

We will update this list before we start using a new subprocessor. [[SUBPROCESSOR_NOTICE_MECHANISM]]

## 10. Where data is stored and transferred

Quillsign Cloud data is stored in [[HOSTING_REGION]]. If personal data is transferred out of the European Economic Area, the United Kingdom or Switzerland to a country without an adequacy decision, we rely on [[TRANSFER_MECHANISM]].

## 11. How long we keep data

- **Account details**: while your account is open, and for up to [[ACCOUNT_DELETION_DAYS]] days after it is closed.
- **Draft envelopes**: until you delete them or close your account.
- **Sent and completed envelopes** (documents, field values, signatures, certificate and audit trail): for the retention period of the sender's plan. On the Free plan this is one year after completion. On paid plans it is for as long as the subscription is active, or as set by the workspace's retention settings where the plan includes them.
- **Signer download access**: a signer's link can be used to download the completed document for [[SIGNER_DOWNLOAD_PERIOD]] after completion.
- **Signed-in sessions**: 30 days after last use.
- **Server logs**: [[LOG_RETENTION_DAYS]] days.
- **Backups**: [[BACKUP_RETENTION_DAYS]] days, after which deleted data is gone from backups too.
- **Billing records**: as long as tax and accounting law requires, currently [[BILLING_RECORD_RETENTION]].

The audit trail of a sent envelope cannot be edited or partly deleted. It is removed only together with the whole envelope. Copies of completed documents that were emailed to recipients are theirs, and we cannot recall them.

## 12. Security

We protect data with measures that include: encrypted connections to the service; passwords, access codes, signing links, session identifiers and API keys stored only as one-way hashes; signing links that are random, limited to one recipient of one envelope, and cancelled when an envelope is voided or expires; permission checks on every request; a hash-chained audit trail that reveals tampering; and documents stored under identifiers generated by the server. [[ENCRYPTION_AT_REST_STATEMENT]]

No service can promise perfect security. If we learn of a breach affecting your personal data, we will tell you and the relevant authority as the law requires. To report a vulnerability, write to [[CONTACT_EMAIL_SECURITY]].

## 13. Your rights

Depending on where you live, you may have the right to:

- get a copy of the personal data we hold about you;
- have inaccurate data corrected;
- have data deleted;
- restrict or object to certain uses;
- receive your data in a portable format;
- withdraw consent, where we rely on consent;
- complain to your data protection authority.

To use these rights, write to [[CONTACT_EMAIL_PRIVACY]]. We answer within [[RIGHTS_RESPONSE_DAYS]] days. We do not charge for this and will not treat you differently for asking.

**If you are a signer**, the sender controls the documents you signed. We will pass your request to the sender and help them respond. Evidence of a completed signing, such as your name on the certificate, may need to be kept for as long as the other parties are entitled to rely on the signed document, even if you ask for it to be deleted.

**If you are an account holder**, you can do most of this yourself in **Settings > Profile**: correct your name, download an export of your data ("Export my data"), and delete your account ("Delete account"). Deleting your account takes effect immediately: we revoke your sessions and API keys, remove your memberships, delete drafts and templates in workspaces only you use, void envelopes you sent that are still out for signature, and anonymize your account record. Envelopes that were already sent stay available to the other parties, with a note in their audit trail that your account was deleted. Deletion is blocked while you are the only owner of a workspace that has other members, or while an envelope you sent is under legal hold. To delete a sent envelope, or for anything you cannot do yourself, write to [[CONTACT_EMAIL_PRIVACY]].

[[US_STATE_PRIVACY_STATEMENT]]

## 14. Children

Quillsign is not meant for anyone under [[MINIMUM_AGE]], and we do not knowingly collect their personal data. If you believe a child has given us personal data, contact us and we will delete it.

## 15. Changes to this policy

We will post any change on this page and change the effective date at the top. If a change is significant, we will also email account holders at least [[PRIVACY_CHANGE_NOTICE_DAYS]] days before it takes effect.

## 16. Contact

- Privacy questions and requests: [[CONTACT_EMAIL_PRIVACY]]
- Postal address: [[LEGAL_ENTITY_NAME]], [[LEGAL_ENTITY_ADDRESS]]
- Data protection officer: [[DPO_CONTACT]]
- Representative in the European Union: [[EU_REPRESENTATIVE]]
- Representative in the United Kingdom: [[UK_REPRESENTATIVE]]
