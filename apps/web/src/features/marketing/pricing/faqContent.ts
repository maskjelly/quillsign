import { PLANS } from '@quillsign/core/plans'
import { SELF_HOST_LICENSE, usd } from './catalog'

export interface FaqItem {
  q: string
  a: string[]
}

const freeEnvelopes = PLANS.free.limits.envelopes_per_month ?? 0

export const FAQ: FaqItem[] = [
  {
    q: 'Do the people I send documents to have to pay or sign up?',
    a: [
      'No. Signers open a private link from their email and sign in the browser, on a phone or a computer. They never need an account and never pay, whatever plan you are on.',
    ],
  },
  {
    q: 'What counts as an envelope?',
    a: [
      'An envelope is one request for signatures: one or more PDFs, the people who need to sign them, and the fields you placed. It counts once, at the moment you send it.',
      'Drafts, envelopes you delete before sending, reminders and corrections do not count. Quick Sign never counts.',
    ],
  },
  {
    q: 'What happens if I reach my monthly limit?',
    a: [
      `Nothing you have already sent is affected. If you send envelope number ${freeEnvelopes + 1} on the Free plan, we keep it as a draft and offer an upgrade, or you can send it when your allowance resets next month. Signers are never blocked.`,
    ],
  },
  {
    q: 'Is Quick Sign really free?',
    a: [
      'Yes, for everyone, with no account, no watermark and no limit. Quick Sign runs entirely in your browser: the PDF is opened, signed and saved on your device and is never uploaded, so it costs us nothing to run and we have no reason to restrict it.',
    ],
  },
  {
    q: 'Can I run Quillsign on my own server?',
    a: [
      'Yes. The Community edition is open source under the AGPL-3.0 license and includes the whole signing product: accounts, envelopes, multiple signers, the certificate, the audit trail and the API. It has no envelope, user or time limits.',
      `Commercial features such as teams, branding and single sign-on can be unlocked on your own server with an Enterprise license, from ${usd(SELF_HOST_LICENSE.fromPerUserMonthlyUsd)} per user a month billed annually, minimum ${SELF_HOST_LICENSE.minSeats} users. The license key is checked offline; your instance never has to call us.`,
    ],
  },
  {
    q: 'Are electronic signatures legally valid?',
    a: [
      'For most everyday agreements, yes. In the United States the ESIGN Act and UETA say a signature cannot be refused just because it is electronic. In the European Union, Quillsign produces simple electronic signatures under eIDAS, and the United Kingdom accepts them under its own law.',
      'Some documents still need ink or a notary, such as wills, many family-law and court documents, and some property transfers. You are responsible for choosing the right way to sign. This is general information, not legal advice.',
    ],
  },
  {
    q: 'How long do you keep my documents?',
    a: [
      'On the Free plan, completed documents stay available to download for one year after completion; every recipient also receives their own copy by email. Paid plans keep documents for as long as you need them, and Enterprise adds retention policies and legal hold.',
    ],
  },
]
