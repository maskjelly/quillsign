import { useState } from 'react'
import type { WebhookDeliveryDetail, WebhookEndpoint } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Send } from 'lucide-react'
import { isApiClientError } from '../../../lib/api'
import { Button, ConfirmDialog, formatDateTime, formatRelative, Menu, Notice, Switch, useToast } from '../../../ui'
import { CodeBlock, CopyField, Tag } from '../devkit'
import { SettingsCard } from '../kit'
import { deleteWebhook, deliveriesKey, rotateWebhookSecret, testWebhook, updateWebhook, webhooksKey } from './api'
import { DeliveryLog } from './DeliveryLog'
import { EndpointForm } from './EndpointForm'
import { eventLabel } from './events'
import { SecretDialog } from './SecretDialog'
import { DeliveryStatus } from './status'

interface Props {
  endpoint: WebhookEndpoint
  canMutate: boolean
  onBack: () => void
}

/** One endpoint: settings, test send, signing secret, delivery log. */
export function EndpointDetail({ endpoint, canMutate, onBack }: Props) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [rolling, setRolling] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [toggling, setToggling] = useState(false)
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<{ ok: true; d: WebhookDeliveryDetail } | { ok: false; message: string } | null>(null)

  const store = (next: WebhookEndpoint) =>
    client.setQueryData<{ items: WebhookEndpoint[] }>(webhooksKey, (cur) => (cur ? { items: cur.items.map((e) => (e.id === next.id ? next : e)) } : cur))

  const toggle = async (on: boolean) => {
    setToggling(true)
    try {
      store(await updateWebhook(endpoint.id, { enabled: on }))
      toast({ tone: 'success', message: on ? 'Endpoint enabled.' : 'Endpoint disabled. Nothing is sent to it until you turn it back on.' })
    } catch (err) {
      toast({ tone: 'error', message: isApiClientError(err) ? err.message : 'Couldn’t update the endpoint.' })
    } finally {
      setToggling(false)
    }
  }

  const sendTest = async () => {
    setTesting(true)
    setTest(null)
    try {
      setTest({ ok: true, d: await testWebhook(endpoint.id) })
      void client.invalidateQueries({ queryKey: deliveriesKey(endpoint.id) })
    } catch (err) {
      setTest({ ok: false, message: isApiClientError(err) ? err.message : 'Couldn’t send the test event.' })
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <div className="qs-set-back">
        <Button size="sm" variant="link" leadingIcon={<ArrowLeft aria-hidden />} onClick={onBack}>
          All endpoints
        </Button>
      </div>

      <SettingsCard
        layout="stacked"
        title={
          <span className="qs-set-endpoint-title">
            <span className="qs-set-mono">{endpoint.url}</span>
            {endpoint.enabled ? <Tag tone="success">Enabled</Tag> : <Tag>Disabled</Tag>}
          </span>
        }
        description={endpoint.description ?? 'No description'}
        actions={
          <>
            <Button size="sm" leadingIcon={<Send aria-hidden />} onClick={() => void sendTest()} loading={testing} disabled={!canMutate}>
              Send test event
            </Button>
            <Menu
              label="Endpoint actions"
              align="end"
              items={[
                { label: 'Edit endpoint…', onSelect: () => setEditing(true), disabled: !canMutate },
                { label: 'Roll signing secret…', onSelect: () => setRolling(true), disabled: !canMutate },
                { label: 'Delete endpoint…', tone: 'danger', onSelect: () => setDeleting(true) },
              ]}
            />
          </>
        }
      >
        {test && (
          <div className="qs-set-test" role="status">
            {!test.ok ? (
              <Notice tone="error" title="Test event not sent" onDismiss={() => setTest(null)}>
                {test.message}
              </Notice>
            ) : (
              <>
                <div className="qs-set-test__head">
                  <DeliveryStatus d={test.d} />
                  <span className="qs-set-num qs-set-muted">
                    {test.d.responseStatus ? `HTTP ${test.d.responseStatus}` : (test.d.error ?? 'No response')}
                    {test.d.durationMs !== null ? ` · ${test.d.durationMs} ms` : ''}
                  </span>
                  <Button size="sm" variant="subtle" onClick={() => setTest(null)}>
                    Dismiss
                  </Button>
                </div>
                <CodeBlock label={test.d.responseStatus ? `Response · HTTP ${test.d.responseStatus}` : 'Response'} value={test.d.responseBody} empty="No response body." />
              </>
            )}
          </div>
        )}
        <dl className="qs-set-kv qs-set-kv--grid">
          <dt>Events</dt>
          <dd>
            <span className="qs-set-chips">
              {endpoint.events.map((e) => (
                <Tag key={e} title={eventLabel(e)}>
                  <code className="qs-set-mono">{e}</code>
                </Tag>
              ))}
            </span>
          </dd>
          <dt>Signing secret</dt>
          <dd>
            <code className="qs-set-mono">{endpoint.secretPrefix}••••••••</code>
          </dd>
          <dt>Endpoint ID</dt>
          <dd>
            <CopyField value={endpoint.id} what="endpoint ID" className="qs-set-inlinecopy" />
          </dd>
          <dt>Created</dt>
          <dd className="qs-set-num" title={formatDateTime(endpoint.createdAt)}>
            {formatRelative(endpoint.createdAt)}
          </dd>
        </dl>
        <Switch checked={endpoint.enabled} onCheckedChange={(on) => void toggle(on)} disabled={!canMutate || toggling} label="Send events to this endpoint" />
      </SettingsCard>

      <DeliveryLog endpoint={endpoint} canMutate={canMutate} />

      <EndpointForm
        open={editing}
        endpoint={endpoint}
        onClose={() => setEditing(false)}
        onSaved={(next) => {
          store(next)
          setEditing(false)
          toast({ tone: 'success', message: 'Endpoint saved.' })
        }}
      />
      <SecretDialog secret={secret} rotated onClose={() => setSecret(null)} />
      <ConfirmDialog
        open={rolling}
        title="Roll the signing secret?"
        body="The current secret stops working immediately. Update your receiver with the new secret right away, or it will reject our requests."
        confirmLabel="Roll secret"
        tone="primary"
        onCancel={() => setRolling(false)}
        onConfirm={async () => {
          const res = await rotateWebhookSecret(endpoint.id)
          store(res.endpoint)
          setRolling(false)
          setSecret(res.secret)
        }}
      />
      <ConfirmDialog
        open={deleting}
        title="Delete this endpoint?"
        body={`Quillsign stops sending events to ${endpoint.url}. This can’t be undone.`}
        confirmLabel="Delete endpoint"
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          await deleteWebhook(endpoint.id)
          setDeleting(false)
          client.setQueryData<{ items: WebhookEndpoint[] }>(webhooksKey, (cur) => (cur ? { items: cur.items.filter((e) => e.id !== endpoint.id) } : cur))
          toast({ tone: 'success', message: 'Endpoint deleted.' })
          onBack()
        }}
      />
    </>
  )
}
