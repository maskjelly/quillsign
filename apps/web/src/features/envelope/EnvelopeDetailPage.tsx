import type { AuditTrail, Envelope, Recipient } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { Ban, ChevronDown, Download, FileDown, FileText, PenLine, Pencil, Trash } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { editEnvelopePath } from '../../app/routes'
import { DocumentPreview } from '../../components/pdf/DocumentPreview'
import { recipientInitials } from '../../components/pdf/recipients'
import { certificatePdfUrl, completedPdfUrl, documentFileUrl, getSignLink, isApiClientError } from '../../lib/api'
import { CorrectDialog, DeleteDraftDialog, RemindDialog, VoidDialog } from './actions/dialogs'
import { AuditTimeline, RecentActivity } from './audit/AuditTimeline'
import { actionFromQuery } from './eligibility'
import { EvidenceCard } from './audit/EvidenceCard'
import { Breadcrumb, Button, Card, formatDateTime as dateTime, LinkButton, Menu, Notice, plural, Skeleton, StatusBadge, useToast, type MenuItem } from '../../ui'
import { shortDate } from './kit'
import { auditKey, envelopeKey, useAuditTrail, useEnvelope } from './queries'
import { RecipientsCard } from './RecipientsCard'
import './detail.css'

const NO_ACTION_COPY = {
  remind: 'No one is waiting to sign, so there’s no one to remind.',
  correct: 'No recipient can be corrected: everyone has signed, declined, or the envelope isn’t out for signature.',
  void: 'Only envelopes that are out for signature can be voided.',
} as const

type DialogState = { kind: 'remind' | 'correct'; recipient: Recipient } | { kind: 'void' } | { kind: 'delete' } | null

/** /envelopes/:id — status, recipients, document preview, activity and audit trail (DESIGN.md §5.10, §5.11). */
export default function EnvelopeDetailPage() {
  const { id = '' } = useParams()
  const query = useEnvelope(id)

  if (query.isPending) return <DetailSkeleton />
  if (query.isError) {
    const missing = isApiClientError(query.error) && query.error.status === 404
    return (
      <main className="qsd-page">
        <Crumbs title={missing ? 'Not found' : 'Envelope'} />
        <Notice tone="error" title={missing ? 'We couldn’t find that envelope' : 'Couldn’t load the envelope'}>
          {missing ? 'It may have been deleted, or it belongs to a workspace you’re not in.' : query.error.message}
        </Notice>
      </main>
    )
  }
  return <EnvelopeDetail envelope={query.data} />
}

function Crumbs({ title }: { title: string }) {
  return <Breadcrumb items={[{ label: 'Envelopes', to: '/dashboard' }, { label: title }]} />
}

function headerMeta(env: Envelope): string {
  switch (env.status) {
    case 'draft':
      return `Draft · created ${shortDate(env.createdAt)}`
    case 'sent':
      return [env.sentAt && `Sent ${shortDate(env.sentAt)}`, env.expiresAt && `Expires ${shortDate(env.expiresAt)}`].filter(Boolean).join(' · ')
    case 'completed':
      return [env.sentAt && `Sent ${shortDate(env.sentAt)}`, env.completedAt && `Completed ${shortDate(env.completedAt)}`].filter(Boolean).join(' · ')
    case 'declined':
      return env.declinedAt ? `Declined ${shortDate(env.declinedAt)}` : 'Declined'
    case 'voided':
      return env.voidedAt ? `Voided ${shortDate(env.voidedAt)}` : 'Voided'
    case 'expired':
      return env.expiredAt ? `Expired ${shortDate(env.expiredAt)}` : 'Expired'
  }
}

