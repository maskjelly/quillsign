import { useState } from 'react'
import type { WebhookEndpoint } from '@quillsign/core'
import { WEBHOOK_LIMITS } from '@quillsign/core/api/webhooks'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Webhook } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { FeatureGate } from '../../../app/FeatureGate'
import { isApiClientError } from '../../../lib/api'
import { useFeature } from '../../../lib/session'
import { Button, formatDateTime, formatRelative, Notice, Switch, Table, Tooltip, useToast } from '../../../ui'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { Tag } from '../devkit'
import { LockedNotice, RoleNote, SettingsCard, useSettingsContext } from '../kit'
import { listWebhooks, updateWebhook, webhooksKey } from '../webhooks/api'
import { EndpointDetail } from '../webhooks/EndpointDetail'
import { EndpointForm } from '../webhooks/EndpointForm'
import { EVENT_INFO } from '../webhooks/events'
import { SecretDialog } from '../webhooks/SecretDialog'
import { VerifyCard } from '../webhooks/VerifyCard'

const GATE_COPY = { title: 'Webhooks', description: 'Quillsign calls your URL with a signed JSON payload whenever an envelope changes.' }

/** Settings > Webhooks (task #157, decision backend:webhooks). Owner/admin only. */
function WebhooksSection() {
  const ctx = useSettingsContext()
  if (!ctx.isWorkspaceAdmin)
    return (
      <SettingsCard title="Endpoints" description="Webhooks send envelope events to your own systems.">
        <RoleNote>Only workspace owners and admins can see and manage webhooks. Ask one of them if you need an endpoint.</RoleNote>
      </SettingsCard>
    )
  return <Webhooks />
}

function Webhooks() {
  const feature = useFeature('webhooks')
  const client = useQueryClient()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const query = useQuery({ queryKey: webhooksKey, queryFn: listWebhooks })
  const [creating, setCreating] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [toggling, setToggling] = useState<string | null>(null)
  const canMutate = feature.enabled
  const items = query.data?.items ?? []
  const selectedId = params.get('endpoint')
  const selected = selectedId ? items.find((e) => e.id === selectedId) : undefined
  const select = (id: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        if (id) next.set('endpoint', id)
        else next.delete('endpoint')
        return next
      },
      { replace: false },
    )

  const toggle = async (e: WebhookEndpoint, on: boolean) => {
    setToggling(e.id)
    try {
      const next = await updateWebhook(e.id, { enabled: on })
      client.setQueryData<{ items: WebhookEndpoint[] }>(webhooksKey, (cur) => (cur ? { items: cur.items.map((x) => (x.id === next.id ? next : x)) } : cur))
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err) ? err.message : 'Couldn’t update the endpoint.' })
    } finally {
      setToggling(null)
    }
  }

  if (query.isError && isApiClientError(query.error, 'forbidden'))
    return (
      <SettingsCard title="Endpoints">
        <RoleNote>Only workspace owners and admins can see and manage webhooks.</RoleNote>
      </SettingsCard>
    )

  // Locked and nothing to clean up: show the real UI, inert, under the upgrade notice.
  if (!feature.isLoading && !canMutate && query.isSuccess && items.length === 0)
    return (
      <FeatureGate feature="webhooks" title={GATE_COPY.title} description={GATE_COPY.description}>
        <EndpointsCard items={[]} loading={false} canMutate={false} onAdd={() => undefined} onOpen={() => undefined} onToggle={() => undefined} toggling={null} />
        <VerifyCard />
      </FeatureGate>
    )

  if (selected) return <EndpointDetail key={selected.id} endpoint={selected} canMutate={canMutate} onBack={() => select(null)} />

  return (
    <>
      {!feature.isLoading && !canMutate && (
        <LockedNotice feature="webhooks" title={GATE_COPY.title}>
          Changes and test events are paused until you upgrade. You can still review and delete your endpoints.
        </LockedNotice>
      )}
      {query.isError ? (
        <Notice tone="error" action={<Button size="sm" onClick={() => void query.refetch()}>Try again</Button>}>
          We couldn’t load your webhook endpoints.
        </Notice>
      ) : (
        <EndpointsCard
          items={items}
          loading={query.isPending}
          canMutate={canMutate}
          onAdd={() => setCreating(true)}
          onOpen={(e) => select(e.id)}
          onToggle={(e, on) => void toggle(e, on)}
          toggling={toggling}
        />
      )}
      <VerifyCard />
      <EndpointForm
        open={creating}
        onClose={() => setCreating(false)}
        onSaved={(endpoint, s) => {
          client.setQueryData<{ items: WebhookEndpoint[] }>(webhooksKey, (cur) => ({ items: [...(cur?.items ?? []), endpoint] }))
          setCreating(false)
          if (s) setSecret(s)
        }}
      />
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
    </>
  )
}

