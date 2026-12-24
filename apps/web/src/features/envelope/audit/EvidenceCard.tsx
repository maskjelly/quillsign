import type { AuditTrail, Envelope } from '@quillsign/core'
import type { ReactNode } from 'react'
import { CircleCheck, CircleX } from 'lucide-react'
import { Link } from 'react-router'
import { Card, formatDateTimeUtc, HashText, plural, Skeleton } from '../../../ui'
import { Facts, type Fact } from '../details/Facts'
import { chainStatus } from './chain'

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={ok ? 'qsd-check ok' : 'qsd-check bad'}>
      {ok ? <CircleCheck size={14} aria-hidden /> : <CircleX size={14} aria-hidden />}
      <span>
        <span className="qs-visually-hidden">{ok ? 'Passed: ' : 'Failed: '}</span>
        {children}
      </span>
    </span>
  )
}

/**
 * Evidence (DESIGN.md §5.11, §1.4.6): document fingerprints, the audit chain head and both integrity
 * checks (consistent = every event hash-chains to the one before; complete = the history ends at the
 * independently recorded head), completion time in UTC, and a link to the public verify page.
 */
export function EvidenceCard({ envelope, trail, trailLoading }: { envelope: Envelope; trail: AuditTrail | undefined; trailLoading: boolean }) {
  const many = envelope.documents.length > 1
  const items: Fact[] = envelope.documents.map((d) => ({
    label: many ? `Original SHA-256 · ${d.filename}` : 'Original SHA-256',
    value: <HashText value={d.sha256} head={12} tail={8} what={`SHA-256 of ${d.filename}`} />,
  }))
  if (envelope.completedSha256) {
    items.push({ label: 'Completed PDF SHA-256', value: <HashText value={envelope.completedSha256} head={12} tail={8} what="completed PDF SHA-256" /> })
  }
  const s = trail ? chainStatus(trail) : null
  if (s) {
    items.push({
      label: 'Audit chain head',
      value: <HashText value={s.headHash} head={12} tail={8} what="audit chain head hash" />,
      hint: (
        <span className="qsd-checks">
          <Check ok={s.consistent}>{s.consistent ? `${plural(s.events, 'event')}, hash chain consistent` : `Chain broken at event #${s.brokenAtSeq ?? '?'}`}</Check>
          <Check ok={s.complete}>
            {s.complete ? 'Complete up to the recorded head' : s.recorded != null ? `Incomplete: ${s.recorded} events recorded` : 'Incomplete history'}
          </Check>
        </span>
      ),
    })
  }
  if (envelope.completedAt) {
    items.push({ label: 'Completed (UTC)', value: <span className="qsd-mono">{formatDateTimeUtc(envelope.completedAt)}</span> })
  }
  return (
    <Card
      title="Evidence"
      className="qsd-rail-card"
      actions={
        <Link to="/verify" className="qsd-link">
          Verify a copy
        </Link>
      }
    >
      <Facts items={items} />
      {trailLoading && !trail && <Skeleton height={44} />}
    </Card>
  )
}
