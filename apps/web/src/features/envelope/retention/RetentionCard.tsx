import type { Envelope, EnvelopeRetention, LegalHold, PurgedFile } from '@quillsign/core'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarClock, Clock, FileX2, Gavel, Infinity as InfinityIcon, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { isApiClientError } from '../../../lib/api'
import { useFeature, useSession } from '../../../lib/session'
import { Card, ConfirmDialog, formatDate, HashText, Notice, PlanBadge, plural, Skeleton, Switch, useToast } from '../../../ui'
import { placeLegalHold, releaseLegalHold } from '../api'
import { Facts, type Fact } from '../details/Facts'
import { auditKey, holdsKey, retentionKey, useLegalHolds } from '../queries'
import { actorName as personLabel } from '@quillsign/core/audit-text'

// Retention + legal hold for one envelope (task #161 detail half, decision commercial:retention).
// Community: plan retention window and purge state. ee: legal hold (owner/admin, legal_hold entitlement;
// release works without it so a downgraded workspace can still lift a hold).

type Tone = 'neutral' | 'accent' | 'warning' | 'success'

function windowText(r: EnvelopeRetention): string {
  const who = r.source === 'policy' ? 'workspace policy' : 'plan'
  return r.retentionDays == null ? `Kept indefinitely (${who})` : `${plural(r.retentionDays, 'day')} after it finishes (${who})`
}

function summary(r: EnvelopeRetention): { Icon: LucideIcon; tone: Tone; title: string; body: string } {
  switch (r.state) {
    case 'not_finished':
      return {
        Icon: Clock,
        tone: 'neutral',
        title: 'Starts when the envelope finishes',
        body:
          r.retentionDays == null
            ? 'Files are then kept until someone deletes them.'
            : `Files are then kept for ${plural(r.retentionDays, 'day')} (${r.source === 'policy' ? 'workspace policy' : 'plan'}) and deleted automatically.`,
      }
    case 'retained':
      return {
        Icon: InfinityIcon,
        tone: 'success',
        title: 'Kept indefinitely',
        body: r.source === 'policy' ? 'Your workspace policy keeps these files with no end date.' : 'Your plan keeps these files with no end date.',
      }
    case 'scheduled':
      return {
        Icon: CalendarClock,
        tone: 'neutral',
        title: `Files kept until ${formatDate(r.purgeAfter)}`,
        body: 'Then the files are deleted automatically. Their fingerprints and the audit trail are kept.',
      }
    case 'held':
      return {
        Icon: Gavel,
        tone: 'accent',
        title: 'On legal hold',
        body: 'Nobody can delete these files, and they are not purged, until the hold is released.',
      }
    case 'purged':
      return {
        Icon: FileX2,
        tone: 'warning',
        title: `Files removed on ${formatDate(r.purgedAt)}`,
        body: 'Deleted under the retention policy. Their SHA-256 fingerprints and the audit trail are kept, so copies can still be verified.',
      }
  }
}

/** Has this moment already passed? (module scope: reading the clock is not render logic.) */
const isPast = (iso: string | null) => iso != null && new Date(iso).getTime() <= Date.now()

const KIND_LABEL: Record<PurgedFile['kind'], string> = {
  original: 'Original',
  completed: 'Completed PDF',
  certificate: 'Certificate',
  signature: 'Signature image',
}

function purgedFacts(files: PurgedFile[]): Fact[] {
  const main = files.filter((f) => f.kind !== 'signature')
  const sigs = files.filter((f) => f.kind === 'signature').length
  const facts: Fact[] = main.map((f) => ({
    label: f.kind === 'original' && f.filename ? `${KIND_LABEL[f.kind]} · ${f.filename}` : KIND_LABEL[f.kind],
    value: <HashText value={f.sha256} head={12} tail={8} what={`SHA-256 of the removed ${KIND_LABEL[f.kind].toLowerCase()}`} />,
  }))
  if (sigs) facts.push({ label: 'Signature images', value: `${plural(sigs, 'file')} removed` })
  return facts
}

function HoldHistory({ holds }: { holds: LegalHold[] }) {
  const past = holds.filter((h) => h.releasedAt)
  if (!past.length) return null
  return (
    <details className="qsd-history">
      <summary>Hold history ({past.length})</summary>
      <ol>
        {past.map((h) => (
          <li key={h.id}>
            <span>
              Placed {formatDate(h.placedAt)} by {personLabel(h.placedBy.label)}: “{h.reason}”
            </span>
            <span>
              Released {formatDate(h.releasedAt)}
              {h.releasedBy ? ` by ${personLabel(h.releasedBy.label)}` : ''}
              {h.releaseReason ? `: “${h.releaseReason}”` : ''}
            </span>
          </li>
        ))}
      </ol>
    </details>
  )
}

