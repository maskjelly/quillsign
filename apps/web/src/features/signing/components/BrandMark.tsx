import type { Branding } from '@quillsign/core'
import { Logo } from '../../../app/Logo'

/** Sender's logo when branding is on (ee 'branding', task #47), else the Quillsign mark + wordmark. */
export function BrandMark({ branding, senderName, compact = false }: { branding: Branding | null; senderName: string; compact?: boolean }) {
  if (branding?.logoUrl) {
    return (
      <span className="qs-sg-brandlogo">
        <img src={branding.logoUrl} alt={senderName} />
      </span>
    )
  }
  return <Logo wordmark={!compact} />
}
