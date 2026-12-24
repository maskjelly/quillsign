import { CLOUD_PLAN_ORDER, PLANS } from '@quillsign/core/plans'
import { isSelfHosted } from '../../app/edition'
import { useEntitlements } from '../../lib/session'
import { Card, formatDate, KeyValueList, LinkButton, Notice, plural, ProgressBar, Skeleton } from '../../ui'
import { SectionHeader, SettingsGroup } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'billing')!

/** Cloud: plan + usage + other plans. Self-host: licence status (DESIGN.md §5.9). No billing in v1. */
export function BillingSection() {
  const { data, isPending, isError } = useEntitlements()
  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      {isPending ? (
        <Skeleton height={120} radius={10} />
      ) : isError || !data ? (
        <Notice tone="error">We couldn’t load your plan. Try again in a moment.</Notice>
      ) : (
        <>
          {data.warning && <Notice tone="warning">{data.warning}</Notice>}
          <SettingsGroup title="Current plan">
            <Card>
              <div className="qs-settings__plan">
                <div>
                  <strong className="qs-settings__plan-name">{data.plan.name}</strong>
                  <span className="qs-settings__plan-price">{PLANS[data.plan.id]?.priceLabel}</span>
                </div>
                {!isSelfHosted(data) && data.plan.id !== 'enterprise' && (
                  <LinkButton to="/pricing" size="sm">
                    Compare plans
                  </LinkButton>
                )}
              </div>
              <Usage used={data.usage.envelopes_per_month} limit={data.limits.envelopes_per_month} label="Envelopes sent this month" noun="envelope" />
              <Usage used={data.usage.templates} limit={data.limits.templates} label="Templates" noun="template" />
            </Card>
          </SettingsGroup>

          {isSelfHosted(data) ? (
            <SettingsGroup
              title="Licence"
              description={
                <>
                  Enterprise features on a self-hosted server are unlocked with a licence key. Set <code>QUILLSIGN_LICENSE_KEY</code> in the
                  server environment and restart; the key is checked offline.
                </>
              }
            >
              <Card>
                <KeyValueList
                  items={
                    data.license
                      ? [
                          { label: 'Licensed to', value: data.license.licensee },
                          { label: 'Valid until', value: formatDate(data.license.expiresAt) },
                        ]
                      : [{ label: 'Status', value: 'Community edition, no licence key installed' }]
                  }
                />
              </Card>
            </SettingsGroup>
          ) : (
            <SettingsGroup title="Other plans" description="Plan changes aren’t self-service yet. Contact us to upgrade and we’ll switch your workspace over.">
              <div className="qs-settings__plans">
                {CLOUD_PLAN_ORDER.filter((id) => id !== data.plan.id).map((id) => (
                  <Card key={id} padding="md">
                    <strong>{PLANS[id].name}</strong>
                    <span className="qs-settings__plan-price">{PLANS[id].priceLabel}</span>
                  </Card>
                ))}
              </div>
            </SettingsGroup>
          )}
        </>
      )}
    </>
  )
}

function Usage({ used, limit, label, noun }: { used: number; limit: number | null; label: string; noun: string }) {
  return (
    <div className="qs-settings__usage">
      <div className="qs-settings__usage-line">
        <span>{label}</span>
        <span>{limit === null ? `${plural(used, noun)}, no limit` : `${used} of ${limit}`}</span>
      </div>
      {limit !== null && <ProgressBar value={limit ? used / limit : 0} label={label} />}
    </div>
  )
}
