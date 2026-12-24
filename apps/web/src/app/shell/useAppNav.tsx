import { createElement, isValidElement, type ReactNode } from 'react'
import { FileSignature, Inbox, LayoutTemplate, Puzzle, Settings } from 'lucide-react'
import { useEnvelopeCount } from '../../features/dashboard/queries'
import { useEntitlements, useSession } from '../../lib/session'
import { getEeNav, type EeNavIcon } from '../ee'
import { unlockHint } from '../edition'
import { ROUTES } from '../routes'

export interface AppNavEntry {
  to: string
  label: string
  icon: ReactNode
  /** Path prefixes that mark the entry active (default: `to`). */
  match: string[]
  /** Action-required count, accent pill. */
  count?: string
  /** Plan name when the workspace lacks the entry's feature: shown as a lock icon + tooltip (decision design:locked-nav-badge). */
  plan?: string
  /** Leaves the signed-in shell (Quick Sign). */
  external?: boolean
}

export interface AppNavGroup {
  id: 'main' | 'tools' | 'footer'
  /** Overline section label. */
  label?: string
  entries: AppNavEntry[]
}

const eeIcon = (icon: EeNavIcon | undefined): ReactNode =>
  !icon ? <Puzzle /> : isValidElement(icon) ? icon : createElement(icon as Exclude<EeNavIcon, ReactNode>)

/**
 * The signed-in navigation, shared by the AppNav rail, the mobile menu sheet and the command menu (one
 * source, so ee pages render the same everywhere). ee `nav.section === 'main'` entries (Bulk send,
 * Analytics, …) slot in after Templates, sorted by their `order`, filtered by `roles` for the active workspace.
 */
export function useAppNav(): AppNavGroup[] {
  const action = useEnvelopeCount('action_required')
  const { data: ent } = useEntitlements()
  const { session } = useSession()
  const role = session?.workspaces.find((w) => w.id === session.activeWorkspaceId)?.role
  const ee: AppNavEntry[] = getEeNav('main')
    .filter((n) => !n.roles || (role !== undefined && n.roles.includes(role)))
    .map((n) => ({
      to: n.path,
      label: n.label,
      icon: eeIcon(n.icon),
      match: [n.path],
      plan: n.feature && ent && !ent.features[n.feature] ? unlockHint(n.feature, n.label, ent).plan : undefined,
    }))
  return [
    {
      id: 'main',
      entries: [
        {
          to: ROUTES.dashboard,
          label: 'Envelopes',
          icon: <Inbox />,
          match: [ROUTES.dashboard, '/envelopes'],
          count: action.count ? action.label : undefined,
        },
        { to: ROUTES.templates, label: 'Templates', icon: <LayoutTemplate />, match: [ROUTES.templates] },
        ...ee,
      ],
    },
    {
      id: 'tools',
      label: 'Tools',
      entries: [{ to: ROUTES.home, label: 'Quick Sign', icon: <FileSignature />, match: [], external: true }],
    },
    {
      id: 'footer',
      entries: [{ to: ROUTES.settings, label: 'Settings', icon: <Settings />, match: [ROUTES.settings] }],
    },
  ]
}

/** Tooltip / accessible text for a locked entry. */
export const lockedHint = (plan: string) => `Available on the ${plan} plan`

export const isNavActive = (entry: AppNavEntry, pathname: string) =>
  entry.match.some((p) => pathname === p || pathname.startsWith(`${p}/`))
