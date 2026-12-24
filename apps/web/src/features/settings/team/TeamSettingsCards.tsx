import { useEffect, useState } from 'react'
import type { MemberEnvelopeAccess, TeamAuditEvent, TeamOverview } from '@quillsign/core'
import { useQuery } from '@tanstack/react-query'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { isApiClientError } from '../../../lib/api'
import { Button, Notice, Radio, Skeleton, TextField, Timeline, useToast } from '../../../ui'
import { Tag } from '../devkit'
import { RoleNote, SaveFooter, SettingsCard } from '../kit'
import { getTeamAudit, teamAuditKey, updateTeam } from './api'
import { ACCESS_OPTIONS, isTeamAdmin, ROLE_LABEL } from './policy'

interface CardProps {
  team: TeamOverview
  onSaved: (next: TeamOverview, opts?: { refreshSession?: boolean }) => void
}

function lockedMessage(err: unknown, fallback: string) {
  if (isApiClientError(err, 'feature_locked')) return 'Changing team settings needs the Team plan.'
  return isApiClientError(err) ? err.message : fallback
}

/** Workspace name (owners/admins). */
export function WorkspaceNameCard({ team, onSaved }: CardProps) {
  const { toast } = useToast()
  const admin = isTeamAdmin(team.myRole)
  const [name, setName] = useState(team.workspace.name)
  const [error, setError] = useState<string | undefined>()
  const [saving, setSaving] = useState(false)
  useEffect(() => setName(team.workspace.name), [team.workspace.name])
  const dirty = name.trim() !== team.workspace.name

  const save = async () => {
    if (!name.trim()) return setError('Enter a workspace name.')
    setSaving(true)
    setError(undefined)
    try {
      onSaved(await updateTeam(team.workspace.id, { name: name.trim() }), { refreshSession: true })
      toast({ tone: 'success', message: 'Workspace renamed.' })
    } catch (err) {
      setError(lockedMessage(err, 'Couldn’t rename the workspace. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsCard
      title="Workspace"
      description="The name members and invitees see, in the workspace switcher and in invitation emails."
      onSubmit={admin ? () => dirty && void save() : undefined}
      footer={admin ? <SaveFooter dirty={dirty} saving={saving} onDiscard={() => setName(team.workspace.name)} disabled={!team.entitled} /> : undefined}
    >
      <div className="qs-set-fields">
        <TextField label="Workspace name" value={name} onChange={(e) => setName(e.target.value)} readOnly={!admin} error={error} maxLength={80} />
      </div>
      {!admin && <RoleNote>Only owners and admins can rename the workspace. You’re a {ROLE_LABEL[team.myRole].toLowerCase()}.</RoleNote>}
    </SettingsCard>
  )
}

/** "Envelope sharing for members": edit_all | view_all | own. */
export function EnvelopeSharingCard({ team, onSaved }: CardProps) {
  const { toast } = useToast()
  const admin = isTeamAdmin(team.myRole)
  const saved = team.settings.memberEnvelopeAccess
  const [value, setValue] = useState<MemberEnvelopeAccess>(saved)
  const [saving, setSaving] = useState(false)
  useEffect(() => setValue(saved), [saved])
  const dirty = value !== saved

  const save = async () => {
    setSaving(true)
    try {
      onSaved(await updateTeam(team.workspace.id, { memberEnvelopeAccess: value }))
      toast({ tone: 'success', message: 'Envelope sharing updated.' })
    } catch (err) {
      toast({ tone: 'error', message: lockedMessage(err, 'Couldn’t save. Try again.') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsCard
      title="Envelope sharing"
      description="What members can do with envelopes other people created. Owners and admins always see and change everything; viewers see everything, read-only."
      onSubmit={admin ? () => dirty && void save() : undefined}
      footer={admin ? <SaveFooter dirty={dirty} saving={saving} onDiscard={() => setValue(saved)} disabled={!team.entitled} /> : undefined}
    >
      <fieldset className="qs-set-radios" disabled={!admin}>
        <legend className="qs-visually-hidden">Envelope sharing for members</legend>
        {ACCESS_OPTIONS.map((o) => (
          <Radio key={o.value} name="member-envelope-access" value={o.value} checked={value === o.value} onChange={() => setValue(o.value)} label={o.label} description={o.description} />
        ))}
      </fieldset>
      {!admin && <RoleNote>Only owners and admins can change this.</RoleNote>}
    </SettingsCard>
  )
}

const EVENT_TEXT: Record<TeamAuditEvent['type'], (e: TeamAuditEvent) => string> = {
  'team.member_invited': (e) => `invited ${e.target.email ?? 'someone'}${e.data.role ? ` as ${String(e.data.role)}` : ''}`,
  'team.invitation_resent': (e) => `resent the invitation to ${e.target.email ?? 'someone'}`,
  'team.invitation_revoked': (e) => `revoked the invitation to ${e.target.email ?? 'someone'}`,
  'team.invitation_accepted': () => 'accepted the invitation and joined',
  'team.member_role_changed': (e) => `changed the role of ${e.target.email ?? 'a member'}${e.data.from && e.data.to ? ` from ${String(e.data.from)} to ${String(e.data.to)}` : ''}`,
  'team.member_removed': (e) => `removed ${e.target.email ?? 'a member'}`,
  'team.member_left': () => 'left the workspace',
  'team.settings_changed': () => 'changed workspace settings',
}

const actorName = (label: string) => label.replace(/\s*<[^>]*>\s*$/, '') || label

/** Membership history (owners/admins): hash-chained team audit, newest first. */
export function MembershipHistoryCard({ team }: { team: TeamOverview }) {
  const wsId = team.workspace.id
  const [all, setAll] = useState(false)
  const audit = useQuery({ queryKey: teamAuditKey(wsId), queryFn: () => getTeamAudit(wsId, { limit: 500 }), enabled: isTeamAdmin(team.myRole) })
  if (!isTeamAdmin(team.myRole)) return null
  const newest = [...(audit.data?.items ?? [])].reverse()
  const items = all ? newest : newest.slice(0, 6)
  return (
    <SettingsCard
      layout="stacked"
      title="Membership history"
      description="Invitations, role changes and departures. Each entry is hash-chained, so changes to the history can be detected."
      actions={
        audit.data &&
        (audit.data.chainValid ? (
          <Tag tone="success" icon={<ShieldCheck aria-hidden />}>
            Chain verified
          </Tag>
        ) : (
          <Tag tone="danger" icon={<ShieldAlert aria-hidden />}>
            Chain broken
          </Tag>
        ))
      }
    >
      {audit.isPending ? (
        <Skeleton height={96} radius={8} />
      ) : audit.isError ? (
        <Notice tone="error" action={<Button size="sm" onClick={() => void audit.refetch()}>Try again</Button>}>
          We couldn’t load the membership history.
        </Notice>
      ) : items.length === 0 ? (
        <p className="qs-set-rolenote">Nothing yet. Invitations and role changes will be listed here.</p>
      ) : (
        <Timeline
          label="Membership history"
          items={items.map((e) => ({
            id: String(e.seq),
            title: (
              <>
                <strong>{actorName(e.actor.label)}</strong> {EVENT_TEXT[e.type]?.(e) ?? e.type}
              </>
            ),
            time: e.createdAt,
            tone: e.type === 'team.member_removed' || e.type === 'team.invitation_revoked' ? 'danger' : e.type === 'team.invitation_accepted' ? 'success' : 'neutral',
            raw: e,
          }))}
        />
      )}
      {newest.length > 6 && (
        <div>
          <Button size="sm" variant="subtle" onClick={() => setAll((v) => !v)}>
            {all ? 'Show fewer' : `Show all ${newest.length} entries`}
          </Button>
        </div>
      )}
      {audit.data && !audit.data.chainValid && (
        <Notice tone="error" title="The history doesn’t match its hash chain">
          An entry was changed or removed outside Quillsign. Contact your administrator.
        </Notice>
      )}
    </SettingsCard>
  )
}

/** Danger zone: leave the workspace (blocked for the last owner). */
export function LeaveCard({ team, onLeave }: { team: TeamOverview; onLeave: () => void }) {
  const owners = team.members.filter((m) => m.role === 'owner').length
  const lastOwner = team.myRole === 'owner' && owners <= 1
  return (
    <SettingsCard
      title="Leave workspace"
      description={`You lose access to ${team.workspace.name} and its envelopes. You’ll need a new invitation to come back.`}
      footer={
        <>
          <span className="qs-set-card__note">{lastOwner ? 'You’re the only owner. Make someone else an owner first.' : ''}</span>
          <Button size="sm" variant="danger" onClick={onLeave} disabled={lastOwner}>
            Leave workspace
          </Button>
        </>
      }
    />
  )
}
