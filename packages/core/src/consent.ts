import type { Disclosure } from './api/signer'

// E-sign consent disclosure (decision product:consent, PRODUCT.md §6.4; legal review required before GA).
// The text is a template with {senderName} and {senderEmail} placeholders. `sha256` is the SHA-256 of
// `bodyMarkdown` exactly as written here (placeholders unfilled), so one hash identifies one wording.
// Changing a single character requires a NEW version entry: never edit a published one (consents
// recorded against it would no longer verify). consent.test.ts recomputes every hash.

export const CONSENT_DISCLOSURE_TITLE = 'Using electronic records and signatures'

/** Label of the required checkbox under the disclosure. */
export const CONSENT_AGREE_LABEL = 'I agree to use electronic records and signatures for this request.'

const BODY_2026_12_V1 = [
  '{senderName} has asked you to sign documents through Quillsign. Before you continue, please confirm you agree to receive and sign these documents electronically.',
  '',
  '- This consent covers only the documents in this request.',
  '- You may ask {senderName} for a paper copy instead, at no charge from Quillsign, by contacting them at {senderEmail}.',
  '- You may withdraw your consent at any time before you finish signing by choosing "Decline to sign". Withdrawing does not affect anything already signed.',
  '- To update your email address, contact the sender.',
  '- You need a current web browser and the ability to open or save PDF files. Being able to read this page means your device meets these requirements.',
].join('\n')

/** Every published disclosure, by version. Old versions stay so recorded consents remain verifiable. */
export const CONSENT_DISCLOSURES: Readonly<Record<string, Disclosure>> = {
  '2026-12-v1': {
    version: '2026-12-v1',
    title: CONSENT_DISCLOSURE_TITLE,
    bodyMarkdown: BODY_2026_12_V1,
    sha256: 'edbfd0d476fabaa7af6b8935fd647bb6f253d85a240ecd522b1139d62b99f079',
  },
}

/** The current disclosure shown to signers (SignerView.disclosure). */
export const CONSENT_DISCLOSURE: Disclosure = CONSENT_DISCLOSURES['2026-12-v1']!

export function getDisclosure(version: string): Disclosure | null {
  return Object.hasOwn(CONSENT_DISCLOSURES, version) ? CONSENT_DISCLOSURES[version]! : null
}

/** Fill the placeholders for display. The stored hash always refers to the unfilled template. */
export function renderDisclosure(d: Disclosure, sender: { senderName: string; senderEmail: string }): string {
  return d.bodyMarkdown.replaceAll('{senderName}', sender.senderName).replaceAll('{senderEmail}', sender.senderEmail)
}
