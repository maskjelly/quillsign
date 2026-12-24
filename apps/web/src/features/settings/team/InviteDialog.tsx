import { useState } from 'react'
import type { InviteRole, TeamOverview } from '@quillsign/core'
import { Link } from 'react-router'
import { isApiClientError } from '../../../lib/api'
import { Button, Modal, Notice, Select, TextField, useToast } from '../../../ui'
import { inviteMember } from './api'
import { invitableRoles, ROLE_HELP, ROLE_LABEL } from './policy'
import { seatsText } from './seats'

interface Props {
  open: boolean
  team: TeamOverview
  onClose: () => void
  onInvited: () => void
}

/** Invite by email with a role (decision commercial:teams-api). 402 seats -> upgrade hint. */
export function InviteDialog({ open, team, onClose, onInvited }: Props) {
  const { toast } = useToast()
  const roles = invitableRoles(team.myRole)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InviteRole>('member')
  const [error, setError] = useState<string | undefined>()
  const [problem, setProblem] = useState<{ title: string; body: string; upgrade?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const close = () => {
    setEmail('')
    setRole('member')
    setError(undefined)
    setProblem(null)
    onClose()
  }

  const submit = async () => {
    const value = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setError('Enter a valid email address.')
      return
    }
    setBusy(true)
    setError(undefined)
    setProblem(null)
    try {
      const res = await inviteMember(team.workspace.id, { email: value, role })
      toast({
        tone: res.emailSent ? 'success' : 'info',
        message: res.emailSent ? `Invitation sent to ${res.email}.` : `Invitation created, but the email to ${res.email} couldn’t be sent. Try “Resend” in a moment.`,
      })
      onInvited()
      close()
    } catch (err) {
      if (isApiClientError(err, 'quota_exceeded'))
        setProblem({ title: 'All seats are in use', body: 'Pending invitations count as seats. Revoke one, remove a member, or add seats to your plan.', upgrade: true })
      else if (isApiClientError(err, 'feature_locked')) setProblem({ title: 'Inviting people needs the Team plan', body: err.message, upgrade: true })
      else if (isApiClientError(err, 'conflict') || isApiClientError(err, 'invalid_state')) setError(err.message)
      else if (isApiClientError(err, 'validation_failed')) setError(err.message)
      else setProblem({ title: 'Couldn’t send the invitation', body: isApiClientError(err) ? err.message : 'Check your connection and try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      busy={busy}
      size="sm"
      title={`Invite to ${team.workspace.name}`}
      description="They get an email with a link that works for 7 days."
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            Send invitation
          </Button>
        </>
      }
    >
      <form
        className="qs-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <TextField label="Email" type="email" autoComplete="off" placeholder="colleague@company.com" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} error={error} maxLength={254} />
        <Select
          label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as InviteRole)}
          options={roles.map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
          hint={ROLE_HELP[role]}
        />
        <p className="qs-set-rolenote">{seatsText(team.seats)}</p>
        {problem && (
          <Notice
            tone="warning"
            title={problem.title}
            action={
              problem.upgrade ? (
                <Link className="qs-btn qs-btn--secondary qs-btn--sm" to="/settings/billing">
                  See plan
                </Link>
              ) : undefined
            }
          >
            {problem.body}
          </Notice>
        )}
      </form>
    </Modal>
  )
}
