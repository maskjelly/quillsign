import type { PlanId } from '@quillsign/core'
import type { SubscriptionInput } from '@quillsign/server/plugin-api'
import type { StatusPolicy } from './status'

// Billing adapter seam (cloud only; PRODUCT.md v1 ships "cloud plan assignment, no billing").
// A provider turns plan purchases into `subscriptions` rows via setSubscription(). Without keys the
// Stripe provider is inert: no billing routes are mounted and plans are assigned manually by admins.

export type PaidPlanId = Extract<PlanId, 'pro' | 'team'>

export interface CheckoutRequest {
  workspaceId: string
  plan: PaidPlanId
  seats: number
  customerEmail: string
  successUrl: string
  cancelUrl: string
}

/** A verified provider event about a workspace's subscription. Applied by applySubscriptionEvent (sync.ts). */
export interface SubscriptionChange {
  workspaceId: string
  /** Provider event id (Stripe evt_…); processed at most once. */
  eventId: string
  eventType: string
  /** When the provider created the event; events older than the stored state are ignored. */
  eventCreatedAt: Date
  /** Raw provider status (Stripe subscription.status, or 'canceled' for a deletion). */
  providerStatus: string
  /** Policy for providerStatus (status.ts); `subscription.status` is policy.stored. */
  policy: StatusPolicy
  subscription: SubscriptionInput & { providerRef: string; provider: 'stripe' }
}

export interface BillingProvider {
  readonly name: 'stripe'
  /** Hosted checkout page URL for buying `plan`. */
  createCheckout(req: CheckoutRequest): Promise<{ url: string }>
  /**
   * Verify a webhook (signature + freshness) and map it to a subscription event. Does not decide whether the
   * event still applies (ordering, duplicates): that is applySubscriptionEvent's job.
   * Returns null for verified events we do not act on; throws BillingSignatureError when unverifiable.
   */
  parseWebhook(rawBody: string, headers: Headers): SubscriptionChange | null
}

export class BillingSignatureError extends Error {
  override name = 'BillingSignatureError'
}
