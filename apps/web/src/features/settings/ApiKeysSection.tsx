import { useState } from 'react'
import type { ApiKey } from '@quillsign/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Plus } from 'lucide-react'
import { createApiKey, isApiClientError, listApiKeys, revokeApiKey } from '../../lib/api'
import { useEntitlements } from '../../lib/session'
import {
  Button, ConfirmDialog, EmptyState, formatDateTime, formatRelative, HashText, Modal, Notice, Table, TextField, useToast,
} from '../../ui'
import { SectionHeader } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'api-keys')!
const keysKey = ['api-keys'] as const

/** Community API keys (DESIGN.md §5.9): the secret is shown once. */
export function ApiKeysSection() {
  const client = useQueryClient()
  const { toast } = useToast()
  const { data: ent } = useEntitlements()
  const keys = useQuery({ queryKey: keysKey, queryFn: listApiKeys })
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiKey | null>(null)
  const daily = ent?.limits.api_requests_per_day

  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <div className="qs-settings__toolbar">
        <p className="qs-settings__note">
          Keys act as you in this workspace. {daily ? `Your plan allows ${daily.toLocaleString('en')} API requests a day.` : ''}
        </p>
        <Button variant="primary" leadingIcon={<Plus aria-hidden />} onClick={() => setCreating(true)}>
          Create API key
        </Button>
      </div>

      {keys.isError ? (
        <Notice tone="error" action={<Button size="sm" onClick={() => void keys.refetch()}>Try again</Button>}>
          {isApiClientError(keys.error, 'not_found') ? 'API keys aren’t available on this server yet.' : 'We couldn’t load your API keys.'}
        </Notice>
      ) : (
        <Table
          caption="API keys"
          loading={keys.isPending}
          skeletonRows={2}
          rows={keys.data?.items ?? []}
          rowKey={(k) => k.id}
          empty={<EmptyState icon={<KeyRound />} title="No API keys yet" description="Create a key to send and track envelopes from your own code." />}
          columns={[
            { key: 'name', header: 'Name', mobile: 'primary', cell: (k) => <strong className="qs-settings__key-name">{k.name}</strong> },
            { key: 'prefix', header: 'Key', cell: (k) => <code className="qs-settings__mono">qs_{k.prefix}…</code> },
            { key: 'created', header: 'Created', cell: (k) => <span title={formatDateTime(k.createdAt)}>{formatRelative(k.createdAt)}</span> },
            { key: 'used', header: 'Last used', cell: (k) => (k.lastUsedAt ? <span title={formatDateTime(k.lastUsedAt)}>{formatRelative(k.lastUsedAt)}</span> : 'Never') },
            {
              key: 'revoke',
              header: <span className="qs-visually-hidden">Actions</span>,
              align: 'end',
              mobile: 'secondary',
              cell: (k) => (
                <Button size="sm" variant="danger-subtle" onClick={() => setRevoking(k)}>
                  Revoke
                </Button>
              ),
            },
          ]}
        />
      )}

      <CreateKeyDialog open={creating} onClose={() => setCreating(false)} onCreated={() => void client.invalidateQueries({ queryKey: keysKey })} />
      <ConfirmDialog
        open={!!revoking}
        title="Revoke this key?"
        body={`Anything using “${revoking?.name ?? ''}” stops working right away. This can’t be undone.`}
        confirmLabel="Revoke key"
        onCancel={() => setRevoking(null)}
        onConfirm={async () => {
          await revokeApiKey(revoking!.id)
          setRevoking(null)
          toast({ tone: 'success', message: 'Key revoked.' })
          await client.invalidateQueries({ queryKey: keysKey })
        }}
      />
    </>
  )
}

function CreateKeyDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)

  const close = () => {
    setName('')
    setError(undefined)
    setSecret(null)
    onClose()
  }

  const create = async () => {
    if (!name.trim()) {
      setError('Give the key a name so you can recognise it later.')
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const res = await createApiKey({ name: name.trim() })
      setSecret(res.secret)
      onCreated()
    } catch (err) {
      setError(isApiClientError(err) ? err.message : 'Couldn’t create the key. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      busy={busy}
      title={secret ? 'Copy your new key' : 'Create API key'}
      footer={
        secret ? (
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              Create key
            </Button>
          </>
        )
      }
    >
      {secret ? (
        <div className="qs-stack">
          <Notice tone="warning">You won’t see this key again. Store it somewhere safe, like a password manager.</Notice>
          <div className="qs-settings__secret">
            <HashText value={secret} head={secret.length} tail={0} what="API key" />
          </div>
          <p className="qs-settings__note">
            Send it with each request as <code className="qs-settings__mono">Authorization: Bearer &lt;key&gt;</code>.
          </p>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <TextField label="Name" placeholder="e.g. Billing system" autoFocus value={name} onChange={(e) => setName(e.target.value)} error={error} maxLength={80} />
        </form>
      )}
    </Modal>
  )
}
