import { useState } from 'react'
import type { TeamOverview } from '@quillsign/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { FeatureGate } from '../../../app/FeatureGate'
import { getMe, isApiClientError } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { Button, ConfirmDialog, Notice, Skeleton } from '../../../ui'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { LockedNotice, SettingsCard } from '../kit'
import { getTeam, leaveTeam, teamAuditKey, teamKey } from '../team/api'
import { InvitationsCard } from '../team/InvitationsCard'
import { InviteDialog } from '../team/InviteDialog'
import { MembersCard } from '../team/MembersCard'
import { PersonalWorkspace } from '../team/PersonalWorkspace'
import { isTeamAdmin } from '../team/policy'
import { EnvelopeSharingCard, LeaveCard, MembershipHistoryCard, WorkspaceNameCard } from '../team/TeamSettingsCards'

/** Settings > Team (task #124, decision commercial:teams-api). */
function TeamSection() {
  const { session } = useSession()
  const ws = session!.workspaces.find((w) => w.id === session!.activeWorkspaceId)
  if (!ws || ws.kind !== 'team') return <PersonalWorkspace />
  return <TeamWorkspace key={ws.id} wsId={ws.id} />
}

function TeamWorkspace({ wsId }: { wsId: string }) {
  const { session, setSession } = useSession()
  const client = useQueryClient()
  const navigate = useNavigate()
  const team = useQuery({ queryKey: teamKey(wsId), queryFn: () => getTeam(wsId) })
  const [inviting, setInviting] = useState(false)
  const [leaving, setLeaving] = useState(false)

  const refresh = async (opts?: { refreshSession?: boolean }) => {
    await Promise.all([client.invalidateQueries({ queryKey: teamKey(wsId) }), client.invalidateQueries({ queryKey: teamAuditKey(wsId) })])
    if (opts?.refreshSession) setSession(await getMe())
  }
  const onSaved = (next: TeamOverview, opts?: { refreshSession?: boolean }) => {
    client.setQueryData(teamKey(wsId), next)
    void client.invalidateQueries({ queryKey: teamAuditKey(wsId) })
    if (opts?.refreshSession) void getMe().then(setSession, () => undefined)
  }

  if (team.isPending)
    return (
      <SettingsCard layout="stacked" title="Members">
        <Skeleton height={160} radius={8} />
      </SettingsCard>
    )
  if (team.isError) {
    // Community builds have no /api/ee: show the locked feature, not an error.
    if (isApiClientError(team.error, 'not_found'))
      return (
        <FeatureGate feature="teams" title="Teams" description="Share envelopes and templates with colleagues, with owner, admin, member and viewer roles.">
          <SettingsCard title="Members" description="Invite people to work in this workspace and choose what they can do." />
        </FeatureGate>
      )
    return (
      <Notice tone="error" action={<Button size="sm" onClick={() => void team.refetch()}>Try again</Button>}>
        We couldn’t load this team. {isApiClientError(team.error) ? team.error.message : ''}
      </Notice>
    )
  }

  const t = team.data
  return (
    <>
      {!t.entitled && (
        <LockedNotice feature="teams" title="Teams">
          Inviting people, raising roles and changing settings are paused. You can still lower roles, remove members and revoke invitations.
        </LockedNotice>
      )}
      <MembersCard team={t} meId={session!.user.id} onInvite={() => setInviting(true)} onChanged={refresh} onLeave={() => setLeaving(true)} />
      {isTeamAdmin(t.myRole) && <InvitationsCard team={t} onChanged={refresh} />}
      <WorkspaceNameCard team={t} onSaved={onSaved} />
      <EnvelopeSharingCard team={t} onSaved={onSaved} />
      <MembershipHistoryCard team={t} />
      <LeaveCard team={t} onLeave={() => setLeaving(true)} />

      <InviteDialog open={inviting} team={t} onClose={() => setInviting(false)} onInvited={() => void refresh()} />
      <ConfirmDialog
        open={leaving}
        title={`Leave ${t.workspace.name}?`}
        body="You lose access to its envelopes and templates right away. Envelopes you sent stay in the workspace."
        confirmLabel="Leave workspace"
        onCancel={() => setLeaving(false)}
        onConfirm={async () => {
          await leaveTeam(wsId)
          setLeaving(false)
          client.removeQueries({ queryKey: teamKey(wsId) })
          setSession(await getMe())
          navigate('/dashboard', { replace: true })
        }}
      />
    </>
  )
}

export const section = defineSettingsSection({ ...META.team, component: TeamSection })
