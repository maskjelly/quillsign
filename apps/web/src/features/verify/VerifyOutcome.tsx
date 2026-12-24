import type { IsoDateTime, VerifyResult } from '@quillsign/core'
import { CircleAlert, CircleCheck, FileCheck2, Info, ShieldAlert, ShieldCheck, ShieldQuestion, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CopyableId, cx, formatDate, formatDateTime, formatDateTimeUtc, HashText, KeyValueList, plural, StatusBadge, type KeyValueItem } from '../../ui'
import { formatBytes } from './hashFile'
import type { CheckedFile, SealState, VerifyState } from './types'

// Result of a verification, laid out like a statement (DESIGN.md §1.4, §5.12): outcome line + badge,
// a meta strip, then Details (key/value) and Events (newest first).

const STATUS_TEXT: Record<string, string> = {
  draft: 'not sent yet',
  sent: 'still waiting for signatures',
  completed: 'completed',
  declined: 'declined by a signer',
  voided: 'voided by the sender',
  expired: 'expired before everyone signed',
}

type Tone = 'success' | 'info' | 'warning'

const MATCH: Record<VerifyResult['match'], { badge: string; kind: string; tone: Tone; Icon: LucideIcon }> = {
  completed: { badge: 'Verified', kind: 'Completed PDF', tone: 'success', Icon: CircleCheck },
  certificate: { badge: 'Verified', kind: 'Certificate of completion', tone: 'success', Icon: CircleCheck },
  original: { badge: 'Original', kind: 'Original, as sent for signature', tone: 'info', Icon: Info },
  none: { badge: 'No match', kind: 'None', tone: 'warning', Icon: CircleAlert },
}

/**
 * Optional evidence summary (task #167, backend). Read defensively: the page renders without it and picks it
 * up once POST /api/verify returns it.
 */
interface EvidenceSummary {
  sentAt?: IsoDateTime | null
  signers?: { total: number; signed: number }
  auditEvents?: number
  chainValid?: boolean
}

function summaryOf(result: VerifyResult): EvidenceSummary | null {
  const s = (result as { summary?: unknown }).summary
  return s && typeof s === 'object' ? (s as EvidenceSummary) : null
}

export type VerdictField = 'neutral' | 'blue' | 'green' | 'orange'

/** Colour of the field behind the panel: the seal verdict wins when it says something definite. */
export function verdictField(state: VerifyState, seal: SealState): VerdictField {
  if (state.step !== 'done') return state.step === 'failed' ? 'orange' : 'neutral'
  if (seal.status === 'done' && seal.result.verdict === 'sealed_modified') return 'orange'
  if (seal.status === 'done' && seal.result.verdict === 'sealed_intact') return 'green'
  return state.result.match === 'none' ? 'orange' : state.result.match === 'original' ? 'blue' : 'green'
}

export interface VerifyOutcomeProps {
  file: CheckedFile
  sha256: string
  result: VerifyResult
  checkedAt: string
  /** PAdES seal check, run alongside the hash lookup. */
  seal: SealState
  /** Footer actions ("Check another file"). */
  actions?: ReactNode
}

export function VerifyOutcome({ file, sha256, result, checkedAt, seal, actions }: VerifyOutcomeProps) {
  const m = MATCH[result.match]
  const summary = result.match === 'none' ? null : summaryOf(result)

  const meta: { label: string; value: ReactNode }[] = [
    { label: 'Checked', value: <span className="qs-tabular">{formatDateTime(checkedAt)}</span> },
    { label: 'Matched', value: m.kind },
  ]
  if (result.match !== 'none') meta.push({ label: 'Envelope status', value: <StatusBadge status={result.status} size="sm" /> })

  return (
    <section className={cx('qs-verify-card qs-verify-report', `is-${m.tone}`)} aria-labelledby="verify-outcome-title">
      <header className="qs-verify-outcome" role="status">
        <div className="qs-verify-band">
          <p className="qs-verify-overline">Verification result</p>
          <span className={cx('qs-verify-badge', `qs-verify-badge--${m.tone}`)}>
            <m.Icon size={14} strokeWidth={1.75} aria-hidden />
            {m.badge}
          </span>
        </div>
        <div className="qs-verify-outcome__line">
          <h2 id="verify-outcome-title">
            <Verdict result={result} part="title" />
          </h2>
        </div>
        <p className="qs-verify-outcome__text">
          <Verdict result={result} part="text" />
        </p>
        <dl className="qs-verify-meta-strip">
          {meta.map((x) => (
            <div key={x.label}>
              <dt>{x.label}</dt>
              <dd>{x.value}</dd>
            </div>
          ))}
        </dl>
      </header>

      <section className="qs-verify-section" aria-labelledby="verify-details-title">
        <h3 id="verify-details-title">Details</h3>
        <KeyValueList className="qs-verify-kv" items={detailItems(file, sha256, result, summary, seal)} />
      </section>

      {result.match !== 'none' && (
        <section className="qs-verify-section" aria-labelledby="verify-events-title">
          <h3 id="verify-events-title">Events</h3>
          <Events result={result} summary={summary} checkedAt={checkedAt} />
        </section>
      )}

      {actions && (
        <footer className="qs-verify-report__foot">
          <span>
            <FileCheck2 size={14} aria-hidden />
            Hashed in your browser. Only the fingerprint and the seal’s signature data were sent.
          </span>
          {actions}
        </footer>
      )}
    </section>
  )
}

