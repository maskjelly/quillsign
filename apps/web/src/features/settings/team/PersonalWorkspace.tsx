import { useState } from 'react'
import { ArrowRight, Users } from 'lucide-react'
import { FeatureGate } from '../../../app/FeatureGate'
import { activateWorkspace, createWorkspace, isApiClientError } from '../../../lib/api'
import { useSession } from '../../../lib/session'
import { Button, TextField, useToast } from '../../../ui'
import { SaveFooter, SettingsCard, useSettingsContext } from '../kit'
import { ROLE_LABEL } from './policy'

/** Team settings while a personal workspace is active: switch to a team, or create one. */
export function PersonalWorkspace() {
  const { session, setSession } = useSession()
  const { toast } = useToast()
  const { selfHosted } = useSettingsContext()
  const teams = session!.workspaces.filter((w) => w.kind === 'team')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState<string | null>(null)

  const switchTo = async (id: string) => {
    setBusy(id)
    try {
      setSession(await activateWorkspace(id))
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err) ? err.message : 'Couldn’t switch workspace. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  const create = async () => {
    if (!name.trim()) return setError('Enter a name for the team workspace.')
    setBusy('create')
    setError(undefined)
    try {
      const ws = await createWorkspace({ name: name.trim() })
      setSession(await activateWorkspace(ws.id))
      toast({ tone: 'success', message: selfHosted ? `${ws.name} is ready. Invite your colleagues next.` : `${ws.name} is ready.` })
    } catch (err) {
      setError(isApiClientError(err) ? err.message : 'Couldn’t create the workspace. Try again.')
    } finally {
      setBusy(null)
    }
  }

  // Cloud: any plan may create a team workspace; it starts on its own plan (decision #196). Self-host: license.
  const createCard = (
    <SettingsCard
      title="Create a team workspace"
      description={selfHosted ? 'You’ll be its owner. Your personal workspace stays as it is.' : 'You’ll be its owner. Your personal workspace stays as it is. The new workspace has its own plan: inviting colleagues needs Team on it.'}
      onSubmit={() => void create()}
      footer={<SaveFooter dirty={!!name.trim()} saving={busy === 'create'} label="Create workspace" />}
    >
      <div className="qs-set-fields">
        <TextField label="Workspace name" placeholder="e.g. Halcyon Legal" value={name} onChange={(e) => setName(e.target.value)} error={error} maxLength={80} />
      </div>
    </SettingsCard>
  )

  return (
    <>
      <SettingsCard
        title="You’re in your personal workspace"
        description="Personal workspaces are just for you. To work with colleagues, use a team workspace: shared envelopes and templates, roles and invitations."
      >
        {teams.length ? (
          <ul className="qs-set-list">
            {teams.map((w) => (
              <li key={w.id}>
                <span className="qs-set-person">
                  <span className="qs-set-wsicon" aria-hidden>
                    <Users />
                  </span>
                  <span className="qs-set-person__text">
                    <strong>{w.name}</strong>
                    <small>{ROLE_LABEL[w.role]}</small>
                  </span>
                </span>
                <Button size="sm" trailingIcon={<ArrowRight aria-hidden />} onClick={() => void switchTo(w.id)} loading={busy === w.id}>
                  Switch
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="qs-set-rolenote">You’re not a member of any team workspace yet. Create one below, or ask a colleague to invite you.</p>
        )}
      </SettingsCard>
      {selfHosted ? (
        <FeatureGate feature="teams" title="A team workspace" description="Work with colleagues in a shared workspace with owner, admin, member and viewer roles.">
          {createCard}
        </FeatureGate>
      ) : (
        createCard
      )}
    </>
  )
}
