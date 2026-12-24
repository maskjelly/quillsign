import type { Branding } from '@quillsign/core'
import { Logo } from '../../../app/Logo'

/**
 * Sender's logo when branding is on (ee 'branding', task #47). Otherwise the Quillsign mark + wordmark, or for
 * white-label workspaces (ee 'white_label', task #166) the workspace name and never the Quillsign mark.
 */
export function BrandMark({ branding, senderName, compact = false }: { branding: Branding | null; senderName: string; compact?: boolean }) {
  if (branding?.logoUrl) {
    return (
      <span className="qs-sg-brandlogo">
        <img src={branding.logoUrl} alt={branding.whiteLabel && branding.name ? branding.name : senderName} />
      </span>
    )
  }
  if (branding?.whiteLabel) {
    const name = branding.name?.trim()
    return name ? <span className="qs-sg-brandname">{name}</span> : null
  }
  return <Logo wordmark={!compact} />
}
