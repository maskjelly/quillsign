import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Globe, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button, FeatureGate, IconButton, Notice, RoleNote, Skeleton, TextField, useEntitlements, useToast } from '../community'
import { CopyField, errorText, fieldErrors, SaveFooter, SettingsCard, useActiveWorkspace } from '../shared'
import { checkOrigin, embeddedKey, getEmbeddedSettings, putEmbeddedSettings, type EmbeddedSettings } from './api'

/** Settings > Embedded signing (task #160 settings half). Registered by embedded.section.tsx. */
export function EmbeddedSection() {
  const { isAdmin } = useActiveWorkspace()
  const { data: ent } = useEntitlements()
  const q = useQuery({ queryKey: embeddedKey, queryFn: getEmbeddedSettings })
  const empty: EmbeddedSettings = { allowedOrigins: [], maxAllowedOrigins: 20 }
  return (
    <FeatureGate
      feature="embedded_signing"
      title="Embedded signing"
      description="Show the signing page inside your product in an iframe, start sessions from your server with an API key, and get events back with postMessage."
    >
      {q.isPending ? (
        <Skeleton height={240} radius={8} />
      ) : q.isError ? (
        <Notice tone="error" title="Couldn’t load embedded signing settings">
          {errorText(q.error)}
        </Notice>
      ) : (
        <OriginsCard settings={q.data ?? empty} canEdit={isAdmin && !!ent?.features.embedded_signing} isAdmin={isAdmin} />
      )}
      <HowItWorksCard />
    </FeatureGate>
  )
}

function OriginsCard({ settings, canEdit, isAdmin }: { settings: EmbeddedSettings; canEdit: boolean; isAdmin: boolean }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const initial = settings.allowedOrigins
  const [list, setList] = useState<string[]>(initial)
  const [input, setInput] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)
  useEffect(() => setList(initial), [initial])
  const save = useMutation({
    mutationFn: () => putEmbeddedSettings(list),
    onSuccess: (next) => {
      client.setQueryData(embeddedKey, next)
      toast({ tone: 'success', message: 'Allowed origins saved.' })
    },
  })
  const serverErrors = fieldErrors(save.error)
  const dirty = useMemo(() => list.length !== initial.length || list.some((o, i) => o !== initial[i]), [list, initial])
  const full = list.length >= settings.maxAllowedOrigins

  const add = (e: { preventDefault: () => void }) => {
    e.preventDefault()
    const r = checkOrigin(input)
    if (!r.ok) return setInputError(r.message)
    if (list.includes(r.origin)) return setInputError(`${r.origin} is already on the list.`)
    setList((l) => [...l, r.origin])
    setInput('')
    setInputError(null)
  }

  return (
    <SettingsCard
      id="embedded-origins"
      title="Allowed origins"
      description="Websites that may show Quillsign signing pages in an iframe. Every other site is blocked by the browser."
      onSubmit={() => save.mutate()}
      footer={
        canEdit ? (
          <SaveFooter
            dirty={dirty}
            saving={save.isPending}
            onDiscard={() => {
              setList(initial)
              save.reset()
            }}
            note={
              <span className="qse-tabular">
                {list.length} of {settings.maxAllowedOrigins} origins
              </span>
            }
          />
        ) : undefined
      }
    >
      {list.length === 0 ? (
        <div className="qse-origins-empty">
          <Globe size={16} aria-hidden />
          <span>No origins yet. Embedded signing pages can’t be shown in any site until you add one.</span>
        </div>
      ) : (
        <ul className="qse-origins" aria-label="Allowed origins">
          {list.map((o, i) => (
            <li key={o} className="qse-origin">
              <div className="qse-origin__text">
                <code>{o}</code>
                {o.includes('*') && <span className="qse-origin__note">and its subdomains</span>}
                {o.startsWith('http://') && <span className="qse-origin__note">development only</span>}
                {serverErrors[`allowedOrigins.${i}`] && <span className="qse-origin__error">{serverErrors[`allowedOrigins.${i}`]}</span>}
              </div>
              {canEdit && (
                <IconButton label={`Remove ${o}`} onClick={() => setList((l) => l.filter((x) => x !== o))}>
                  <Trash2 size={16} aria-hidden />
                </IconButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        // Nested in the card's form: a real <form> here would be invalid HTML, so Enter is handled on the field.
        <div className="qse-inline-form">
          <TextField
            label="Add an origin"
            hideLabel
            placeholder="https://app.example.com"
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              setInputError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add(e)
            }}
            error={inputError ?? undefined}
            hint={!inputError ? 'https://host, or https://*.example.com for every subdomain. http://localhost works outside production.' : undefined}
            disabled={full}
            spellCheck={false}
            autoComplete="off"
            fieldClassName="qse-grow"
            className="qse-mono-input"
          />
          <Button type="button" variant="secondary" onClick={add} disabled={full || !input.trim()}>
            Add origin
          </Button>
        </div>
      )}
      {!isAdmin && <RoleNote>Only workspace owners and admins can change allowed origins.</RoleNote>}
      {save.isError && Object.keys(serverErrors).length === 0 && <Notice tone="error">{errorText(save.error)}</Notice>}
    </SettingsCard>
  )
}

function HowItWorksCard() {
  const origin = typeof window === 'undefined' ? 'https://quillsign.example' : window.location.origin
  const curl = `curl -X POST "${origin}/api/ee/embedded/envelopes/$ENV/recipients/$RCP/sessions" \\
  -H "Authorization: Bearer $QUILLSIGN_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"frameOrigin": "https://app.example.com"}'`
  const listener = `const QUILLSIGN = '${origin}'
window.addEventListener('message', (event) => {
  const msg = event.data
  if (event.origin !== QUILLSIGN || msg?.source !== 'quillsign') return
  if (msg.event === 'signed') confirmOnServer(msg.envelopeId)
})`
  return (
    <SettingsCard
      id="embedded-how"
      title="Start a signing session"
      description="From your server, with an API key. The response has a url to put in an iframe; it must be opened within 5 minutes and stays valid for an hour."
    >
      <ol className="qse-steps">
        <li>
          <span className="qse-steps__title">Create a session for the signer</span>
          <CopyField value={curl} what="curl command" multiline className="qse-code" />
        </li>
        <li>
          <span className="qse-steps__title">Show the returned url in an iframe, then listen for the outcome</span>
          <CopyField value={listener} what="listener code" multiline className="qse-code" />
        </li>
      </ol>
      <p className="qse-help">
        Signers in embedded mode never get a signing link by email. Confirm the result on your server through the API or webhooks.{' '}
        <a className="qse-inline-link" href="/api/docs" target="_blank" rel="noreferrer">
          API reference
        </a>
      </p>
    </SettingsCard>
  )
}
