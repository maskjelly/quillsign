import { Server } from 'lucide-react'
import { PLANS } from '@quillsign/core/plans'
import { LinkButton } from '../../../ui'
import { SELF_HOST_URL, SOURCE_URL } from '../links'
import { SELF_HOST_LICENSE, usd } from './catalog'

/** "Run it yourself" band on the pricing page: Community (AGPL) and the Enterprise license. */
export function SelfHostBand() {
  return (
    <section className="qs-selfhost" aria-labelledby="selfhost-title">
      <div className="qs-selfhost-intro">
        <Server size={24} aria-hidden />
        <div>
          <h2 id="selfhost-title">Prefer to run it yourself?</h2>
          <p>Install Quillsign on your own server. Your documents never touch ours.</p>
        </div>
      </div>
      <div className="qs-selfhost-options">
        <div className="qs-selfhost-option">
          <h3>{PLANS.community.name}</h3>
          <p className="qs-selfhost-price">Free, open source</p>
          <p>
            The whole signing product under the AGPL-3.0 license, with no envelope, user or time limits. Everything marked
            "Open source" below.
          </p>
          {(SELF_HOST_URL || SOURCE_URL) && (
            <LinkButton href={(SELF_HOST_URL ?? SOURCE_URL)!} variant="link">
              {SELF_HOST_URL ? 'Read the self-hosting guide' : 'Get the source code'}
            </LinkButton>
          )}
        </div>
        <div className="qs-selfhost-option">
          <h3>Enterprise license</h3>
          <p className="qs-selfhost-price">
            From {usd(SELF_HOST_LICENSE.fromPerUserMonthlyUsd)} per user a month, billed yearly
          </p>
          <p>
            Every commercial feature on your own server, from {SELF_HOST_LICENSE.minSeats} users. The license key is
            checked offline, so your instance never needs to reach us.
          </p>
        </div>
      </div>
    </section>
  )
}
