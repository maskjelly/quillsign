import { Check } from 'lucide-react'
import { PLANS } from '@quillsign/core/plans'
import { LinkButton } from '../../../ui'
import { SALES_URL, SELF_HOST_URL, SOURCE_URL } from '../links'
import { SELF_HOST_LICENSE, usd } from './catalog'

const POINTS = [
  'Documents and audit trails never leave your infrastructure',
  'The same signing product as Quillsign Cloud',
  'Back up by copying one data folder',
]

/** "Run it yourself" band on the pricing page (#self-host): the AGPL Community edition and the Enterprise license. */
export function SelfHostBand() {
  const guide = SELF_HOST_URL ?? SOURCE_URL
  return (
    <section id="self-host" className="qs-pr-selfhost" aria-labelledby="selfhost-title">
      <div className="qs-pr-selfhost-intro">
        <p className="qs-pr-eyebrow">Self-hosted</p>
        <h2 id="selfhost-title">Run Quillsign on your own servers</h2>
        <p className="qs-pr-selfhost-lede">
          Install it on infrastructure you control. Your documents never touch ours, and nothing phones home.
        </p>
        <ul className="qs-pr-selfhost-points">
          {POINTS.map((p) => (
            <li key={p}>
              <Check size={16} strokeWidth={2} aria-hidden />
              {p}
            </li>
          ))}
        </ul>
      </div>

      <div className="qs-pr-selfhost-options">
        <article className="qs-pr-selfhost-option" aria-labelledby="selfhost-community">
          <div className="qs-pr-selfhost-option-head">
            <h3 id="selfhost-community">{PLANS.community.name}</h3>
            <span className="qs-pr-selfhost-license">AGPL-3.0</span>
          </div>
          <p className="qs-pr-selfhost-figure">
            <span className="qs-pr-selfhost-amount">Free</span>
            <span className="qs-pr-selfhost-unit">open source</span>
          </p>
          <p className="qs-pr-selfhost-desc">
            The whole signing product with no envelope, user or time limits. Everything tagged "Open source" in the
            comparison below.
          </p>
          {guide && (
            <LinkButton href={guide} variant="secondary" size="md">
              {SELF_HOST_URL ? 'Read the self-hosting guide' : 'Get the source code'}
            </LinkButton>
          )}
        </article>

        <article className="qs-pr-selfhost-option" aria-labelledby="selfhost-enterprise">
          <div className="qs-pr-selfhost-option-head">
            <h3 id="selfhost-enterprise">Enterprise license</h3>
            <span className="qs-pr-selfhost-license">Commercial</span>
          </div>
          <p className="qs-pr-selfhost-figure">
            <span className="qs-pr-selfhost-amount">{usd(SELF_HOST_LICENSE.fromPerUserMonthlyUsd)}</span>
            <span className="qs-pr-selfhost-unit">/user/month, billed yearly</span>
          </p>
          <p className="qs-pr-selfhost-desc">
            Every commercial feature on your own server, from {SELF_HOST_LICENSE.minSeats} users. The license key is
            checked offline, so your instance never needs to reach us.
          </p>
          {SALES_URL && (
            <LinkButton href={SALES_URL} variant="secondary" size="md">
              Talk to sales
            </LinkButton>
          )}
        </article>
      </div>
    </section>
  )
}