function detailItems(file: CheckedFile, sha256: string, result: VerifyResult, summary: EvidenceSummary | null, seal: SealState): KeyValueItem[] {
  const items: KeyValueItem[] = []
  if (result.match !== 'none') {
    items.push(
      { label: 'Envelope', value: <span className="qs-verify-strong">{result.title}</span> },
      { label: 'Envelope ID', value: <HashText value={result.envelopeId} head={12} tail={8} what="envelope ID" /> },
    )
    if (result.completedAt)
      items.push({
        label: 'Completed at',
        value: (
          <span className="qs-verify-value">
            <span className="qs-tabular">{formatDateTime(result.completedAt)}</span>
            <span className="qs-verify-meta qs-verify-mono">{formatDateTimeUtc(result.completedAt)}</span>
          </span>
        ),
      })
    if (summary?.signers)
      items.push({
        label: 'Signers',
        value: (
          <span className="qs-tabular">
            {summary.signers.signed === summary.signers.total
              ? `${plural(summary.signers.total, 'signer')}, all signed`
              : `${summary.signers.signed} of ${plural(summary.signers.total, 'signer')} signed`}
          </span>
        ),
      })
  }
  items.push(
    {
      label: 'File checked',
      value: (
        <span className="qs-verify-value">
          <span className="qs-verify-strong">{file.name}</span>
          <span className="qs-verify-meta qs-tabular">{formatBytes(file.size)}</span>
        </span>
      ),
    },
    {
      label: 'SHA-256',
      value: <HashText className="qs-verify-fullhash" value={sha256} head={32} tail={32} what="SHA-256 fingerprint" />,
    },
  )
  items.push({ label: 'PDF seal', value: <SealRow seal={seal} /> })
  if (result.match !== 'none' && result.filesPurgedAt)
    items.push({
      label: 'Stored files',
      value: (
        <span className="qs-verify-value">
          <span>
            {result.status === 'completed' ? 'Signed; files' : 'Files'} removed on{' '}
            <span className="qs-tabular">{formatDate(result.filesPurgedAt)}</span> per retention policy
          </span>
          <span className="qs-verify-meta">The fingerprint, envelope record and audit trail are kept, so the file still verifies.</span>
        </span>
      ),
    })
  items.push({ label: 'Records of', value: <span className="qs-verify-mono">{window.location.host}</span> })
  return items
}

interface EventRow {
  at: string | null
  title: ReactNode
  tone: 'accent' | 'success' | 'neutral'
}

function Events({ result, summary, checkedAt }: { result: Exclude<VerifyResult, { match: 'none' }>; summary: EvidenceSummary | null; checkedAt: string }) {
  const rows: EventRow[] = [{ at: checkedAt, title: 'Fingerprint checked on this page', tone: 'accent' }]
  if (result.filesPurgedAt) rows.push({ at: result.filesPurgedAt, title: 'Stored files removed per retention policy', tone: 'neutral' })
  if (result.completedAt) rows.push({ at: result.completedAt, title: completedTitle(summary), tone: 'success' })
  if (summary?.sentAt)
    rows.push({
      at: summary.sentAt,
      title: summary.signers ? `Sent for signature to ${plural(summary.signers.total, 'signer')}` : 'Sent for signature',
      tone: 'neutral',
    })
  return (
    <>
      <ol className="qs-verify-events">
        {rows.map((r, i) => (
          <li key={i} className={`is-${r.tone}`}>
            <span className="qs-verify-events__dot" aria-hidden />
            <span className="qs-verify-events__title">{r.title}</span>
            {r.at && (
              <time className="qs-verify-events__time qs-tabular" dateTime={r.at} title={formatDateTimeUtc(r.at)}>
                {formatDateTime(r.at)}
              </time>
            )}
          </li>
        ))}
      </ol>
      {summary?.auditEvents !== undefined && (
        <p className="qs-verify-events__note">
          Audit trail: {plural(summary.auditEvents, 'event')}
          {summary.chainValid === true ? ', hash chain intact.' : summary.chainValid === false ? ', hash chain broken.' : '.'}
        </p>
      )}
    </>
  )
}

