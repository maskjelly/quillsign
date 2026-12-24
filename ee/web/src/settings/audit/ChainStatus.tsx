import { useQuery } from '@tanstack/react-query'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { Notice, Skeleton, Tooltip, truncateMiddle } from '../community'
import { Tag } from '../shared'
import { auditKeys, verifyAuditChain } from './api'

/**
 * Hash-chain integrity of the workspace log (GET /api/ee/audit-log/verify), as a header tag.
 * Clicking it checks again.
 */
export function ChainStatusTag({ live }: { live: boolean }) {
  const q = useQuery({ queryKey: auditKeys.verify, queryFn: verifyAuditChain, enabled: live })
  if (!live) return null
  if (q.isPending) return <Skeleton width={150} height={22} radius={6} />
  if (q.isError) return null
  const s = q.data
  const recheck = () => void q.refetch()
  if (!s.valid)
    return (
      <Tooltip content={`The stored event #${s.brokenAtSeq ?? '?'} no longer matches its hash. Export the log and contact support.`}>
        <button type="button" className="qse-tag-btn" onClick={recheck} aria-busy={q.isFetching || undefined}>
          <Tag tone="danger" icon={<ShieldAlert size={14} aria-hidden />}>
            Chain broken at #{s.brokenAtSeq ?? '?'}
          </Tag>
        </button>
      </Tooltip>
    )
  return (
    <Tooltip
      content={
        (s.count ? `Every event matches its hash. Head ${truncateMiddle(s.headHash, 8, 6)}.` : 'No events yet.') +
        (s.trimmedBefore
          ? ` Trimmed before ${new Date(s.trimmedBefore).toLocaleDateString(undefined, { dateStyle: 'medium' })} by retention; verified from the anchor of event #${s.trimmedThroughSeq}.`
          : '') +
        (s.count ? ' Select to check again.' : '')
      }
    >
      <button type="button" className="qse-tag-btn" onClick={recheck} aria-busy={q.isFetching || undefined}>
        <Tag tone="success" icon={<ShieldCheck size={14} aria-hidden />}>
          {q.isFetching ? 'Checking…' : `Chain verified · ${s.count.toLocaleString()} ${s.count === 1 ? 'event' : 'events'}`}
        </Tag>
      </button>
    </Tooltip>
  )
}

/** Danger notice above the log when the chain doesn't verify. */
export function ChainBrokenNotice({ live }: { live: boolean }) {
  const q = useQuery({ queryKey: auditKeys.verify, queryFn: verifyAuditChain, enabled: live })
  if (!live || !q.data || q.data.valid) return null
  return (
    <div className="qse-pad qse-pad--tight">
      <Notice tone="error" title={`Integrity check failed at event #${q.data.brokenAtSeq ?? '?'}`}>
        A stored event no longer matches its hash, so the log may have been changed outside Quillsign. Export the log now and contact your
        administrator or Quillsign support.
      </Notice>
    </div>
  )
}
