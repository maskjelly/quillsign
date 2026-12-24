import type { SubscriptionInput } from '@quillsign/server/plugin-api'

// Stripe subscription status policy (security task #88). Every Stripe status is listed explicitly; anything
// else (a status Stripe adds later, a typo) fails closed to "no access".
//
//   access 'paid'  — grants the plan, and is the only access that may START a paid subscription.
//   access 'grace' — keeps the plan only inside the renewal grace window (billing_subscriptions.grace_ends_at),
//                    which opens only when a subscription that was 'active' fails to renew. Never grants on its own.
//   access 'none'  — never grants. Stored as 'canceled' so the workspace falls back to free.
//   terminal       — the Stripe subscription can never become active again; later events for it are ignored.

export type StoredStatus = NonNullable<SubscriptionInput['status']>
export type BillingAccess = 'paid' | 'grace' | 'none'

export interface StatusPolicy {
  stored: StoredStatus
  access: BillingAccess
  terminal: boolean
  /** Lifecycle order; breaks ties between events with the same `created` second (higher wins). */
  rank: number
}

export const STRIPE_STATUSES = ['incomplete', 'trialing', 'active', 'past_due', 'unpaid', 'paused', 'canceled', 'incomplete_expired'] as const
export type StripeStatus = (typeof STRIPE_STATUSES)[number]

export const STRIPE_STATUS_POLICY: Readonly<Record<StripeStatus, StatusPolicy>> = {
  // First invoice not paid yet (or needs 3DS). Paid features only once it turns active.
  incomplete: { stored: 'canceled', access: 'none', terminal: false, rank: 0 },
  trialing: { stored: 'trialing', access: 'paid', terminal: false, rank: 1 },
  active: { stored: 'active', access: 'paid', terminal: false, rank: 2 },
  // Renewal payment failed; Stripe is retrying. Paid features only inside the grace window.
  past_due: { stored: 'past_due', access: 'grace', terminal: false, rank: 3 },
  // Retries exhausted, subscription kept open but unpaid: grace is over.
  unpaid: { stored: 'canceled', access: 'none', terminal: false, rank: 4 },
  // Trial ended without a payment method.
  paused: { stored: 'canceled', access: 'none', terminal: false, rank: 4 },
  canceled: { stored: 'canceled', access: 'none', terminal: true, rank: 5 },
  // First invoice never paid within 23 hours.
  incomplete_expired: { stored: 'canceled', access: 'none', terminal: true, rank: 5 },
}

/** Policy for a raw Stripe status; unknown statuses get no access (fail closed). */
export function stripeStatusPolicy(status: string): StatusPolicy {
  return Object.hasOwn(STRIPE_STATUS_POLICY, status) ? STRIPE_STATUS_POLICY[status as StripeStatus] : UNKNOWN_STATUS
}

const UNKNOWN_STATUS: StatusPolicy = { stored: 'canceled', access: 'none', terminal: false, rank: -1 }

/** Policy for the `customer.subscription.deleted` event, whatever status the payload carries. */
export const DELETED_POLICY: StatusPolicy = STRIPE_STATUS_POLICY.canceled

/** How long a workspace keeps its paid plan after a renewal payment fails (Stripe status past_due). */
export const RENEWAL_GRACE_DAYS = 7
export const RENEWAL_GRACE_MS = RENEWAL_GRACE_DAYS * 86_400_000
