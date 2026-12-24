import { LinkButton, Notice } from '../../ui'
import { useSession } from '../../lib/session'
import { useAdminSetupRequired } from './useAdminSetup'

/**
 * Self-host only, while the server has no administrator: points a signed-in user at /setup (task #120).
 * Rendered by Settings > Profile; renders nothing otherwise.
 */
export function AdminSetupNotice() {
  const { session } = useSession()
  const required = useAdminSetupRequired()
  if (!required || !session || session.user.isInstanceAdmin) return null
  return (
    <Notice
      tone="info"
      title="This server has no administrator yet"
      action={
        <LinkButton to="/setup" variant="link" size="sm">
          Claim with setup token
        </LinkButton>
      }
    >
      If you’re setting up this Quillsign server, use the setup token from the server log to become its administrator.
    </Notice>
  )
}
