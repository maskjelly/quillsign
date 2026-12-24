import type { SendProblem, Template, TemplateRole } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, KeyRound, Lock, Pencil, Send, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { editEnvelopePath, editTemplatePath, envelopePath, ROUTES } from '../../app/routes'
import { isApiClientError } from '../../lib/api'
import { entitlementsKey } from '../../lib/session'
import { Breadcrumb, Button, Card, LinkButton, Notice, plural, RecipientAvatar, Skeleton, TextField, Textarea } from '../../ui'
import { isValidEmail } from '../composer/model'
import { createEnvelopeFromTemplate } from './api'
import { useTemplate } from './queries'
import './templates.css'

interface Person {
  name: string
  email: string
  /** null = no access code. */
  accessCode: string | null
}

const SEND_COPY: Record<SendProblem['code'], string> = {
  no_documents: 'The template has no documents. Edit the template to add one.',
  no_signers: 'The template has no signer role. Edit the template to add one.',
  signer_without_signature_field: 'A signer role has no signature field. Edit the template to place one.',
  field_out_of_bounds: 'A field sits outside its page. Edit the template to move it back.',
  too_many_pages: 'This template has more pages than your plan allows per envelope.',
  too_many_signers: 'This template has more signers than your plan allows per envelope.',
  email_not_verified: 'Verify your email address before sending. Check your inbox for the link.',
}

/** /templates/:id/use — assign a real person to each role, then review in the composer or send. */
export default function UseTemplatePage() {
  const { id = '' } = useParams()
  const query = useTemplate(id)

  if (query.isPending)
    return (
      <div className="qs-page qst-use" aria-busy="true">
        <Skeleton width={280} height={32} />
        <Skeleton height={220} radius={8} />
      </div>
    )
  if (query.isError) {
    const missing = isApiClientError(query.error) && query.error.status === 404
    return (
      <div className="qs-page qst-use">
        <Notice tone="error" title={missing ? 'We couldn’t find that template' : 'Couldn’t load the template'}>
          {missing ? 'It may have been deleted.' : query.error.message} <Link to={ROUTES.templates}>Back to templates</Link>
        </Notice>
      </div>
    )
  }
  return <UseTemplateForm key={query.data.id} template={query.data} />
}

