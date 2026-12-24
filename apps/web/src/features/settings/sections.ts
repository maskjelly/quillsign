import type { FeatureKey } from '@quillsign/core'

/** Settings sub-nav (DESIGN.md §5.9). `feature` marks commercial sections (PlanBadge when not entitled). */
export interface SettingsSection {
  id: string
  label: string
  description: string
  feature?: FeatureKey
  /** Plan label shown as the PlanBadge when locked. */
  plan?: string
}

export const SECTIONS: SettingsSection[] = [
  { id: 'profile', label: 'Profile', description: 'Your name, email and how Quillsign looks for you.' },
  { id: 'signature', label: 'Signature', description: 'Your saved signature and initials.' },
  { id: 'team', label: 'Team', description: 'Invite people to work in this workspace and choose what they can do.', feature: 'teams' },
  { id: 'branding', label: 'Branding', description: 'Your logo and colour on signer pages and emails.', feature: 'branding' },
  { id: 'api-keys', label: 'API keys', description: 'Keys for sending and tracking envelopes from your own software.' },
  { id: 'webhooks', label: 'Webhooks', description: 'Get notified at your own URL when envelopes change.', feature: 'webhooks' },
  { id: 'billing', label: 'Billing & plan', description: 'Your plan, usage this month and licence.' },
  { id: 'security', label: 'Security', description: 'Password, sign-in and single sign-on.' },
]

export const DEFAULT_SECTION = 'profile'
