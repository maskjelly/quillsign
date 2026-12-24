import { Link } from 'react-router'
import { Notice, PlanBadge } from '../../ui'
import type { TemplateQuota } from './quota'

/** Shown at the plan's template limit (decision design:locked-features: quiet PlanBadge + See plans). */
export function TemplateLimitNotice({ quota, planName, className }: { quota: TemplateQuota; planName?: string; className?: string }) {
  const limit = quota.limit ?? 0
  return (
    <Notice
      tone="info"
      className={className}
      icon={<PlanBadge plan={quota.upgradePlan} />}
      title={`You’ve used all ${limit} templates${planName ? ` on the ${planName} plan` : ''}.`}
      action={
        quota.cloud ? (
          <Link className="qs-btn qs-btn--secondary qs-btn--sm" to="/pricing">
            See plans
          </Link>
        ) : undefined
      }
    >
      {quota.cloud
        ? `${quota.upgradePlan} includes unlimited templates. To make room now, delete a template you no longer use.`
        : 'Delete a template you no longer use to make room for a new one.'}
    </Notice>
  )
}