function UseTemplateForm({ template: t }: { template: Template }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const roles = [...t.roles].sort((a, b) => a.routingOrder - b.routingOrder)
  const [people, setPeople] = useState<Record<string, Person>>(() => Object.fromEntries(roles.map((r) => [r.id, { name: '', email: '', accessCode: null }])))
  const [title, setTitle] = useState(t.title)
  const [subject, setSubject] = useState(t.subject ?? '')
  const [message, setMessage] = useState(t.message ?? '')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null)
  const [error, setError] = useState<{ title: string; items?: string[] } | null>(null)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})

  const set = (roleId: string, p: Partial<Person>) => {
    setPeople((all) => ({ ...all, [roleId]: { ...all[roleId]!, ...p } }))
    setServerErrors((e) => {
      const next = { ...e }
      delete next[roleId]
      return next
    })
  }

  const fieldErrors = (r: TemplateRole) => {
    const p = people[r.id]!
    return {
      name: touched && !p.name.trim() ? 'Add a name' : undefined,
      email: serverErrors[r.id] ?? (touched && !isValidEmail(p.email) ? (p.email.trim() ? 'That email doesn’t look right' : 'Add an email address') : undefined),
      code: touched && p.accessCode !== null && p.accessCode.length < 4 ? 'Use at least 4 characters.' : undefined,
    }
  }
  const ready = t.documents.length > 0 && roles.length > 0
  const valid = roles.every((r) => {
    const e = fieldErrors(r)
    const p = people[r.id]!
    return p.name.trim() && isValidEmail(p.email) && !e.code && !(p.accessCode !== null && p.accessCode.length < 4)
  })

  const submit = async (send: boolean) => {
    setTouched(true)
    setError(null)
    if (!valid) {
      setError({ title: 'Fill in a name and email for every role.' })
      return
    }
    setBusy(send ? 'send' : 'draft')
    try {
      const env = await createEnvelopeFromTemplate(t.id, {
        recipients: roles.map((r) => {
          const p = people[r.id]!
          return { roleId: r.id, name: p.name.trim(), email: p.email.trim(), ...(p.accessCode ? { accessCode: p.accessCode } : {}) }
        }),
        title: title.trim() || t.title,
        subject: subject.trim() || null,
        message: message.trim() || null,
        send,
      })
      void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
      void queryClient.invalidateQueries({ queryKey: entitlementsKey })
      if (send) {
        const n = env.recipients.filter((r) => r.role === 'signer').length
        navigate(envelopePath(env.id), { state: { flash: `Sent to ${plural(n, 'person', 'people')}` } })
      } else navigate(`${editEnvelopePath(env.id)}?step=review`)
    } catch (err) {
      setBusy(null)
      if (!isApiClientError(err)) {
        setError({ title: 'Couldn’t create the envelope. Try again.' })
        return
      }
      if (err.code === 'quota_exceeded') {
        setError({ title: 'You’ve reached your plan’s envelope limit for this month.', items: ['Nothing was created. See plans to send more.'] })
        return
      }
      if (err.code === 'send_blocked' && Array.isArray(err.details)) {
        setError({ title: 'This template can’t be sent yet. Nothing was created.', items: (err.details as SendProblem[]).map((p) => SEND_COPY[p.code] ?? err.message) })
        return
      }
      if (err.code === 'validation_failed' && Array.isArray(err.details)) {
        const issues = err.details as { path: string; message: string }[]
        const perRole: Record<string, string> = {}
        const general: string[] = []
        for (const i of issues) {
          const m = /^recipients\.(\d+)\.(email|name|accessCode)$/.exec(i.path)
          const role = m ? roles[Number(m[1])] : undefined
          if (role) perRole[role.id] = i.message
          else general.push(i.message)
        }
        setServerErrors(perRole)
        setError({ title: general[0] ?? 'Check the highlighted details.', items: general.slice(1) })
        return
      }
      setError({ title: err.message })
    }
  }

  return (
    <div className="qs-page qst-use">
      <Breadcrumb items={[{ label: 'Templates', to: ROUTES.templates }, { label: t.title }]} />
      <header className="qs-page__head qst-use-head">
        <div>
          <h1 className="qs-page__title">Use “{t.title}”</h1>
          <p className="qs-page__lede">
            {plural(t.documents.length, 'document')} · {plural(t.pageCount, 'page')} · {plural(t.fields.length, 'field')}. Choose who fills each role.
          </p>
        </div>
        <LinkButton variant="subtle" to={editTemplatePath(t.id)} leadingIcon={<Pencil size={16} aria-hidden />}>
          Edit template
        </LinkButton>
      </header>

      {!ready && (
        <Notice tone="warning" title="This template isn’t finished" action={<LinkButton size="sm" to={editTemplatePath(t.id)}>Finish template</LinkButton>}>
          Add at least one document and one role before using it.
        </Notice>
      )}

      <Card title="People" description="Each role becomes a recipient. They get the fields placed for their role.">
        <ol className="qst-people">
          {roles.map((r) => {
            const p = people[r.id]!
            const e = fieldErrors(r)
            return (
              <li key={r.id} className="qst-person">
                <div className="qst-person-role">
                  <RecipientAvatar name={r.name} colorIndex={r.colorIndex} size={32} decorative dashed={r.role === 'cc'} />
                  <div>
                    <strong>{r.name}</strong>
                    <span>
                      {r.role === 'cc' ? 'Gets a copy' : 'Signs'}
                      {roles.some((x) => x.routingOrder !== 1) && ` · order ${r.routingOrder}`}
                    </span>
                  </div>
                </div>
                <TextField
                  label={`${r.name}: name`}
                  hideLabel
                  placeholder="Full name"
                  autoComplete="off"
                  maxLength={200}
                  value={p.name}
                  error={e.name}
                  onChange={(ev) => set(r.id, { name: ev.target.value })}
                />
                <TextField
                  label={`${r.name}: email`}
                  hideLabel
                  type="email"
                  placeholder="Email address"
                  autoComplete="off"
                  maxLength={320}
                  value={p.email}
                  error={e.email}
                  onChange={(ev) => set(r.id, { email: ev.target.value })}
                />
                {p.accessCode === null ? (
                  r.role === 'signer' && (
                    <Button size="sm" variant="subtle" className="qst-code-toggle" leadingIcon={<KeyRound size={14} aria-hidden />} onClick={() => set(r.id, { accessCode: '' })}>
                      Access code
                    </Button>
                  )
                ) : (
                  <div className="qst-code">
                    <TextField
                      label={`Access code for ${r.name}`}
                      hideLabel
                      leadingIcon={<Lock size={14} aria-hidden />}
                      placeholder="Access code"
                      maxLength={32}
                      autoFocus
                      value={p.accessCode}
                      error={e.code}
                      hint={e.code ? undefined : 'Share it with them yourself, not by email.'}
                      onChange={(ev) => set(r.id, { accessCode: ev.target.value })}
                    />
                    <Button size="sm" variant="subtle" aria-label={`Remove access code for ${r.name}`} onClick={() => set(r.id, { accessCode: null })}>
                      <X size={14} aria-hidden />
                    </Button>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      </Card>

      <Card title="Envelope" description="Defaults come from the template; changes here apply to this envelope only.">
        <div className="qst-message">
          <TextField label="Title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          <TextField label="Subject" value={subject} maxLength={200} placeholder={`Please sign: ${title || t.title}`} onChange={(e) => setSubject(e.target.value)} />
          <Textarea label="Message" value={message} rows={3} maxLength={2000} placeholder="Add a note for everyone (optional)" onChange={(e) => setMessage(e.target.value)} />
        </div>
      </Card>

      {error && (
        <Notice tone="error" title={error.title} onDismiss={() => setError(null)}>
          {error.items && error.items.length > 0 && (
            <ul className="qst-error-list">
              {error.items.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </Notice>
      )}

      <div className="qst-use-actions">
        <Button variant="secondary" size="lg" disabled={!ready || busy === 'send'} loading={busy === 'draft'} trailingIcon={<ArrowRight size={16} aria-hidden />} onClick={() => void submit(false)}>
          Review before sending
        </Button>
        <Button variant="primary" size="lg" disabled={!ready || busy === 'draft'} loading={busy === 'send'} leadingIcon={<Send size={16} aria-hidden />} onClick={() => void submit(true)}>
          Send now
        </Button>
      </div>
    </div>
  )
}