export function RetentionCard({ envelope, retention, loading }: { envelope: Envelope; retention: EnvelopeRetention | undefined; loading: boolean }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { session } = useSession()
  const legalHold = useFeature('legal_hold')
  const [dialog, setDialog] = useState<'place' | 'release' | null>(null)
  const role = session?.workspaces.find((w) => w.id === session.activeWorkspaceId)?.role
  const canManage = role === 'owner' || role === 'admin'
  const holds = useLegalHolds(envelope.id, !!retention && (canManage || retention.legalHold != null))

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: retentionKey(envelope.id) })
    void queryClient.invalidateQueries({ queryKey: holdsKey(envelope.id) })
    void queryClient.invalidateQueries({ queryKey: auditKey(envelope.id) })
  }

  if (!retention) {
    return (
      <Card title="Retention" className="qsd-rail-card">
        {loading ? <Skeleton height={64} /> : <p className="qsx-hint">Retention details aren’t available right now.</p>}
      </Card>
    )
  }

  const s = summary(retention)
  const hold = retention.legalHold
  const held = hold != null
  const facts: Fact[] = []
  if (retention.state === 'scheduled' || retention.state === 'held') facts.push({ label: 'Retention', value: windowText(retention) })
  if (retention.state === 'scheduled' && retention.warnedAt) facts.push({ label: 'Sender notified', value: formatDate(retention.warnedAt) })
  if (held) {
    facts.push({
      label: 'Hold reason',
      value: `“${hold.reason}”`,
      hint: `Placed ${formatDate(hold.placedAt)} by ${personLabel(hold.placedBy.label)}`,
    })
  }
  if (retention.state === 'purged') facts.push(...purgedFacts(retention.purgedFiles))

  // Hold control: owners/admins only; not on purged files (409 invalid_state). Placing needs legal_hold.
  const showSwitch = canManage && (retention.state !== 'purged' || held)
  const locked = !legalHold.enabled && !legalHold.isLoading && !held

  return (
    <Card title="Retention" className="qsd-rail-card">
      <div className={`qsd-state is-${s.tone}`}>
        <span className="qsd-state-icon" aria-hidden>
          <s.Icon size={16} />
        </span>
        <div>
          <p className="qsd-state-title">{s.title}</p>
          <p className="qsd-state-body">{s.body}</p>
        </div>
      </div>

      {facts.length > 0 && <Facts items={facts} />}

      {showSwitch && (
        <div className="qsd-hold">
          <Switch
            checked={held}
            disabled={locked || legalHold.isLoading}
            onCheckedChange={(on) => setDialog(on ? 'place' : 'release')}
            label={
              <span className="qsd-hold-label">
                Legal hold
                {locked && <PlanBadge plan={legalHold.unlockPlan} />}
              </span>
            }
            description={
              locked
                ? `Available on ${legalHold.unlockPlan}. Blocks deletion and automatic purge until released.`
                : held
                  ? 'Turn off to release the hold.'
                  : 'Blocks deletion and automatic purge until released.'
            }
          />
        </div>
      )}
      {holds.data && <HoldHistory holds={holds.data.items} />}

      <ConfirmDialog
        open={dialog === 'place'}
        tone="primary"
        title="Place a legal hold?"
        body={`“${envelope.title}” can’t be deleted or purged while the hold is active. The hold and its reason are recorded in the audit trail.`}
        confirmLabel="Place hold"
        reason={{ label: 'Reason', placeholder: 'e.g. Litigation hold, matter 2027-014', required: true, maxLength: 500 }}
        onCancel={() => setDialog(null)}
        onConfirm={async (reason) => {
          try {
            await placeLegalHold(envelope.id, reason)
          } catch (err) {
            if (isApiClientError(err, 'conflict')) refresh()
            throw new Error(
              isApiClientError(err, 'feature_locked')
                ? `Legal hold is available on ${legalHold.unlockPlan}.`
                : isApiClientError(err, 'invalid_state')
                  ? 'The files were already removed, so there is nothing left to hold.'
                  : isApiClientError(err, 'conflict')
                    ? 'This envelope is already on legal hold.'
                    : err instanceof Error
                      ? err.message
                      : 'Couldn’t place the hold.',
            )
          }
          setDialog(null)
          toast({ message: 'Legal hold placed', tone: 'success' })
          refresh()
        }}
      />
      <ConfirmDialog
        open={dialog === 'release'}
        tone="danger"
        title="Release the legal hold?"
        body={
          isPast(retention.purgeAfter)
            ? 'The retention period has already passed, so the files may be deleted at the next retention run.'
            : 'The normal retention period applies again from now on.'
        }
        confirmLabel="Release hold"
        reason={{ label: 'Reason (optional)', placeholder: 'e.g. Matter closed', maxLength: 500 }}
        onCancel={() => setDialog(null)}
        onConfirm={async (reason) => {
          try {
            await releaseLegalHold(envelope.id, reason || undefined)
          } catch (err) {
            throw new Error(err instanceof Error && err.message ? err.message : 'Couldn’t release the hold.')
          }
          setDialog(null)
          toast({ message: 'Legal hold released', tone: 'success' })
          refresh()
        }}
      />
      {holds.isError && isApiClientError(holds.error) && holds.error.status >= 500 && <Notice tone="error">Couldn’t load the hold history.</Notice>}
    </Card>
  )
}
