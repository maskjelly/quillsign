import type { PlanId } from '@quillsign/core'
import type { SubscriptionInput } from '@quillsign/server/plugin-api'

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

/** A verified provider event that changes a workspace's subscription. */
export interface SubscriptionChange {
  workspaceId: string
  subscription: SubscriptionInput
}

export interface BillingProvider {
  readonly name: 'stripe'
  /** Hosted checkout page URL for buying `plan`. */
  createCheckout(req: CheckoutRequest): Promise<{ url: string }>
  /**
   * Verify a webhook (signature + freshness) and map it to a subscription change.
   * Returns null for verified events we do not act on; throws BillingSignatureError when unverifiable.
   */
  parseWebhook(rawBody: string, headers: Headers): SubscriptionChange | null
}

export class BillingSignatureError extends Error {
  override name = 'BillingSignatureError'
}
