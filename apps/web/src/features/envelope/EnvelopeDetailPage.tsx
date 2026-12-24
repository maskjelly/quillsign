import type { Envelope, Recipient } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { Ban, ChevronDown, Download, FileDown, FileText, LayoutTemplate, PenLine, Pencil, Trash } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { editEnvelopePath } from '../../app/routes'
import { certificatePdfUrl, completedPdfUrl, documentFileUrl, isApiClientError } from '../../lib/api'
import { useSignNow } from '../dashboard/signNow'
import { SignNowNotice } from '../dashboard/SignNowNotice'
import {
  Breadcrumb, Button, Card, formatDate, formatDateTime as dateTime, HashText, LinkButton, Menu, Notice, Skeleton, StatusBadge, useToast,
  type MenuItem,
} from '../../ui'
import { CorrectDialog, DeleteDraftDialog, RemindDialog, VoidDialog } from './actions/dialogs'
import { downloadFile, purgedAtOf } from './api'
import { AuditTimeline } from './audit/AuditTimeline'
import { chainProblem, chainStatus } from './audit/chain'
import { EvidenceCard } from './audit/EvidenceCard'
import { DetailsCard } from './details/DetailsCard'
import { DocumentsCard } from './DocumentsCard'
import { actionFromQuery } from './eligibility'
import { shortDate } from './kit'
import { auditKey, envelopeKey, remindersKey, retentionKey, useAuditTrail, useEnvelope, useReminderSchedule, useRetention, useSmsVerification } from './queries'
import { RecipientsCard } from './RecipientsCard'
import { ReminderSettingsDialog } from './reminders/ReminderSettingsDialog'
import { RetentionCard } from './retention/RetentionCard'
import { SaveAsTemplateDialog } from '../templates/SaveAsTemplateDialog'
import './detail.css'

const NO_ACTION_COPY = {
  remind: 'No one is waiting to sign, so there’s no one to remind.',
  correct: 'No recipient can be corrected: everyone has signed, declined, or the envelope isn’t out for signature.',
  void: 'Only envelopes that are out for signature can be voided.',
} as const

type DialogState = { kind: 'remind' | 'correct'; recipient: Recipient } | { kind: 'void' } | { kind: 'delete' } | { kind: 'reminders' } | null

/** /envelopes/:id — object page (DESIGN.md §1.4.6, §5.10, §5.11): header, main column, Details rail. */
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

