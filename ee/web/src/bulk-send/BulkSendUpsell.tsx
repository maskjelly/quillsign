import { LinkButton, Notice, PlanBadge, unlockHint, useEntitlements } from './community'

/**
 * The upgrade hint for workspaces without bulk send, worded like FeatureGate's (decision design:locked-features),
 * for screens that stay usable without the plan: past batches can still be opened and cancelled.
 */
export function BulkSendUpsell({ description }: { description?: string }) {
  const { data } = useEntitlements()
  const hint = unlockHint('bulk_send', 'Bulk send', data)
  return (
    <div className="qs-bulk__upsell-wrap">
      <span className="qs-bulk__upsell-band" aria-hidden="true" />
    <Notice
      tone="info"
      icon={<PlanBadge plan={hint.plan} />}
      title={hint.message}
      action={
        <LinkButton to={hint.to} size="sm">
          {hint.linkLabel}
        </LinkButton>
      }
      className="qs-bulk__upsell"
    >
      {description ?? 'You can still open and cancel bulk sends started earlier.'}
    </Notice>
    </div>
  )
}
