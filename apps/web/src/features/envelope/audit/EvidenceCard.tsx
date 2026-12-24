import type { AuditTrail, Envelope } from '@quillsign/core'
import { ShieldCheck, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { Card, formatDateTime, formatDateTimeUtc, HashText, KeyValueList, type KeyValueItem } from '../../../ui'

/**
 * Evidence card for a completed envelope (DESIGN.md §5.11, task #31): envelope id, document hashes,
 * audit chain head + integrity, completion time in local and UTC, and a link to the public verify page.
 */
export function EvidenceCard({ envelope, trail }: { envelope: Envelope; trail: AuditTrail | undefined }) {
  const items: KeyValueItem[] = [{ label: 'Envelope ID', value: <HashText value={envelope.id} head={10} tail={6} what="envelope ID" /> }]
  for (const d of envelope.documents) {
    items.push({
      label: envelope.documents.length > 1 ? `Original SHA-256 · ${d.filename}` : 'Original document SHA-256',
      value: <HashText value={d.sha256} head={10} tail={6} what={`SHA-256 of ${d.filename}`} />,
    })
  }
  if (envelope.completedSha256) {
    items.push({ label: 'Completed document SHA-256', value: <HashText value={envelope.completedSha256} head={10} tail={6} what="completed document SHA-256" /> })
  }
  if (trail) {
    items.push({
      label: 'Audit chain head',
      value: (
        <span className="qsd-stack">
          <HashText value={trail.chain.headHash} head={10} tail={6} what="audit chain head hash" />
          {trail.chain.valid ? (
            <span className="qsd-chain ok">
              <ShieldCheck size={14} aria-hidden /> {trail.events.length} events, chain intact
            </span>
          ) : (
            <span className="qsd-chain bad">
              <TriangleAlert size={14} aria-hidden /> Chain broken at event #{trail.chain.brokenAtSeq}
            </span>
          )}
        </span>
      ),
    })
  }
  if (envelope.completedAt) {
    items.push({
      label: 'Completed',
      value: (
        <span className="qsd-stack">
          {formatDateTime(envelope.completedAt)}
          <span className="qsd-utc">{formatDateTimeUtc(envelope.completedAt)}</span>
        </span>
      ),
    })
  }
  return (
    <Card
      title="Evidence"
      className="qsd-evidence"
      actions={
        <Link to="/verify" className="qsd-link">
          Verify a copy
        </Link>
      }
    >
      <KeyValueList items={items} className="qsd-kv" />
    </Card>
  )
}
