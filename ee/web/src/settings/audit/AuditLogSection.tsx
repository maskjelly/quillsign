import { FeatureGate, useEntitlements } from '../community'
import { AdminOnlyNotice, useActiveWorkspace } from '../shared'
import { EventsCard } from './EventsCard'
import { SinksCard } from './SinksCard'

/** Settings > Audit log (task #158, decision commercial:org-audit). Registered by audit-log.section.tsx. */
export function AuditLogSection() {
  const { isAdmin } = useActiveWorkspace()
  const { data } = useEntitlements()
  // The API answers 402 without the entitlement: the locked preview renders the same cards without fetching.
  const live = !!data?.features.org_audit_log && isAdmin
  return (
    <FeatureGate
      feature="org_audit_log"
      title="The organization audit log"
      description="A tamper-evident record of sign-ins, permission changes and policy edits, with CSV export and streaming to your SIEM."
    >
      {!isAdmin ? (
        <AdminOnlyNotice what="the audit log" />
      ) : (
        <>
          <EventsCard live={live} />
          <SinksCard live={live} />
        </>
      )}
    </FeatureGate>
  )
}
