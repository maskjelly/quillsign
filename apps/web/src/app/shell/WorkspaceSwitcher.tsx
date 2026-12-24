import { ChevronsUpDown, Settings } from 'lucide-react'
import { useNavigate } from 'react-router'
import { activateWorkspace } from '../../lib/api'
import { queryClient, useEntitlements, useSession } from '../../lib/session'
import { cx, Menu, useToast, type MenuItem } from '../../ui'
import { ROUTES, settingsPath } from '../routes'

const initial = (name: string) => (name.trim()[0] ?? 'Q').toUpperCase()

/**
 * Workspace switcher at the top of the AppNav (DESIGN.md §1.4): the active workspace with its plan, a menu
 * to switch to another workspace (POST /api/workspaces/:id/activate) and a link to its settings.
 */
export function WorkspaceSwitcher({ compact }: { compact: boolean }) {
  const { session, setSession } = useSession()
  const { data: ent } = useEntitlements()
  const navigate = useNavigate()
  const { toast } = useToast()
  if (!session) return null
  const active = session.workspaces.find((w) => w.id === session.activeWorkspaceId) ?? session.workspaces[0]
  if (!active) return null

  const switchTo = async (id: string, name: string) => {
    try {
      const next = await activateWorkspace(id)
      setSession(next)
      await queryClient.invalidateQueries()
      navigate(ROUTES.dashboard)
      toast({ tone: 'success', message: `Switched to ${name}` })
    } catch {
      toast({ tone: 'error', message: `Couldn’t switch to ${name}. Try again.` })
    }
  }

  const items: MenuItem[] = [
    ...session.workspaces.map((w) => ({
      label: w.name,
      checked: w.id === active.id,
      onSelect: w.id === active.id ? undefined : () => void switchTo(w.id, w.name),
    })),
    { label: 'Workspace settings', icon: <Settings />, to: settingsPath(active.kind === 'team' ? 'team' : undefined) },
  ]
  // Short kind so the plan name fits the 240px rail ("Team · Enterprise"); the plan itself never truncates.
  const kind = active.kind === 'team' ? 'Team' : 'Personal'

  return (
    <Menu
      label="Switch workspace"
      align="start"
      className={cx('qs-ws', compact && 'is-compact')}
      unstyledTrigger
      triggerClassName="qs-ws__trigger"
      items={items}
      trigger={
        <>
          <span className="qs-ws__mark" aria-hidden>
            {initial(active.name)}
          </span>
          <span className={cx('qs-ws__text', compact && 'qs-visually-hidden')} title={compact ? undefined : active.name}>
            <span className="qs-ws__name">{active.name}</span>
            <span className="qs-ws__meta">
              <span className="qs-ws__kind">{kind}</span>
              {ent && (
                <>
                  <span aria-hidden> · </span>
                  <span className="qs-visually-hidden">, </span>
                  <span className="qs-ws__plan">{ent.plan.name}</span>
                </>
              )}
            </span>
          </span>
          {!compact && <ChevronsUpDown className="qs-ws__chevron" size={14} aria-hidden />}
        </>
      }
    />
  )
}
