import type { FeatureKey } from '@quillsign/core'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useEntitlements } from '../lib/session'
import { Notice, PlanBadge, Skeleton } from '../ui'
import { unlockHint } from './edition'

export interface FeatureGateProps {
  feature: FeatureKey
  /** Feature name used in the hint: "Branding". */
  title: string
  children: ReactNode
  /** Extra sentence under the hint (what the feature does). */
  description?: ReactNode
}

/**
 * Locked commercial features are shown, not hidden (decision design:locked-features): when the workspace
 * lacks `feature`, the real UI renders disabled (inert) under an upgrade Notice with a PlanBadge.
 */
export function FeatureGate({ feature, title, children, description }: FeatureGateProps) {
  const { data, isLoading } = useEntitlements()
  if (isLoading)
    return (
      <div className="qs-gate" aria-busy="true">
        <Skeleton height={56} radius={8} />
      </div>
    )
  if (data?.features[feature]) return <>{children}</>
  const hint = unlockHint(feature, title, data)
  return (
    <div className="qs-gate">
      <Notice
        tone="info"
        icon={<PlanBadge plan={hint.plan} />}
        title={hint.message}
        action={
          <Link className="qs-btn qs-btn--secondary qs-btn--sm" to={hint.to}>
            {hint.linkLabel}
          </Link>
        }
      >
        {description}
      </Notice>
      <div className="qs-gate__preview" inert aria-disabled="true">
        {children}
      </div>
    </div>
  )
}
