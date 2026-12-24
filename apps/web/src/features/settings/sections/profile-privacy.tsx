import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { ACCOUNT_EXPORT_URL, deleteAccount, getAccountDeletionPreview, isApiClientError } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { Button, ConfirmDialog, LinkButton, Notice, plural, TextField } from '../../../ui'
import { SettingsCard } from '../kit'

// Settings > Profile: "Export my data" and the danger zone (task #113, docs/legal/PRIVACY.md §13).

export function ExportDataCard() {
  return (
    <SettingsCard
      title="Export my data"
      description="Download a copy of your account data: profile, workspaces, envelopes you sent or received, and their audit events."
      footer={
        <LinkButton size="sm" href={ACCOUNT_EXPORT_URL} download>
          Export my data
        </LinkButton>
      }
    >
      <p className="qs-set-rolenote">A JSON file. Documents themselves aren’t included; download them from each envelope.</p>
    </SettingsCard>
  )
}

export function DeleteAccountCard() {
  const { session, signOut } = useSession()
  const navigate = useNavigate()
  const email = session!.user.email
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [password, setPassword] = useState('')
  const preview = useQuery({ queryKey: ['account', 'deletion'], queryFn: getAccountDeletionPreview })
  const p = preview.data

  const confirm = async () => {
    if (typed.trim().toLowerCase() !== email.toLowerCase()) throw new Error(`Type ${email} to confirm.`)
    if (!password) throw new Error('Enter your password.')
    try {
      await deleteAccount({ email: typed.trim(), password })
    } catch (err) {
      throw new Error(isApiClientError(err) ? err.message : 'Couldn’t delete your account. Try again.')
    }
    await signOut().catch(() => undefined)
    navigate('/login', { replace: true })
  }

  return (
    <SettingsCard
      title="Delete account"
      description="Permanently close your Quillsign account. This can’t be undone."
      className="qs-set-danger"
      footer={
        <Button
          size="sm"
          variant="danger"
          disabled={!p?.canDelete}
          onClick={() => {
            setTyped('')
            setPassword('')
            setOpen(true)
          }}
        >
          Delete account
        </Button>
      }
    >
      {p && p.blockers.length > 0 && (
        <Notice tone="warning" title="You can’t delete your account yet">
          {p.blockers.map((b) => b.message).join(' ')}
        </Notice>
      )}
      <ul className="qs-set-rolenote qs-set-danger__list">
        <li>Your drafts{p ? ` (${p.draftsToDelete})` : ''} and personal templates are deleted. Envelopes still out for signature in your personal workspace are voided.</li>
        <li>
          Envelopes you sent{p ? ` (${p.envelopesKept})` : ''} stay available to the people who signed them. They show you as “Deleted user”, and their audit trail and certificate are kept unchanged as evidence.
        </li>
        <li>You leave every workspace{p && p.workspacesToLeave ? ` (${plural(p.workspacesToLeave, 'team')})` : ''}, and your sessions and API keys stop working.</li>
      </ul>
      <ConfirmDialog
        open={open}
        title="Delete your account?"
        body="This permanently closes your account. You can’t undo it."
        confirmLabel="Delete account"
        tone="danger"
        onCancel={() => setOpen(false)}
        onConfirm={confirm}
      >
        <TextField label={`Type ${email} to confirm`} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <TextField label="Password" type="password" autoComplete="current-password" revealable value={password} onChange={(e) => setPassword(e.target.value)} />
      </ConfirmDialog>
    </SettingsCard>
  )
}
