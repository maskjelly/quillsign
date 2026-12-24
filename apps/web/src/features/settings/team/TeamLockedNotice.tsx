import type { TeamOverview } from '@quillsign/core'
import { Link } from 'react-router'
import { Notice, PlanBadge } from '../../../ui'
import { LockedNotice, useSettingsContext } from '../kit'

const PAUSED = 'Inviting people, raising roles and changing settings are paused. You can still lower roles, remove members and revoke invitations.'

/**
 * Shown when the team workspace itself lacks `teams` (decision #196). Cloud: every workspace has its own
 * plan, so the notice asks to upgrade THIS workspace and links to its billing page (the active workspace).
 * Self-host: the instance license decides, so it falls back to the standard locked notice.
 */
export function TeamLockedNotice({ team }: { team: TeamOverview }) {
  const { selfHosted, entitlements } = useSettingsContext()
  if (selfHosted)
    return (
      <LockedNotice feature="teams" title="Teams">
        {PAUSED}
      </LockedNotice>
    )
  const planName = entitlements?.plan.name ?? 'Free'
  return (
    <div className="qs-set-locked">
      <Notice
        tone="info"
        icon={<PlanBadge plan="Team" />}
        title="Upgrade this workspace to Team"
        action={
          <Link className="qs-btn qs-btn--secondary qs-btn--sm" to="/settings/billing">
            Upgrade workspace
          </Link>
        }
      >
        {team.workspace.name} is on the {planName} plan. Each workspace has its own plan, so inviting colleagues needs Team on this workspace. Lowering roles, removing
        members and revoking invitations still work.
      </Notice>
    </div>
  )
}