function EnvelopeDetail({ envelope: env }: { envelope: Envelope }) {
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const flash = (location.state as { flash?: string } | null)?.flash ?? null
  const { toast } = useToast()
  const say = (message: string) => toast({ message, tone: 'success' })
  // ?action=remind|correct|void opens the matching dialog once (dashboard row menus link here).
  const [queryAction] = useState(() => actionFromQuery(env, location.search))
  const [dialog, setDialog] = useState<DialogState>(() => (queryAction && queryAction.kind !== 'none' ? queryAction : null))
  const [signing, setSigning] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)
  const isDraft = env.status === 'draft'
  const audit = useAuditTrail(env.id, !isDraft)
  const [showTrail, setShowTrail] = useState(env.status === 'completed')
  // Reading the original of a sent envelope is audited as a download (ARCHITECTURE §11),
  // so the page preview only loads when asked for until the server offers an unaudited preview.
  const [showPages, setShowPages] = useState(env.status === 'draft')

  // Show the "Sent to N people" flash once, not again on reload or back.
  useEffect(() => {
    if (!flash) return
    toast({ message: flash, tone: 'success' })
    navigate(location.pathname, { replace: true, state: null })
  }, [flash, navigate, location.pathname, toast])

  // Drop ?action= once handled so reload/back doesn't reopen it; say why when nothing could open.
  const actionHandled = useRef(false)
  useEffect(() => {
    if (!queryAction || actionHandled.current) return
    actionHandled.current = true
    if (queryAction.kind === 'none') toast({ message: NO_ACTION_COPY[queryAction.action], tone: 'info' })
    navigate(location.pathname, { replace: true, state: location.state })
  }, [queryAction, navigate, location.pathname, location.state, toast])

  const refresh = (next?: Envelope) => {
    if (next) queryClient.setQueryData(envelopeKey(env.id), next)
    void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
    void queryClient.invalidateQueries({ queryKey: auditKey(env.id) })
  }

  const signNow = async () => {
    setSigning(true)
    setSignError(null)
    try {
      const { url } = await getSignLink(env.id)
      window.location.assign(url)
    } catch (err) {
      setSignError(isApiClientError(err, 'not_your_turn') ? 'It isn’t your turn to sign yet.' : err instanceof Error ? err.message : 'Couldn’t open the signing page.')
      setSigning(false)
    }
  }

  const exportTrail = (trail: AuditTrail) => {
    const blob = new Blob([JSON.stringify(trail, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${env.title.replace(/[^\w\- ]+/g, '').trim() || 'envelope'} - audit trail.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }

  const originals: MenuItem[] = env.documents.map((d) => ({
    label: env.documents.length > 1 ? `Download ${d.filename}` : 'Download original',
    icon: <FileDown size={15} aria-hidden />,
    href: documentFileUrl(env.id, d.id),
    download: true,
  }))
  const more: MenuItem[] =
    env.status === 'sent'
      ? [...originals, { label: 'Void envelope…', icon: <Ban size={15} aria-hidden />, tone: 'danger', onSelect: () => setDialog({ kind: 'void' }) }]
      : env.status === 'completed'
        ? originals
        : isDraft
          ? [{ label: 'Delete draft…', icon: <Trash size={15} aria-hidden />, tone: 'danger', onSelect: () => setDialog({ kind: 'delete' }) }]
          : originals

  const previewRecipients = env.recipients.map((r) => ({ id: r.id, colorIndex: r.colorIndex, initials: recipientInitials(r.name, r.email) }))
  const signatureImage = (f: { signatureId: string | null }) => env.signatures.find((s) => s.id === f.signatureId)?.imageDataUrl
  const decliner = env.recipients.find((r) => r.status === 'declined')

  return (
    <main className="qsd-page">
      <Crumbs title={env.title} />

      <header className="qsd-header">
        <div className="qsd-title-block">
          <h1>{env.title}</h1>
          <div className="qsd-title-meta">
            <StatusBadge status={env.status} actionRequired={env.actionRequired} />
            <span>{headerMeta(env)}</span>
          </div>
        </div>
        <div className="qsd-actions">
          {isDraft && (
            <LinkButton variant="primary" to={editEnvelopePath(env.id)} leadingIcon={<Pencil size={16} aria-hidden />}>
              Continue editing
            </LinkButton>
          )}
          {env.status === 'sent' && env.actionRequired && (
            <Button variant="primary" loading={signing} leadingIcon={<PenLine size={16} aria-hidden />} onClick={() => void signNow()}>
              Sign now
            </Button>
          )}
          {env.status === 'completed' && (
            <>
              <LinkButton variant="primary" href={completedPdfUrl(env.id)} download leadingIcon={<Download size={16} aria-hidden />}>
                Download completed PDF
              </LinkButton>
              <LinkButton href={certificatePdfUrl(env.id)} download leadingIcon={<FileText size={16} aria-hidden />}>
                Certificate only
              </LinkButton>
            </>
          )}
          {more.length > 0 && (
            <Menu
              label="More actions"
              items={more}
              trigger={
                <>
                  More
                  <ChevronDown size={15} aria-hidden />
                </>
              }
            />
          )}
        </div>
      </header>

      {signError && <Notice tone="error" onDismiss={() => setSignError(null)}>{signError}</Notice>}
      {env.status === 'voided' && (
        <Notice tone="info" title={`Voided${env.voidedAt ? ` on ${dateTime(env.voidedAt)}` : ''}`}>
          {env.voidReason ? `Reason: ${env.voidReason}` : 'Nobody can sign it anymore.'}
        </Notice>
      )}
      {env.status === 'declined' && (
        <Notice tone="error" title={`${decliner?.name ?? 'A signer'} declined to sign${env.declinedAt ? ` on ${dateTime(env.declinedAt)}` : ''}`}>
          {decliner?.declineReason ? `Their reason: “${decliner.declineReason}”` : 'The envelope is closed. You can send a new one if needed.'}
        </Notice>
      )}
      {env.status === 'expired' && (
        <Notice tone="warning" title={`Expired${env.expiredAt ? ` on ${dateTime(env.expiredAt)}` : ''}`}>
          Not everyone signed in time, so the links stopped working.
        </Notice>
      )}
      {isDraft && <Notice tone="info">This envelope hasn’t been sent yet. Continue editing to add recipients and fields, then send it.</Notice>}
      {audit.data && !audit.data.chain.valid && (
        <Notice tone="error" title="The audit trail failed its integrity check">
          Event #{audit.data.chain.brokenAtSeq} doesn’t match the hash chain. Contact your Quillsign administrator.
        </Notice>
      )}

      <div className="qsd-grid">
        <div className="qsd-main">
          <RecipientsCard envelope={env} onRemind={(r) => setDialog({ kind: 'remind', recipient: r })} onCorrect={(r) => setDialog({ kind: 'correct', recipient: r })} />

          {!isDraft && (
            <Card
              className="qsd-activity"
              title={showTrail ? 'Audit trail' : 'Activity'}
              description={showTrail ? 'Every event is hash-chained to the one before it, so any change would show.' : undefined}
              actions={
                audit.data && showTrail ? (
                  <Button variant="link" size="sm" onClick={() => exportTrail(audit.data)}>
                    Export audit trail (JSON)
                  </Button>
                ) : undefined
              }
            >
              <div>
                {audit.isPending && <Skeleton height={120} />}
                {audit.isError && <Notice tone="error">Couldn’t load the audit trail. {audit.error.message}</Notice>}
                {audit.data &&
                  (showTrail ? (
                    <AuditTimeline events={audit.data.events} envelope={env} />
                  ) : (
                    <>
                      <RecentActivity events={audit.data.events} envelope={env} />
                      {audit.data.events.length > 0 && (
                        <Button variant="link" size="sm" className="qsd-trail-link" onClick={() => setShowTrail(true)}>
                          View full audit trail
                        </Button>
                      )}
                    </>
                  ))}
              </div>
            </Card>
          )}
        </div>

        <aside className="qsd-side">
          {env.status === 'completed' && <EvidenceCard envelope={env} trail={audit.data} />}
          <Card
            className="qsd-preview"
            title={env.documents.length > 1 ? 'Documents' : 'Document'}
            actions={
              env.documents[0] && env.status !== 'completed' && env.documents.length === 1 ? (
                <a className="qsd-link" href={documentFileUrl(env.id, env.documents[0].id)} download>
                  Original
                </a>
              ) : undefined
            }
          >
            <div className="qsd-preview-body">
              {env.documents.length && !showPages ? (
                <div className="qsd-preview-off">
                  <ul>
                    {env.documents.map((d) => (
                      <li key={d.id}>
                        <span>{d.filename}</span>
                        <span className="qsx-hint">{plural(d.pageCount, 'page')}</span>
                      </li>
                    ))}
                  </ul>
                  <Button size="sm" onClick={() => setShowPages(true)}>
                    Show pages
                  </Button>
                  <p className="qsx-hint">Opening the pages is recorded in the audit trail as a download.</p>
                </div>
              ) : env.documents.length ? (
                <DocumentPreview
                  documents={env.documents}
                  fields={env.fields}
                  recipients={previewRecipients}
                  fileUrl={(docId) => documentFileUrl(env.id, docId)}
                  width={252}
                  maxPagesPerDocument={3}
                  values={{ signatureImage }}
                />
              ) : (
                <p className="qsx-hint">No documents yet.</p>
              )}
            </div>
          </Card>
        </aside>
      </div>

      {dialog?.kind === 'remind' && (
        <RemindDialog
          envelope={env}
          recipient={dialog.recipient}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null)
            say(text)
            refresh()
          }}
        />
      )}
      {dialog?.kind === 'correct' && (
        <CorrectDialog
          envelope={env}
          recipient={dialog.recipient}
          onClose={() => setDialog(null)}
          onDone={(next, text) => {
            setDialog(null)
            say(text)
            refresh(next)
          }}
        />
      )}
      {dialog?.kind === 'void' && (
        <VoidDialog
          envelope={env}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null)
            say('Envelope voided')
            refresh(next)
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteDraftDialog
          envelope={env}
          onClose={() => setDialog(null)}
          onDone={() => {
            queryClient.removeQueries({ queryKey: envelopeKey(env.id) })
            void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
            navigate('/dashboard', { replace: true })
          }}
        />
      )}
    </main>
  )
}

function DetailSkeleton() {
  return (
    <main className="qsd-page" aria-busy="true" aria-label="Loading envelope">
      <Skeleton width={160} />
      <Skeleton width="50%" height={36} />
      <div className="qsd-grid">
        <Skeleton height={220} radius={10} />
        <Skeleton height={320} radius={10} />
      </div>
    </main>
  )
}
