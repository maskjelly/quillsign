import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, Clock, Globe, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button, ConfirmDialog, EmptyState, formatDate, IconButton, Notice, TextField, useToast } from '../community'
import { CopyField, errorText, SettingsCard, Tag, useActiveWorkspace } from '../shared'
import { addSsoDomain, removeSsoDomain, ssoKey, verifySsoDomain, type SsoConnectionResponse, type SsoDomainView } from './api'

/** Email domains of the connection, proven with a DNS TXT record (decision commercial:sso-domains). */
export function DomainsCard({ data }: { data: SsoConnectionResponse }) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [domain, setDomain] = useState('')
  const add = useMutation({
    mutationFn: (d: string) => addSsoDomain(d),
    onSuccess: (next) => {
      client.setQueryData(ssoKey, next)
      setDomain('')
    },
  })
  const domains = data.connection?.domains ?? []
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const d = domain.trim().toLowerCase()
    if (d) add.mutate(d)
  }
  const onSaved = (next: SsoConnectionResponse, message: string) => {
    client.setQueryData(ssoKey, next)
    toast({ tone: 'success', message })
  }

  return (
    <SettingsCard
      id="sso-domains"
      title="Domains"
      description="Single sign-on applies to email addresses at the domains you verify. Verification proves your organization controls the domain."
      flush
    >
      {!data.connection ? (
        <EmptyState icon={<Globe size={24} aria-hidden />} title="Connect your identity provider first" description="Once the provider is saved you can add the email domains it signs in." className="qse-empty" />
      ) : (
        <>
          <form className="qse-inline-form" onSubmit={submit} noValidate>
            <TextField
              label="Add a domain"
              hideLabel
              placeholder="example.com"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              error={add.isError ? errorText(add.error) : undefined}
              autoComplete="off"
              spellCheck={false}
              fieldClassName="qse-grow"
            />
            <Button type="submit" variant="secondary" loading={add.isPending} disabled={!domain.trim()}>
              Add domain
            </Button>
          </form>
          {domains.length === 0 ? (
            <p className="qse-list-empty">No domains yet. Add the domain of your work email addresses, for example the part after @ in you@example.com.</p>
          ) : (
            <ul className="qse-domains">
              {domains.map((d) => (
                <DomainRow key={d.domain} domain={d} onSaved={onSaved} />
              ))}
            </ul>
          )}
        </>
      )}
    </SettingsCard>
  )
}

function DomainRow({ domain: d, onSaved }: { domain: SsoDomainView; onSaved: (next: SsoConnectionResponse, message: string) => void }) {
  const { isInstanceAdmin } = useActiveWorkspace()
  const [confirm, setConfirm] = useState(false)
  const verify = useMutation({
    mutationFn: (method: 'dns' | 'instance_admin') => verifySsoDomain(d.domain, method),
    onSuccess: (next) => onSaved(next, `${d.domain} is verified.`),
  })
  const remove = useMutation({
    mutationFn: () => removeSsoDomain(d.domain),
    onSuccess: (next) => {
      setConfirm(false)
      onSaved(next, `${d.domain} removed.`)
    },
  })
  return (
    <li className="qse-domain">
      <div className="qse-domain__head">
        <span className="qse-domain__name">{d.domain}</span>
        {d.verified ? (
          <Tag tone="success" icon={<CircleCheck size={14} aria-hidden />}>
            Verified
          </Tag>
        ) : (
          <Tag tone="warning" icon={<Clock size={14} aria-hidden />}>
            Pending verification
          </Tag>
        )}
        <span className="qse-domain__meta">{d.verified && d.verifiedAt ? `Verified ${formatDate(d.verifiedAt)}` : ''}</span>
        <IconButton label={`Remove ${d.domain}`} onClick={() => setConfirm(true)}>
          <Trash2 size={16} aria-hidden />
        </IconButton>
      </div>
      {!d.verified && (
        <div className="qse-domain__verify">
          <p className="qse-help">
            Add this <strong>TXT record</strong> at your DNS provider, then select Verify. DNS changes can take a few minutes to an hour to appear.
          </p>
          <div className="qse-dns">
            <div className="qse-dns__type">
              <span className="qse-copy__label">Type</span>
              <code>TXT</code>
            </div>
            <CopyField label="Name / host" value={d.txtRecord.name} what="record name" />
            <CopyField label="Value" value={d.txtRecord.value} what="record value" />
          </div>
          {verify.isError && <Notice tone="error">{errorText(verify.error)}</Notice>}
          <div className="qse-actions">
            <Button variant="primary" size="sm" loading={verify.isPending && verify.variables === 'dns'} onClick={() => verify.mutate('dns')}>
              Verify
            </Button>
            {isInstanceAdmin && (
              <Button variant="subtle" size="sm" loading={verify.isPending && verify.variables === 'instance_admin'} onClick={() => verify.mutate('instance_admin')}>
                Verify as instance administrator
              </Button>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        title={`Remove ${d.domain}?`}
        body="People with this email domain stop signing in with single sign-on. You can add it again later, but it needs verifying again."
        confirmLabel="Remove domain"
        onConfirm={() => remove.mutateAsync()}
        onCancel={() => setConfirm(false)}
      />
    </li>
  )
}