function completedTitle(summary: EvidenceSummary | null): string {
  return summary?.signers ? `Completed: ${plural(summary.signers.signed, 'signature')} recorded` : 'Envelope completed'
}

function Verdict({ result, part }: { result: VerifyResult; part: 'title' | 'text' }) {
  if (result.match === 'none')
    return part === 'title' ? (
      <>We have no record of this exact file.</>
    ) : (
      <>
        It may have been changed after signing, even slightly, or it wasn’t completed with this Quillsign service. If you
        expected a match, ask the sender for the copy from their completion email.
      </>
    )
  const when = result.completedAt ? `, completed ${formatDateTime(result.completedAt)}` : ''
  if (result.match === 'completed')
    return part === 'title' ? (
      <>This document is authentic and unchanged.</>
    ) : (
      <>
        It matches the completed PDF of “{result.title}”{when}. Its certificate and audit trail are part of the file.
      </>
    )
  if (result.match === 'certificate')
    return part === 'title' ? (
      <>This certificate is authentic and unchanged.</>
    ) : (
      <>
        It matches the certificate of completion issued for “{result.title}”{when}.
      </>
    )
  // An original as uploaded by the sender, before anyone signed.
  return part === 'title' ? (
    <>This is an original, unsigned document.</>
  ) : (
    <>
      It matches a document sent for signature in “{result.title}”, which is {STATUS_TEXT[result.status] ?? result.status}.
      {result.status === 'completed' && ' The signed copy has its own fingerprint: check that file to confirm the signatures.'}
    </>
  )
}

type SealTone = 'success' | 'danger' | 'neutral'

/** One line per seal verdict (POST /api/verify/seal). Copy is ours; the server's `message` is not shown. */
function sealView(seal: SealState): { tone: SealTone; Icon: LucideIcon; title: string; note: ReactNode } {
  if (seal.status === 'checking') return { tone: 'neutral', Icon: ShieldQuestion, title: 'Checking the seal…', note: null }
  if (seal.status === 'unavailable')
    return { tone: 'neutral', Icon: ShieldQuestion, title: 'Seal not checked', note: 'We couldn’t check the seal just now. The fingerprint result above still stands.' }
  const { verdict, signer } = seal.result
  switch (verdict) {
    case 'sealed_intact':
      return { tone: 'success', Icon: ShieldCheck, title: 'Sealed by Quillsign — intact', note: 'The seal’s signature covers every byte of this file.' }
    case 'sealed_modified':
      return { tone: 'danger', Icon: ShieldAlert, title: 'Modified after sealing', note: 'This file was changed after Quillsign sealed it. Ask the sender for the original copy.' }
    case 'signed_by_other':
      return { tone: 'neutral', Icon: ShieldQuestion, title: 'No Quillsign seal', note: `It carries a digital signature${signer ? ` from ${signer}` : ''}, not this Quillsign service’s seal.` }
    case 'invalid':
      return { tone: 'neutral', Icon: ShieldQuestion, title: 'No Quillsign seal', note: 'It contains a signature that couldn’t be read or validated.' }
    case 'not_sealed':
      return { tone: 'neutral', Icon: ShieldQuestion, title: 'No Quillsign seal', note: 'Originals and certificates aren’t sealed; completed PDFs from older versions may not be either.' }
  }
}

function SealRow({ seal }: { seal: SealState }) {
  const v = sealView(seal)
  const fingerprint = seal.status === 'done' && seal.result.verdict !== 'not_sealed' ? seal.result.certificateSha256 : null
  const showFingerprint = fingerprint && (v.tone === 'success' || v.tone === 'danger')
  return (
    <span className={cx('qs-verify-value qs-verify-seal', `is-${v.tone}`)}>
      <span className="qs-verify-seal__title">
        <v.Icon size={14} aria-hidden />
        {v.title}
      </span>
      {v.note && <span className="qs-verify-meta">{v.note}</span>}
      {showFingerprint && (
        <span className="qs-verify-seal__fp">
          <span className="qs-verify-meta">Certificate SHA-256</span>
          <CopyableId value={fingerprint} label="certificate fingerprint" head={16} tail={16} size="sm" />
        </span>
      )}
      {seal.status === 'done' && seal.result.verdict === 'sealed_intact' && seal.selfSigned && (
        <span className="qs-verify-meta">
          This server seals with a self-signed certificate, so PDF readers may label the signature “unknown”. Compare
          the fingerprint with the one this server publishes at <span className="qs-verify-mono">/api/verify/seal</span>.
        </span>
      )}
    </span>
  )
}
