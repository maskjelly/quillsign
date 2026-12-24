import { CLOUD_PLAN_ORDER, PLANS } from '@quillsign/core/plans'
import { isSelfHosted } from '../../../app/edition'
import { useEntitlements } from '../../../lib/session'
import { cx, formatDate, LinkButton, Notice, plural, ProgressBar, Skeleton } from '../../../ui'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { Tag } from '../devkit'
import { SettingsCard } from '../kit'

/** Cloud: plan + usage + other plans. Self-host: licence status (DESIGN.md §5.9). No self-service billing in v1. */
function BillingSection() {
  const { data, isPending, isError } = useEntitlements()
  if (isPending)
    return (
      <SettingsCard title="Current plan">
        <Skeleton height={120} radius={8} />
      </SettingsCard>
    )
  if (isError || !data)
    return (
      <SettingsCard title="Current plan">
        <Notice tone="error">We couldn’t load your plan. Try again in a moment.</Notice>
      </SettingsCard>
    )
  const selfHosted = isSelfHosted(data)
  return (
    <>
      {data.warning && <Notice tone="warning">{data.warning}</Notice>}
      <SettingsCard
        title="Current plan"
        description={selfHosted ? 'Plan limits of this self-hosted server.' : 'Usage resets on the first day of each month (UTC).'}
        footer={
          !selfHosted && data.plan.id !== 'enterprise' ? (
            <>
              <span className="qs-set-card__note">Plan changes aren’t self-service yet. Contact us and we’ll switch your workspace over.</span>
              <LinkButton to="/pricing" size="sm">
                Compare plans
              </LinkButton>
            </>
          ) : undefined
        }
      >
        <div className="qs-set-plan">
          <div>
            <span className="qs-set-plan__name">{data.plan.name}</span>
            <span className="qs-set-plan__price">{PLANS[data.plan.id]?.priceLabel}</span>
          </div>
          <Tag tone="accent">Current</Tag>
        </div>
        <div className="qs-set-usage-list">
          <Usage used={data.usage.envelopes_per_month} limit={data.limits.envelopes_per_month} label="Envelopes sent this month" noun="envelope" />
          <Usage used={data.usage.templates} limit={data.limits.templates} label="Templates" noun="template" />
        </div>
      </SettingsCard>

      {selfHosted ? (
        <SettingsCard
          title="Licence"
          description={
            <>
              Enterprise features on a self-hosted server are unlocked with a licence key. Set <code className="qs-set-mono">QUILLSIGN_LICENSE_KEY</code> in the server
              environment and restart; the key is checked offline.
            </>
          }
        >
          <dl className="qs-set-kv">
            {data.license ? (
              <>
                <dt>Status</dt>
                <dd>
                  <Tag tone="success">Active</Tag>
                </dd>
                <dt>Licensed to</dt>
                <dd>{data.license.licensee}</dd>
                <dt>Valid until</dt>
                <dd className="qs-set-num">{formatDate(data.license.expiresAt)}</dd>
              </>
            ) : (
              <>
                <dt>Status</dt>
                <dd>Community edition, no licence key installed</dd>
              </>
            )}
          </dl>
        </SettingsCard>
      ) : (
        <SettingsCard title="Other plans" description="Every plan includes Quick Sign, audit trails and certificates of completion.">
          <ul className="qs-set-plans">
            {CLOUD_PLAN_ORDER.filter((id) => id !== data.plan.id).map((id) => (
              <li key={id} className={cx('qs-set-plans__item')}>
                <strong>{PLANS[id].name}</strong>
                <span className="qs-set-muted qs-set-num">{PLANS[id].priceLabel}</span>
              </li>
            ))}
          </ul>
        </SettingsCard>
      )}
    </>
  )
}

function Usage({ used, limit, label, noun }: { used: number; limit: number | null; label: string; noun: string }) {
  return (
    <div className="qs-set-usage">
      <div className="qs-set-usage__line">
        <span>{label}</span>
        <span className="qs-set-num">{limit === null ? `${plural(used, noun)}, no limit` : `${used.toLocaleString('en')} of ${limit.toLocaleString('en')}`}</span>
      </div>
      {limit !== null && <ProgressBar value={limit ? used / limit : 0} label={label} />}
    </div>
  )
}

export const section = defineSettingsSection({ ...META.billing, component: BillingSection })
