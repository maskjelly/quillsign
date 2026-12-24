import { useEffect, useState } from 'react'
import type { WebhookEndpoint, WebhookEventType } from '@quillsign/core'
import { WEBHOOK_EVENT_TYPES, WEBHOOK_LIMITS } from '@quillsign/core/api/webhooks'
import { createWebhookRequestSchema, updateWebhookRequestSchema } from '@quillsign/core/api/schemas'
import { isApiClientError } from '../../../lib/api'
import { Button, Checkbox, Modal, Notice, Switch, TextField } from '../../../ui'
import { createWebhook, updateWebhook } from './api'
import { EVENT_INFO } from './events'

interface Props {
  open: boolean
  /** Edit this endpoint; create when undefined. */
  endpoint?: WebhookEndpoint
  onClose: () => void
  /** Created: the one-time secret comes along. */
  onSaved: (endpoint: WebhookEndpoint, secret?: string) => void
}

type Errors = Partial<Record<'url' | 'description' | 'events' | 'form', string>>

/** Create / edit an endpoint, validated with the shared request schemas. */
export function EndpointForm({ open, endpoint, onClose, onSaved }: Props) {
  const [url, setUrl] = useState('')
  const [description, setDescription] = useState('')
  const [events, setEvents] = useState<WebhookEventType[]>([])
  const [enabled, setEnabled] = useState(true)
  const [errors, setErrors] = useState<Errors>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setUrl(endpoint?.url ?? '')
    setDescription(endpoint?.description ?? '')
    setEvents(endpoint?.events ?? ['envelope.completed'])
    setEnabled(endpoint?.enabled ?? true)
    setErrors({})
  }, [open, endpoint])

  const toggle = (e: WebhookEventType, on: boolean) => setEvents((cur) => (on ? [...cur, e] : cur.filter((x) => x !== e)))
  const all = events.length === WEBHOOK_EVENT_TYPES.length

  const submit = async () => {
    const body = { url: url.trim(), description: description.trim() || null, events: WEBHOOK_EVENT_TYPES.filter((e) => events.includes(e)), enabled }
    const parsed = (endpoint ? updateWebhookRequestSchema : createWebhookRequestSchema).safeParse(body)
    if (!parsed.success) {
      const next: Errors = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form') as keyof Errors
        next[key] ??= issue.message
      }
      setErrors(next)
      return
    }
    setBusy(true)
    setErrors({})
    try {
      if (endpoint) onSaved(await updateWebhook(endpoint.id, body))
      else {
        const res = await createWebhook(body)
        onSaved(res.endpoint, res.secret)
      }
    } catch (err) {
      if (isApiClientError(err, 'validation_failed') && Array.isArray(err.details)) {
        const next: Errors = {}
        for (const d of err.details as { path?: string; message?: string }[]) {
          const key = (String(d.path ?? 'form').split('.')[0] || 'form') as keyof Errors
          next[key] ??= d.message
        }
        setErrors(Object.keys(next).length ? next : { form: err.message })
      } else if (isApiClientError(err, 'feature_locked')) setErrors({ form: 'Webhooks are part of a paid plan. See Billing & plan.' })
      else setErrors({ form: isApiClientError(err) ? err.message : 'Couldn’t save the endpoint. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="md"
      title={endpoint ? 'Edit endpoint' : 'Add endpoint'}
      description={endpoint ? undefined : 'Quillsign POSTs a signed JSON event to this URL whenever something you subscribe to happens.'}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {endpoint ? 'Save changes' : 'Add endpoint'}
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
        {errors.form && <Notice tone="error">{errors.form}</Notice>}
        <TextField
          label="Endpoint URL"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://example.com/webhooks/quillsign"
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          error={errors.url}
          hint={errors.url ? undefined : 'Use HTTPS. Redirects aren’t followed; respond with any 2xx within 10 seconds.'}
          maxLength={WEBHOOK_LIMITS.urlMax}
          className="qs-set-mono-input"
        />
        <TextField
          label="Description"
          placeholder="e.g. Sync completed contracts to the CRM"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={errors.description}
          maxLength={WEBHOOK_LIMITS.descriptionMax}
        />
        <fieldset className="qs-set-events">
          <legend>
            <span>Events to send</span>
            <button type="button" className="qs-set-linkbtn" onClick={() => setEvents(all ? [] : [...WEBHOOK_EVENT_TYPES])}>
              {all ? 'Clear all' : 'Select all'}
            </button>
          </legend>
          <div className="qs-set-events__grid">
            {WEBHOOK_EVENT_TYPES.map((e) => (
              <Checkbox
                key={e}
                checked={events.includes(e)}
                onChange={(ev) => toggle(e, ev.target.checked)}
                label={
                  <span className="qs-set-event">
                    <code>{e}</code>
                  </span>
                }
                description={EVENT_INFO[e].description}
              />
            ))}
          </div>
          {errors.events && (
            <p className="qs-set-error" role="alert">
              {errors.events}
            </p>
          )}
        </fieldset>
        <Switch checked={enabled} onCheckedChange={setEnabled} label="Enabled" description="Disabled endpoints keep their settings but receive nothing." />
      </form>
    </Modal>
  )
}
