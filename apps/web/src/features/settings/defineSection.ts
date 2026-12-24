import type { AuthSession, Entitlements, FeatureKey, WorkspaceRole, WorkspaceSummary } from '@quillsign/core'
import type { LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'

/**
 * Settings section contract (DESIGN.md §5.9, board decision frontend:settings-sections).
 *
 * A section is one module that exports `section = defineSettingsSection({...})`. Modules are discovered at
 * build time by registry.ts, so adding a section never touches a shared file:
 *   - community: apps/web/src/features/settings/sections/*.section.tsx
 *   - commercial: ee/web/src/settings/**\/*.section.tsx   (empty when ee/ is deleted)
 * The settings page renders the frame, the sub-nav entry, the page title + description from this metadata,
 * then `component` (which renders only its cards, starting with <SettingsCard>).
 */

/** Sub-nav groups, in display order. */
export const SETTINGS_GROUPS = [
  { id: 'account', label: 'Account' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'developers', label: 'Developers' },
  { id: 'compliance', label: 'Security & compliance' },
] as const

export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number]['id']

/** What `visible` gets to decide whether a section shows for the signed-in user. */
export interface SettingsContext {
  session: AuthSession
  workspace: WorkspaceSummary | undefined
  /** Role in the active workspace ('owner' for a personal workspace). */
  role: WorkspaceRole
  isWorkspaceAdmin: boolean
  entitlements: Entitlements | undefined
  /** Self-hosted (community or licence key) vs Quillsign cloud. */
  selfHosted: boolean
}

export interface SettingsSectionDef {
  /** URL slug: /settings/<id>. Lowercase, dashes. Must be unique. */
  id: string
  /** Sub-nav label and page title. */
  label: string
  /** One sentence under the page title. */
  description: string
  group: SettingsGroupId
  /** Sort key inside the group (10, 20, 30…; leave gaps). */
  order: number
  /** Lucide icon for the sub-nav. */
  icon?: LucideIcon
  /** Commercial feature: the nav shows a PlanBadge when the workspace lacks it. The section gates its own UI. */
  feature?: FeatureKey
  /** Hide the section entirely (e.g. instance-admin only). Locked features should stay visible instead. */
  visible?: (ctx: SettingsContext) => boolean
  /** The section body. Rendered inside the settings frame, below the page title. */
  component: ComponentType
}

/** Identity helper that type-checks a section definition. */
export function defineSettingsSection<T extends SettingsSectionDef>(def: T): T {
  return def
}