interface EndpointsCardProps {
  items: WebhookEndpoint[]
  loading: boolean
  canMutate: boolean
  toggling: string | null
  onAdd: () => void
  onOpen: (e: WebhookEndpoint) => void
  onToggle: (e: WebhookEndpoint, on: boolean) => void
}

function EndpointsCard({ items, loading, canMutate, toggling, onAdd, onOpen, onToggle }: EndpointsCardProps) {
  const full = items.length >= WEBHOOK_LIMITS.endpointsPerWorkspace
  return (
    <SettingsCard
      layout="stacked"
      title="Endpoints"
      description={`Up to ${WEBHOOK_LIMITS.endpointsPerWorkspace} endpoints per workspace. Each gets its own signing secret.`}
      actions={
        <Tooltip content={full ? `You can have up to ${WEBHOOK_LIMITS.endpointsPerWorkspace} endpoints` : 'Add an endpoint URL'}>
          <Button size="sm" variant="primary" leadingIcon={<Plus aria-hidden />} onClick={onAdd} disabled={!canMutate || full}>
            Add endpoint
          </Button>
        </Tooltip>
      }
      flush
    >
      <Table
        caption="Webhook endpoints"
        loading={loading}
        skeletonRows={2}
        rows={items}
        rowKey={(e) => e.id}
        onRowClick={onOpen}
        empty={
          <div className="qs-set-empty">
            <Webhook aria-hidden />
            <strong>No endpoints yet</strong>
            <p>Add a URL and choose events like “Envelope completed”. We’ll POST a signed JSON event to it every time one happens.</p>
            <Button size="sm" variant="primary" leadingIcon={<Plus aria-hidden />} onClick={onAdd} disabled={!canMutate}>
              Add endpoint
            </Button>
          </div>
        }
        columns={[
          {
            key: 'url',
            header: 'Endpoint',
            mobile: 'primary',
            cell: (e) => (
              <span className="qs-set-person__text">
                <strong className="qs-set-mono qs-set-url">{e.url}</strong>
                <small>{e.description ?? <span className="qs-set-muted">No description</span>}</small>
              </span>
            ),
          },
          {
            key: 'events',
            header: 'Events',
            width: '150px',
            mobile: 'meta',
            cell: (e) => (
              <Tooltip content={e.events.map((x) => EVENT_INFO[x]?.label ?? x).join(', ')}>
                <Tag>{e.events.length === Object.keys(EVENT_INFO).length ? 'All events' : `${e.events.length} event${e.events.length === 1 ? '' : 's'}`}</Tag>
              </Tooltip>
            ),
          },
          {
            key: 'secret',
            header: 'Secret',
            width: '150px',
            mobile: 'hidden',
            cell: (e) => <code className="qs-set-mono qs-set-muted">{e.secretPrefix}…</code>,
          },
          {
            key: 'updated',
            header: 'Updated',
            width: '110px',
            mobile: 'hidden',
            cell: (e) => (
              <span className="qs-set-num qs-set-muted" title={formatDateTime(e.updatedAt)}>
                {formatRelative(e.updatedAt)}
              </span>
            ),
          },
          {
            key: 'enabled',
            header: 'Enabled',
            width: '84px',
            align: 'end',
            mobile: 'secondary',
            cell: (e) => (
              <Switch
                checked={e.enabled}
                onCheckedChange={(on) => onToggle(e, on)}
                disabled={!canMutate || toggling === e.id}
                label={<span className="qs-visually-hidden">Send events to {e.url}</span>}
              />
            ),
          },
        ]}
      />
    </SettingsCard>
  )
}

export const section = defineSettingsSection({ ...META.webhooks, component: WebhooksSection })
