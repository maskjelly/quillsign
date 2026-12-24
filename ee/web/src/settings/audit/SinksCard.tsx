import type { OrgAuditSink } from '@quillsign/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, CircleCheck, CirclePause, Clock, Globe, Plus, Server } from 'lucide-react'
import { useState } from 'react'
import { Button, ConfirmDialog, EmptyState, formatDateTime, formatRelative, Menu, Notice, Skeleton, Tooltip, useToast } from '../community'
import { errorText, SettingsCard, Tag } from '../shared'
import { auditKeys, createSink, deleteSink, listSinks, rotateSinkSecret, testSink, updateSink } from './api'
import { SecretDialog } from './SecretDialog'
import { SinkDialog } from './SinkDialog'

const MAX_SINKS = 5

/** SIEM destinations: stream the log to an HTTPS collector or syslog (session only; they hold secrets). */
export function SinksCard({ live }: { live: boolean }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const q = useQuery({ queryKey: auditKeys.sinks, queryFn: listSinks, enabled: live, refetchInterval: 30_000 })
  const [editing, setEditing] = useState<OrgAuditSink | 'new' | null>(null)
  const [deleting, setDeleting] = useState<OrgAuditSink | null>(null)
  const [secret, setSecret] = useState<{ name: string; secret: string; rotated: boolean } | null>(null)
  const [rotating, setRotating] = useState<OrgAuditSink | null>(null)
  const refresh = () => client.invalidateQueries({ queryKey: auditKeys.sinks })

  const test = useMutation({
    mutationFn: (s: OrgAuditSink) => testSink(s.id),
    onSuccess: (r, s) =>
      toast(
        r.ok
          ? { tone: 'success', message: `Test event delivered to ${s.name} (${r.status ?? 'OK'}, ${r.ms} ms).` }
          : { tone: 'error', message: `${s.name} didn’t accept the test event: ${(r.error ?? `HTTP ${r.status}`).replace(/\.+$/, '')}.` },
      ),
    onError: (err) => toast({ tone: 'error', message: errorText(err) }),
  })
  const toggle = useMutation({
    mutationFn: (s: OrgAuditSink) => updateSink(s.id, { enabled: !s.enabled }),
    onSuccess: (s) => {
      void refresh()
      toast({ tone: 'success', message: s.enabled ? `${s.name} resumed.` : `${s.name} paused. Events wait until you resume it.` })
    },
    onError: (err) => toast({ tone: 'error', message: errorText(err) }),
  })

  const items = q.data?.items ?? []
  const atLimit = items.length >= MAX_SINKS
  return (
    <SettingsCard
      id="audit-sinks"
      layout="stacked"
      flush
      title="SIEM destinations"
      description="Stream events to your security tools as they happen: Splunk, Datadog, Elastic, Sentinel or any HTTPS or syslog collector."
      actions={
        <Tooltip content={`Up to ${MAX_SINKS} destinations per workspace.`} disabled={!atLimit}>
          <Button size="sm" variant="secondary" leadingIcon={<Plus size={16} aria-hidden />} onClick={() => setEditing('new')} disabled={!live || atLimit}>
            Add destination
          </Button>
        </Tooltip>
      }
    >
      {live && q.isPending ? (
        <div className="qse-pad" aria-busy="true">
          <Skeleton height={56} radius={6} />
        </div>
      ) : q.isError ? (
        <div className="qse-pad">
          <Notice tone="error" title="Couldn’t load destinations">
            {errorText(q.error)}
          </Notice>
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Server size={24} aria-hidden />}
          title="No destinations yet"
          description="Events stay in Quillsign and can be exported any time. Add a destination to stream them to your SIEM automatically."
          className="qse-empty"
        />
      ) : (
        <ul className="qse-sinks">
          {items.map((s) => (
            <li key={s.id} className="qse-sink">
              <span className="qse-sink__icon" aria-hidden>
                {s.kind === 'https' ? <Globe size={16} /> : <Server size={16} />}
              </span>
              <div className="qse-sink__main">
                <div className="qse-sink__title">
                  <span className="qse-sink__name">{s.name}</span>
                  <SinkStatus sink={s} />
                </div>
                <code className="qse-sink__dest" title={destination(s)}>
                  {destination(s)}
                </code>
                <p className="qse-sink__meta">
                  {s.kind === 'https' ? (s.format === 'ndjson' ? 'NDJSON' : 'JSON batches') : 'Syslog, TLS'}
                  {' · '}
                  {s.lastDeliveredAt ? (
                    <Tooltip content={formatDateTime(s.lastDeliveredAt)}>
                      <span>Last delivery {formatRelative(s.lastDeliveredAt)}</span>
                    </Tooltip>
                  ) : (
                    'Nothing delivered yet'
                  )}
                  {s.pendingCount > 0 && <> · <span className="qse-tabular">{s.pendingCount.toLocaleString()}</span> pending</>}
                </p>
                {s.lastError && s.consecutiveFailures > 0 && (
                  <p className="qse-sink__error">
                    <CircleAlert size={14} aria-hidden />
                    <span>
                      {s.lastError}
                      {s.nextAttemptAt && <> · next retry {formatDateTime(s.nextAttemptAt)}</>}
                    </span>
                  </p>
                )}
              </div>
              <div className="qse-sink__actions">
                <Button size="sm" variant="secondary" loading={test.isPending && test.variables?.id === s.id} onClick={() => test.mutate(s)}>
                  Send test
                </Button>
                <Menu
                  label={`Actions for ${s.name}`}
                  items={[
                    { label: 'Edit', onSelect: () => setEditing(s) },
                    ...(s.kind === 'https' ? [{ label: 'Rotate signing secret', onSelect: () => setRotating(s) }] : []),
                    { label: s.enabled ? 'Pause' : 'Resume', onSelect: () => toggle.mutate(s) },
                    { label: 'Delete', tone: 'danger' as const, onSelect: () => setDeleting(s) },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <SinkDialog
          sink={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onCreate={async (body) => {
            const res = await createSink(body)
            setEditing(null)
            void refresh()
            if (res.secret) setSecret({ name: res.sink.name, secret: res.secret, rotated: false })
            else toast({ tone: 'success', message: `${res.sink.name} added.` })
          }}
          onUpdate={async (id, body) => {
            const s = await updateSink(id, body)
            setEditing(null)
            void refresh()
            toast({ tone: 'success', message: `${s.name} saved.` })
          }}
        />
      )}
      {secret && <SecretDialog {...secret} onClose={() => setSecret(null)} />}
      <ConfirmDialog
        open={!!rotating}
        tone="primary"
        title={`Rotate the signing secret of ${rotating?.name ?? ''}?`}
        body="The current secret stops working immediately. You’ll see the new one once."
        confirmLabel="Rotate secret"
        onConfirm={async () => {
          const s = rotating!
          const res = await rotateSinkSecret(s.id)
          setRotating(null)
          void refresh()
          if (res.secret) setSecret({ name: res.sink.name, secret: res.secret, rotated: true })
        }}
        onCancel={() => setRotating(null)}
      />
      <ConfirmDialog
        open={!!deleting}
        title={`Delete ${deleting?.name ?? ''}?`}
        body="Quillsign stops sending events to it. Events already delivered stay in your SIEM; the audit log itself is unchanged."
        confirmLabel="Delete destination"
        onConfirm={async () => {
          await deleteSink(deleting!.id)
          setDeleting(null)
          void refresh()
          toast({ tone: 'success', message: 'Destination deleted.' })
        }}
        onCancel={() => setDeleting(null)}
      />
    </SettingsCard>
  )
}

const destination = (s: OrgAuditSink) => (s.kind === 'https' ? (s.url ?? '') : `${s.host ?? ''}:${s.port ?? 6514}`)

function SinkStatus({ sink: s }: { sink: OrgAuditSink }) {
  if (!s.enabled)
    return (
      <Tag icon={<CirclePause size={12} aria-hidden />}>
        Paused
      </Tag>
    )
  if (s.consecutiveFailures > 0)
    return (
      <Tag tone="danger" icon={<CircleAlert size={12} aria-hidden />}>
        Failing · {s.consecutiveFailures} {s.consecutiveFailures === 1 ? 'attempt' : 'attempts'}
      </Tag>
    )
  if (s.pendingCount > 0)
    return (
      <Tag tone="info" icon={<Clock size={12} aria-hidden />}>
        Catching up
      </Tag>
    )
  return (
    <Tag tone="success" icon={<CircleCheck size={12} aria-hidden />}>
      Up to date
    </Tag>
  )
}
