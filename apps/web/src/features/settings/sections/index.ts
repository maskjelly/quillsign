import { CreditCard, KeyRound, Palette, PenLine, ShieldCheck, UserRound, Users, Webhook } from 'lucide-react'
import type { SettingsSectionDef } from '../defineSection'

/**
 * Metadata of the community settings sections, without their components, so light consumers (the shell's
 * command menu) can list them without pulling the settings chunk. Each sections/<id>.section.tsx spreads its
 * entry into defineSettingsSection. Commercial sections (ee/web/src/settings) are not listed here.
 */
export type SectionMeta = Omit<SettingsSectionDef, 'component' | 'visible'>

export const META = {
  profile: { id: 'profile', label: 'Profile', description: 'Your name, email and how Quillsign looks for you.', group: 'account', order: 10, icon: UserRound },
  signature: { id: 'signature', label: 'Signature', description: 'Your saved signature and initials, kept on this device.', group: 'account', order: 20, icon: PenLine },
  security: { id: 'security', label: 'Security', description: 'Your password and where you’re signed in.', group: 'account', order: 30, icon: ShieldCheck },
  team: { id: 'team', label: 'Team', description: 'Invite people to work in this workspace and choose what they can do.', group: 'workspace', order: 10, icon: Users, feature: 'teams' },
  branding: { id: 'branding', label: 'Branding', description: 'Your logo and colour on signer pages and emails.', group: 'workspace', order: 20, icon: Palette, feature: 'branding' },
  billing: { id: 'billing', label: 'Billing & plan', description: 'Your plan, usage this month and licence.', group: 'workspace', order: 40, icon: CreditCard },
  'api-keys': { id: 'api-keys', label: 'API keys', description: 'Keys for sending and tracking envelopes from your own software.', group: 'developers', order: 10, icon: KeyRound },
  webhooks: { id: 'webhooks', label: 'Webhooks', description: 'Send envelope events to your own systems as signed HTTPS requests.', group: 'developers', order: 20, icon: Webhook, feature: 'webhooks' },
} as const satisfies Record<string, SectionMeta>

/** Community sections in nav order (kept for the command menu; the settings page uses registry.ts). */
export const SECTIONS: SectionMeta[] = Object.values(META)

export const DEFAULT_SECTION = 'profile'
