import type { CreateOrgAuditSinkRequest, OrgAuditSink, OrgAuditSinkFormat, OrgAuditSinkKind, UpdateOrgAuditSinkRequest } from '@quillsign/core'
import { useState } from 'react'
import { Button, Modal, Notice, Radio, SegmentedControl, Select, Textarea, TextField } from '../community'
import { errorText, fieldErrors } from '../shared'

interface Draft {
  kind: OrgAuditSinkKind
  name: string
  url: string
  format: OrgAuditSinkFormat
  authHeaderName: string
  authHeaderValue: string
  host: string
  port: string
  caCert: string
  startFrom: 'now' | 'beginning'
}

function draftFrom(sink: OrgAuditSink | null): Draft {
  return {
    kind: sink?.kind ?? 'https',
    name: sink?.name ?? '',
    url: sink?.url ?? '',
    format: sink?.format ?? 'json',
    authHeaderName: sink?.authHeaderName ?? '',
    authHeaderValue: '',
    host: sink?.host ?? '',
    port: String(sink?.port ?? 6514),
    caCert: '',
    startFrom: 'now',
  }
}

export interface SinkDialogProps {
  /** null = add a destination. */
  sink: OrgAuditSink | null
  onClose: () => void
  onCreate: (body: CreateOrgAuditSinkRequest) => Promise<unknown>
  onUpdate: (id: string, body: UpdateOrgAuditSinkRequest) => Promise<unknown>
}

/** Add or edit a SIEM destination (HTTPS collector or syslog over TLS). */
export function SinkDialog({ sink, onClose, onCreate, onUpdate }: SinkDialogProps) {
  const [d, setD] = useState(() => draftFrom(sink))
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }))
  const errors = fieldErrors(error)
  const editing = !!sink
  const https = d.kind === 'https'
  // The server drops a stored header value when the URL changes (task #214); prompt for it again.
  const urlChanged = !!sink?.hasAuthHeaderValue && d.url.trim() !== (sink.url ?? '')
  const storedValueKept = !!sink?.hasAuthHeaderValue && !urlChanged

  const body = (): CreateOrgAuditSinkRequest => {
    const port = Number.parseInt(d.port, 10)
    const common = { name: d.name.trim() }
    if (https) {
      const headerName = d.authHeaderName.trim()
      return {
        ...common,
        kind: 'https',
        url: d.url.trim(),
        format: d.format,
        authHeaderName: headerName || null,
        // On edit an empty value keeps the stored one; clearing the name removes both.
        ...(d.authHeaderValue ? { authHeaderValue: d.authHeaderValue } : !headerName ? { authHeaderValue: null } : {}),
      }
    }
    return { ...common, kind: 'syslog', host: d.host.trim(), port: Number.isFinite(port) ? port : 6514, ...(d.caCert.trim() ? { caCert: d.caCert } : {}) }
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      if (sink) {
        const { kind: _kind, ...patch } = body()
        await onUpdate(sink.id, patch)
      } else {
        await onCreate({ ...body(), startFrom: d.startFrom })
      }
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const otherError = !!error && Object.keys(errors).length === 0
  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      size="md"
      title={editing ? `Edit ${sink.name}` : 'Add a SIEM destination'}
      description="Quillsign streams every new audit event to this destination in order, retrying until it’s delivered."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} disabled={!d.name.trim() || (https ? !d.url.trim() : !d.host.trim())}>
            {editing ? 'Save changes' : 'Add destination'}
          </Button>
        </>
      }
    >
      <form
        className="qse-fields"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {!editing && (
          <div className="qse-field">
            <span className="qse-field__label" id="sink-kind-label">
              Delivery
            </span>
            <SegmentedControl
              label="Delivery"
              value={d.kind}
              onChange={(v) => set('kind', v)}
              options={[
                { value: 'https', label: 'HTTPS endpoint' },
                { value: 'syslog', label: 'Syslog over TLS' },
              ]}
            />
          </div>
        )}
        <TextField label="Name" placeholder={https ? 'Splunk HEC' : 'Security syslog'} value={d.name} onChange={(e) => set('name', e.target.value)} error={errors.name} maxLength={80} autoFocus />
        {https ? (
          <>
            <TextField
              label="Endpoint URL"
              type="url"
              placeholder="https://siem.example.com/collector"
              value={d.url}
              onChange={(e) => set('url', e.target.value)}
              error={errors.url}
              hint="HTTPS only. Each batch is signed with a secret you’ll see once."
              spellCheck={false}
            />
            <Select
              label="Payload format"
              value={d.format}
              onChange={(e) => set('format', e.target.value as OrgAuditSinkFormat)}
              options={[
                { value: 'json', label: 'JSON batch: { source, sinkId, deliveryId, sentAt, events }' },
                { value: 'ndjson', label: 'NDJSON: one event per line' },
              ]}
              error={errors.format}
            />
            <div className="qse-grid-2">
              <TextField
                label={<>Auth header <span className="qse-optional">(optional)</span></>}
                placeholder="Authorization"
                value={d.authHeaderName}
                onChange={(e) => set('authHeaderName', e.target.value)}
                error={errors.authHeaderName}
                spellCheck={false}
                className="qse-mono-input"
              />
              <TextField
                label="Header value"
                type="password"
                revealable
                placeholder={storedValueKept ? '••••••••  stored' : 'Splunk 1a2b…'}
                value={d.authHeaderValue}
                onChange={(e) => set('authHeaderValue', e.target.value)}
                error={errors.authHeaderValue}
                disabled={!d.authHeaderName.trim()}
                hint={
                  storedValueKept
                    ? 'Leave blank to keep the stored value.'
                    : urlChanged
                      ? 'The URL changed, so the stored value will be cleared. Enter it again to keep sending it.'
                      : 'Write-only: never shown again.'
                }
                autoComplete="off"
              />
            </div>
          </>
        ) : (
          <>
            <div className="qse-grid-host">
              <TextField label="Host" placeholder="logs.example.com" value={d.host} onChange={(e) => set('host', e.target.value)} error={errors.host} spellCheck={false} />
              <TextField label="Port" inputMode="numeric" value={d.port} onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))} error={errors.port} className="qse-tabular" />
            </div>
            <Textarea
              label={<>CA certificate <span className="qse-optional">(optional)</span></>}
              placeholder="-----BEGIN CERTIFICATE-----"
              rows={4}
              value={d.caCert}
              onChange={(e) => set('caCert', e.target.value)}
              error={errors.caCert}
              hint={sink?.hasCaCert ? 'A private CA is stored. Paste a new PEM bundle to replace it.' : 'Only for collectors with a certificate from a private CA. RFC 5425 TLS, RFC 5424 messages.'}
              className="qse-mono-input"
              spellCheck={false}
            />
          </>
        )}
        {!editing && (
          <fieldset className="qse-radios">
            <legend>Start with</legend>
            <Radio name="sink-start" label="New events only" description="Events recorded from now on." checked={d.startFrom === 'now'} onChange={() => set('startFrom', 'now')} />
            <Radio name="sink-start" label="The whole log" description="Sends every stored event first, oldest to newest, then new ones." checked={d.startFrom === 'beginning'} onChange={() => set('startFrom', 'beginning')} />
          </fieldset>
        )}
        {otherError && <Notice tone="error">{errorText(error)}</Notice>}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