/** The primary fact next to the id: when it went out, finished or expires. */
function headerFacts(env: Envelope): string[] {
  switch (env.status) {
    case 'draft':
      return [`Created ${shortDate(env.createdAt)}`]
    case 'sent':
      return [env.sentAt && `Sent ${shortDate(env.sentAt)}`, env.expiresAt && `Expires ${shortDate(env.expiresAt)}`].filter((s): s is string => !!s)
    case 'completed':
      return [env.sentAt && `Sent ${shortDate(env.sentAt)}`, env.completedAt && `Completed ${shortDate(env.completedAt)}`].filter((s): s is string => !!s)
    case 'declined':
      return [env.declinedAt ? `Declined ${shortDate(env.declinedAt)}` : 'Declined']
    case 'voided':
      return [env.voidedAt ? `Voided ${shortDate(env.voidedAt)}` : 'Voided']
    case 'expired':
      return [env.expiredAt ? `Expired ${shortDate(env.expiredAt)}` : 'Expired']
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
  const [savingTemplate, setSavingTemplate] = useState(false)
  const { signNow: openSigning, signingId, problem: signProblem, dismiss: dismissSignProblem } = useSignNow()
  const signing = signingId === env.id
  const [downloading, setDownloading] = useState<string | null>(null)
  const isDraft = env.status === 'draft'
  const audit = useAuditTrail(env.id, !isDraft)
  const retention = useRetention(env.id, !isDraft)
  const reminders = useReminderSchedule(env.id, env.status === 'sent')
  const sms = useSmsVerification(env.id, env.status === 'sent')
  const problemDoc = env.completionProblem?.documentId ? env.documents.find((d) => d.id === env.completionProblem?.documentId) : undefined
  const purgedAt = retention.data?.state === 'purged' ? (retention.data.purgedAt ?? '') : null
  const chain = audit.data ? chainStatus(audit.data) : null
  const problem = chain ? chainProblem(chain) : null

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

  /** Every download goes through fetch so a 410 document_purged becomes a clear message, not a JSON file. */
  const download = async (url: string, filename: string) => {
    setDownloading(url)
    try {
      await downloadFile(url, filename)
      void queryClient.invalidateQueries({ queryKey: auditKey(env.id) })
    } catch (err) {
      const at = purgedAtOf(err)
      if (at != null) {
        toast({ message: `This file was removed${at ? ` on ${formatDate(at)}` : ''} under the retention policy.`, tone: 'error' })
        void queryClient.invalidateQueries({ queryKey: retentionKey(env.id) })
      } else {
        toast({ message: err instanceof Error ? err.message : 'Couldn’t download the file.', tone: 'error' })
      }
    } finally {
      setDownloading(null)
    }
  }

  // #156: explains 403s (unverified email, viewer, ...) with a next step; shared with the dashboard.
  const signNow = () => openSigning(env.id)

  const exportTrail = () => {
    if (!audit.data) return
    const blob = new Blob([JSON.stringify(audit.data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${env.title.replace(/[^\w\- ]+/g, '').trim() || 'envelope'} - audit trail.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }

  const safeTitle = env.title.replace(/[^\w\- ]+/g, '').trim() || 'envelope'
  const originals: MenuItem[] =
    purgedAt != null
      ? []
      : env.documents.map((d) => ({
          label: env.documents.length > 1 ? `Download ${d.filename}` : 'Download original',
          icon: <FileDown size={15} aria-hidden />,
          onSelect: () => void download(documentFileUrl(env.id, d.id), d.filename),
        }))
  const more: MenuItem[] =
    env.status === 'sent'
      ? [...originals, { label: 'Void envelope…', icon: <Ban size={15} aria-hidden />, tone: 'danger', onSelect: () => setDialog({ kind: 'void' }) }]
      : isDraft
        ? [{ label: 'Delete draft…', icon: <Trash size={15} aria-hidden />, tone: 'danger', onSelect: () => setDialog({ kind: 'delete' }) }]
        : originals

  const decliner = env.recipients.find((r) => r.status === 'declined')
  const completedFiles = env.status === 'completed' && purgedAt == null

  return (
    <main className="qsd-page">
      <Crumbs title={env.title} />

      <header className="qsd-header">
        <div className="qsd-title-block">
          <div className="qsd-title-row">
            <h1>{env.title}</h1>
            <StatusBadge status={env.status} actionRequired={env.actionRequired} />
          </div>
          <div className="qsd-title-meta">
            <HashText value={env.id} head={10} tail={6} what="envelope ID" className="qsd-id" />
            <span className="qsd-meta-facts">{headerFacts(env).join(' · ')}</span>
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
          {completedFiles && (
            <>
              <Button
                variant="primary"
                loading={downloading === completedPdfUrl(env.id)}
                leadingIcon={<Download size={16} aria-hidden />}
                onClick={() => void download(completedPdfUrl(env.id), `${safeTitle} - signed.pdf`)}
              >
                Download completed PDF
              </Button>
              <Button
                loading={downloading === certificatePdfUrl(env.id)}
                leadingIcon={<FileText size={16} aria-hidden />}
                onClick={() => void download(certificatePdfUrl(env.id), `${safeTitle} - certificate.pdf`)}
              >
                Certificate only
              </Button>
            </>
          )}
          {more.length > 0 && (
            <Menu
              label="More actions"
              items={[{ label: 'Save as template…', icon: <LayoutTemplate size={15} aria-hidden />, onSelect: () => setSavingTemplate(true) }, ...more]}
              align="end"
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

      {env.completionProblem && (
        <Notice
          tone="error"
          title={COMPLETION_TITLE[env.completionProblem.reason]}
          action={
            env.completionProblem.reason === 'unrenderable' && env.status === 'sent' ? (
              <Button size="sm" variant="danger" leadingIcon={<Ban size={14} aria-hidden />} onClick={() => setDialog({ kind: 'void' })}>
                Void envelope
              </Button>
            ) : undefined
          }
        >
          {env.completionProblem.message}
          {problemDoc && <> Document: <strong>{problemDoc.filename}</strong>.</>}
        </Notice>
      )}
      {signProblem && <SignNowNotice problem={signProblem} onDismiss={dismissSignProblem} onRetry={() => void signNow()} />}
      {purgedAt != null && (
        <Notice
          tone="warning"
          title={`Files removed${purgedAt ? ` on ${formatDate(purgedAt)}` : ''}`}
          action={
            <Link className="qsd-link" to="/verify">
              Verify a copy
            </Link>
          }
        >
          The documents{env.status === 'completed' ? ', completed PDF and certificate' : ''} were deleted under your workspace’s retention policy. Their
          fingerprints and the audit trail are kept, so a copy can still be checked.
        </Notice>
      )}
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
      {problem && (
        <Notice tone="error" title="The audit trail failed its integrity check">
          {problem} Contact your Quillsign administrator.
        </Notice>
      )}

      <div className="qsd-grid">
        <div className="qsd-main">
          <DocumentsCard envelope={env} purgedAt={isDraft || env.status === 'sent' || !retention.isPending ? purgedAt : undefined} onDownload={(url, name) => void download(url, name)} />

          <RecipientsCard
            envelope={env}
            reminders={reminders.data?.recipients}
            sms={sms.data?.items}
            onRemind={(r) => setDialog({ kind: 'remind', recipient: r })}
            onCorrect={(r) => setDialog({ kind: 'correct', recipient: r })}
          />

          {!isDraft && (
            <Card
              className="qsd-events"
              title="Events"
              description="Newest first. Every event is hash-chained to the one before it, so any change would show."
              actions={
                audit.data ? (
                  <Button variant="link" size="sm" onClick={exportTrail}>
                    Export JSON
                  </Button>
                ) : undefined
              }
            >
              {audit.isPending && <Skeleton height={160} />}
              {audit.isError && <Notice tone="error">Couldn’t load the events. {audit.error.message}</Notice>}
              {audit.data && <AuditTimeline events={audit.data.events} envelope={env} />}
            </Card>
          )}
        </div>

        <aside className="qsd-side" aria-label="Envelope details">
          <DetailsCard
            envelope={env}
            reminders={reminders.data}
            remindersLoading={reminders.isPending && env.status === 'sent'}
            onEditReminders={reminders.data ? () => setDialog({ kind: 'reminders' }) : undefined}
          />
          {!isDraft && <RetentionCard envelope={env} retention={retention.data} loading={retention.isPending} />}
          {!isDraft && <EvidenceCard envelope={env} trail={audit.data} trailLoading={audit.isPending} />}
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
            void queryClient.invalidateQueries({ queryKey: remindersKey(env.id) })
          }}
        />
      )}
      {dialog?.kind === 'correct' && (
        <CorrectDialog
          envelope={env}
          recipient={dialog.recipient}
          sms={sms.data?.items.find((s) => s.recipientId === dialog.recipient.id)}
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
      {dialog?.kind === 'reminders' && reminders.data && (
        <ReminderSettingsDialog
          envelopeId={env.id}
          settings={reminders.data.settings}
          onClose={() => setDialog(null)}
          onSaved={(next) => {
            queryClient.setQueryData(remindersKey(env.id), next)
            setDialog(null)
            say(next.settings.enabled ? 'Reminder schedule saved' : 'Automatic reminders turned off')
          }}
        />
      )}
      <SaveAsTemplateDialog envelope={env} open={savingTemplate} onClose={() => setSavingTemplate(false)} />
    </main>
  )
}

/** Why the signed envelope could not be finalized (task #200, CompletionProblem). */
const COMPLETION_TITLE: Record<'unrenderable' | 'integrity' | 'gave_up', string> = {
  unrenderable: 'This envelope can’t be completed',
  integrity: 'Completion is paused: a stored file failed its integrity check',
  gave_up: 'Completion failed after several tries',
}

function DetailSkeleton() {
  return (
    <main className="qsd-page" aria-busy="true" aria-label="Loading envelope">
      <Skeleton width={160} />
      <Skeleton width="45%" height={32} />
      <Skeleton width="30%" height={16} />
      <div className="qsd-grid">
        <div className="qsd-main">
          <Skeleton height={120} radius={8} />
          <Skeleton height={220} radius={8} />
        </div>
        <div className="qsd-side">
          <Skeleton height={260} radius={8} />
        </div>
      </div>
    </main>
  )
}
