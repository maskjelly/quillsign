import { useState } from 'react'
import type { ApiKey } from '@quillsign/core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, KeyRound, Plus } from 'lucide-react'
import { createApiKey, isApiClientError, listApiKeys, revokeApiKey } from '../../../lib/api'
import { useEntitlements } from '../../../lib/session'
import { Button, ConfirmDialog, formatDateTime, formatRelative, Menu, Modal, Notice, Table, TextField, useToast } from '../../../ui'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { CodeSample, CopyField } from '../devkit'
import { SettingsCard } from '../kit'

const keysKey = ['api-keys'] as const

function apiBase() {
  return `${window.location.origin}/api`
}

function samples(key = '$QUILLSIGN_API_KEY') {
  const base = apiBase()
  const jsKey = key.startsWith('$') ? 'process.env.QUILLSIGN_API_KEY' : `'${key}'`
  return [
    {
      id: 'curl',
      label: 'curl',
      code: `# List the envelopes in this workspace\ncurl ${base}/envelopes \\\n  -H "Authorization: Bearer ${key}"`,
    },
    {
      id: 'node',
      label: 'Node.js',
      code: `// List the envelopes in this workspace\nconst res = await fetch('${base}/envelopes', {\n  headers: { Authorization: \`Bearer \${${jsKey}}\` },\n})\nconst { items } = await res.json()`,
    },
  ]
}

/** Community API keys (DESIGN.md §5.9, §1.4 developer surface): the secret is shown once. */
function ApiKeysSection() {
  const client = useQueryClient()
  const { toast } = useToast()
  const { data: ent } = useEntitlements()
  const keys = useQuery({ queryKey: keysKey, queryFn: listApiKeys })
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<ApiKey | null>(null)
  const daily = ent?.limits.api_requests_per_day

  return (
    <>
      <SettingsCard
        layout="stacked"
        title="Secret keys"
        description={`Keys act as you in this workspace, with your role. ${daily ? `Your plan allows ${daily.toLocaleString('en')} API requests a day.` : ''}`}
        actions={
          <Button size="sm" variant="primary" leadingIcon={<Plus aria-hidden />} onClick={() => setCreating(true)}>
            Create secret key
          </Button>
        }
        flush
      >
        {keys.isError ? (
          <div className="qs-set-card__body">
            <Notice tone="error" action={<Button size="sm" onClick={() => void keys.refetch()}>Try again</Button>}>
              {isApiClientError(keys.error, 'not_found') ? 'API keys aren’t available on this server yet.' : 'We couldn’t load your API keys.'}
            </Notice>
          </div>
        ) : (
          <Table
            caption="API keys"
            loading={keys.isPending}
            skeletonRows={2}
            rows={keys.data?.items ?? []}
            rowKey={(k) => k.id}
            empty={
              <div className="qs-set-empty">
                <KeyRound aria-hidden />
                <strong>No API keys yet</strong>
                <p>Create a key to send and track envelopes from your own code.</p>
              </div>
            }
            columns={[
              {
                key: 'name',
                header: 'Name',
                mobile: 'primary',
                cell: (k) => (
                  <span className="qs-set-person__text">
                    <strong>{k.name}</strong>
                    <small>Created by {k.createdBy.name}</small>
                  </span>
                ),
              },
              { key: 'prefix', header: 'Key', cell: (k) => <code className="qs-set-mono qs-set-key">qs_{k.prefix}••••••••</code> },
              { key: 'created', header: 'Created', cell: (k) => <span className="qs-set-num" title={formatDateTime(k.createdAt)}>{formatRelative(k.createdAt)}</span> },
              {
                key: 'used',
                header: 'Last used',
                cell: (k) => (k.lastUsedAt ? <span className="qs-set-num" title={formatDateTime(k.lastUsedAt)}>{formatRelative(k.lastUsedAt)}</span> : <span className="qs-set-muted">Never</span>),
              },
              {
                key: 'actions',
                header: <span className="qs-visually-hidden">Actions</span>,
                align: 'end',
                width: '56px',
                mobile: 'secondary',
                cell: (k) => <Menu label={`Actions for ${k.name}`} align="end" items={[{ label: 'Revoke key…', tone: 'danger', onSelect: () => setRevoking(k) }]} />,
              },
            ]}
          />
        )}
      </SettingsCard>

      <SettingsCard
        title="Quick start"
        description="Send the key as a Bearer token. Requests are scoped to this workspace."
        footer={
          <a className="qs-set-doclink" href="/api/docs" target="_blank" rel="noreferrer">
            <BookOpen aria-hidden /> API reference
          </a>
        }
      >
        <CopyField label="Base URL" value={apiBase()} what="API base URL" />
        <CodeSample tabs={samples()} />
      </SettingsCard>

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
      size={secret ? 'md' : 'sm'}
      title={secret ? 'Save your secret key' : 'Create secret key'}
      description={secret ? undefined : 'Name it after the system that will use it, so you know what breaks if you revoke it.'}
      footer={
        secret ? (
          <Button variant="primary" onClick={close}>
            I’ve saved it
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
          <Notice tone="warning" title="This is the only time you’ll see this key">
            Copy it now and store it somewhere safe, like a password manager or your secrets store. If you lose it, revoke it and create a new one.
          </Notice>
          <CopyField label={name.trim() || 'Secret key'} value={secret} what="API key" tone="callout" />
          <CodeSample tabs={samples(secret).slice(0, 1)} title="Try it" />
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

export const section = defineSettingsSection({ ...META['api-keys'], component: ApiKeysSection })
