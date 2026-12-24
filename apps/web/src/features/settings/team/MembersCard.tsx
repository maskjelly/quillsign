import { useState } from 'react'
import type { TeamMember, TeamOverview, WorkspaceRole } from '@quillsign/core'
import { Lock, UserPlus } from 'lucide-react'
import { isApiClientError } from '../../../lib/api'
import { Button, ConfirmDialog, formatDateTime, formatRelative, Menu, ProgressBar, RecipientAvatar, Select, Table, Tooltip, useToast } from '../../../ui'
import { Tag } from '../devkit'
import { SettingsCard } from '../kit'
import { changeMemberRole, removeMember } from './api'
import { assignableRoles, canRemove, isTeamAdmin, ROLE_LABEL, ROLE_RANK } from './policy'
import { seatsFull, seatsText } from './seats'

interface Props {
  team: TeamOverview
  meId: string
  onInvite: () => void
  onChanged: (opts?: { refreshSession?: boolean }) => Promise<void> | void
  onLeave: () => void
}

/** Members table: role per the policy matrix (only offered roles), remove, leave; seats meter in the header. */
export function MembersCard({ team, meId, onInvite, onChanged, onLeave }: Props) {
  const { toast } = useToast()
  const [removing, setRemoving] = useState<TeamMember | null>(null)
  const [pendingRole, setPendingRole] = useState<string | null>(null)
  const admin = isTeamAdmin(team.myRole)
  const ownerCount = team.members.filter((m) => m.role === 'owner').length
  const me = { userId: meId, role: team.myRole }
  const full = seatsFull(team.seats)

  const setRole = async (m: TeamMember, role: WorkspaceRole) => {
    if (role === m.role) return
    setPendingRole(m.userId)
    try {
      await changeMemberRole(team.workspace.id, m.userId, { role })
      toast({ tone: 'success', message: `${m.name || m.email}’s role is now ${ROLE_LABEL[role]}.` })
      await onChanged({ refreshSession: m.userId === meId })
    } catch (err) {
      toast({
        tone: 'error',
        message: isApiClientError(err, 'feature_locked') ? 'Raising a role needs the Team plan. Lowering roles and removing people still work.' : isApiClientError(err) ? err.message : 'Couldn’t change the role. Try again.',
      })
    } finally {
      setPendingRole(null)
    }
  }

  const sorted = [...team.members].sort((a, b) => (a.userId === meId ? -1 : b.userId === meId ? 1 : ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.name.localeCompare(b.name)))

  return (
    <SettingsCard
      layout="stacked"
      id="members"
      title="Members"
      description={seatsText(team.seats)}
      actions={
        admin ? (
          <Tooltip content={!team.entitled ? 'Upgrade this workspace to Team to invite people' : full ? 'All seats are in use' : 'Invite people by email'}>
            <Button size="sm" variant="primary" leadingIcon={team.entitled ? <UserPlus aria-hidden /> : <Lock aria-hidden />} onClick={onInvite} disabled={!team.entitled}>
              Invite people
            </Button>
          </Tooltip>
        ) : undefined
      }
      flush
    >
      {team.seats.limit !== null && (
        <div className="qs-set-seats">
          <ProgressBar value={team.seats.limit ? Math.min(1, team.seats.used / team.seats.limit) : 0} label="Seats used" />
          <span className="qs-set-num">
            {team.seats.used}/{team.seats.limit} seats
          </span>
        </div>
      )}
      <Table
        caption="Workspace members"
        rows={sorted}
        rowKey={(m) => m.userId}
        columns={[
          {
            key: 'member',
            header: 'Member',
            mobile: 'primary',
            cell: (m) => (
              <span className="qs-set-person">
                <RecipientAvatar name={m.name} email={m.email} colorIndex={hashIndex(m.userId)} decorative />
                <span className="qs-set-person__text">
                  <strong>
                    {m.name || m.email} {m.userId === meId && <Tag>You</Tag>}
                  </strong>
                  <small>{m.email}</small>
                </span>
              </span>
            ),
          },
          {
            key: 'role',
            header: 'Role',
            width: '170px',
            mobile: 'secondary',
            cell: (m) => {
              const options = assignableRoles(me, m, ownerCount)
              if (!options.length) {
                const lastOwner = m.role === 'owner' && ownerCount <= 1
                return lastOwner ? (
                  <Tooltip content="A workspace needs at least one owner. Make someone else an owner first.">
                    <span className="qs-set-role">{ROLE_LABEL[m.role]}</span>
                  </Tooltip>
                ) : (
                  <span className="qs-set-role">{ROLE_LABEL[m.role]}</span>
                )
              }
              return (
                <Select
                  label={`Role of ${m.name || m.email}`}
                  hideLabel
                  size="sm"
                  value={m.role}
                  disabled={pendingRole === m.userId}
                  onChange={(e) => void setRole(m, e.target.value as WorkspaceRole)}
                  options={options.map((r) => ({
                    value: r,
                    label: ROLE_LABEL[r],
                    // Raising access needs the entitlement; lowering never does.
                    disabled: !team.entitled && ROLE_RANK[r] > ROLE_RANK[m.role],
                  }))}
                />
              )
            },
          },
          {
            key: 'joined',
            header: 'Joined',
            width: '130px',
            mobile: 'meta',
            cell: (m) => (
              <span className="qs-set-num qs-set-muted" title={formatDateTime(m.joinedAt)}>
                {formatRelative(m.joinedAt)}
              </span>
            ),
          },
          {
            key: 'actions',
            header: <span className="qs-visually-hidden">Actions</span>,
            align: 'end',
            width: '56px',
            mobile: 'secondary',
            cell: (m) => {
              if (m.userId === meId) {
                // The last owner can't leave; the Leave workspace card explains why.
                if (m.role === 'owner' && ownerCount <= 1) return null
                return <Menu label="Your membership" align="end" items={[{ label: 'Leave workspace…', tone: 'danger', onSelect: onLeave }]} />
              }
              if (!canRemove(me, m, ownerCount)) return null
              return <Menu label={`Actions for ${m.name || m.email}`} align="end" items={[{ label: 'Remove from workspace…', tone: 'danger', onSelect: () => setRemoving(m) }]} />
            },
          },
        ]}
      />
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.name || removing?.email || 'this member'}?`}
        body={`They lose access to ${team.workspace.name} right away. Envelopes they sent stay in the workspace. You can invite them again later.`}
        confirmLabel="Remove member"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          const m = removing!
          await removeMember(team.workspace.id, m.userId)
          setRemoving(null)
          toast({ tone: 'success', message: `${m.name || m.email} was removed.` })
          await onChanged()
        }}
      />
    </SettingsCard>
  )
}

/** Stable avatar colour slot (0-7) from an id. */
function hashIndex(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return Math.abs(h) % 8
}
