import { useState } from 'react'
import type { TeamInvitation, TeamOverview } from '@quillsign/core'
import { Clock, Hourglass } from 'lucide-react'
import { isApiClientError } from '../../../lib/api'
import { Button, ConfirmDialog, formatDateTime, formatRelative, Table, useToast } from '../../../ui'
import { Tag } from '../devkit'
import { SettingsCard } from '../kit'
import { resendInvitation, revokeInvitation } from './api'
import { canManageInvitation, ROLE_LABEL } from './policy'

/** Pending invitations (owners/admins only): resend (new 7-day link) and revoke. */
export function InvitationsCard({ team, onChanged }: { team: TeamOverview; onChanged: () => Promise<void> | void }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<TeamInvitation | null>(null)
  if (!team.invitations.length) return null

  const resend = async (inv: TeamInvitation) => {
    setBusy(inv.id)
    try {
      const res = await resendInvitation(team.workspace.id, inv.id)
      toast({
        tone: res.emailSent === false ? 'info' : 'success',
        message: res.emailSent === false ? `New link created, but the email to ${inv.email} couldn’t be sent.` : `New invitation sent to ${inv.email}. It works for 7 days.`,
      })
      await onChanged()
    } catch (err) {
      toast({
        tone: 'error',
        message: isApiClientError(err, 'feature_locked') ? 'Resending invitations needs the Team plan.' : isApiClientError(err, 'quota_exceeded') ? 'All seats are in use.' : isApiClientError(err) ? err.message : 'Couldn’t resend. Try again.',
      })
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsCard layout="stacked" id="invitations" title="Pending invitations" description="Each pending invitation uses a seat until it’s accepted, revoked or expires." flush>
      <Table
        caption="Pending invitations"
        rows={team.invitations}
        rowKey={(i) => i.id}
        columns={[
          {
            key: 'email',
            header: 'Email',
            mobile: 'primary',
            cell: (i) => (
              <span className="qs-set-person__text">
                <strong>{i.email}</strong>
                <small>{i.invitedBy ? `Invited by ${i.invitedBy.name} · ${formatRelative(i.createdAt)}` : `Invited ${formatRelative(i.createdAt)}`}</small>
              </span>
            ),
          },
          { key: 'role', header: 'Role', width: '110px', mobile: 'meta', cell: (i) => ROLE_LABEL[i.role] },
          {
            key: 'expires',
            header: 'Status',
            width: '150px',
            mobile: 'meta',
            cell: (i) => {
              const expired = i.status === 'expired' || Date.parse(i.expiresAt) <= Date.now()
              return expired ? (
                <Tag tone="warning" icon={<Hourglass aria-hidden />} title={formatDateTime(i.expiresAt)}>
                  Expired
                </Tag>
              ) : (
                <Tag icon={<Clock aria-hidden />} title={`Expires ${formatDateTime(i.expiresAt)}`}>
                  Expires {formatRelative(i.expiresAt)}
                </Tag>
              )
            },
          },
          {
            key: 'actions',
            header: <span className="qs-visually-hidden">Actions</span>,
            align: 'end',
            width: '190px',
            mobile: 'secondary',
            cell: (i) =>
              canManageInvitation(team.myRole, i.role) ? (
                <span className="qs-set-rowactions">
                  <Button size="sm" variant="subtle" onClick={() => void resend(i)} loading={busy === i.id} disabled={!team.entitled}>
                    Resend
                  </Button>
                  <Button size="sm" variant="danger-subtle" onClick={() => setRevoking(i)}>
                    Revoke
                  </Button>
                </span>
              ) : null,
          },
        ]}
      />
      <ConfirmDialog
        open={!!revoking}
        title="Revoke this invitation?"
        body={`The link sent to ${revoking?.email ?? ''} stops working and the seat is freed.`}
        confirmLabel="Revoke invitation"
        onCancel={() => setRevoking(null)}
        onConfirm={async () => {
          await revokeInvitation(team.workspace.id, revoking!.id)
          toast({ tone: 'success', message: `Invitation for ${revoking!.email} revoked.` })
          setRevoking(null)
          await onChanged()
        }}
      />
    </SettingsCard>
  )
}
