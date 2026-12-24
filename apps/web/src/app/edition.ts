import type { Entitlements, FeatureKey } from '@quillsign/core'
import { lowestPlanWith, PLANS } from '@quillsign/core/plans'

/** Self-hosted instances (community or license key) vs Quillsign cloud (subscription plans). */
export function isSelfHosted(ent: Entitlements | undefined): boolean {
  return !ent || ent.source !== 'subscription'
}

export interface UnlockHint {
  /** "Pro", "Team", "Enterprise". */
  plan: string
  /** "Branding is part of Pro." / "Requires an Enterprise license." */
  message: string
  linkLabel: string
  to: string
}

/** Upgrade hint per decision design:locked-features (cloud: plan + See plans; self-host: Enterprise license). */
export function unlockHint(feature: FeatureKey, title: string, ent: Entitlements | undefined): UnlockHint {
  if (isSelfHosted(ent))
    return {
      plan: 'Enterprise',
      message: `${title} requires an Enterprise license on self-hosted Quillsign.`,
      linkLabel: 'About Enterprise licenses',
      to: '/pricing#self-host',
    }
  const plan = PLANS[lowestPlanWith(feature)].name
  return { plan, message: `${title} is part of ${plan}.`, linkLabel: 'See plans', to: '/pricing' }
}
