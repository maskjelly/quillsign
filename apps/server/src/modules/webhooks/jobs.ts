import type { Deps } from '../../platform/context'
import { registerJob, registeredJobs } from '../../platform/jobs'
import { runDueDeliveries } from './deliver'
import { dispatchWebhookEvents, pruneWebhookLog } from './dispatch'

// Webhook background work (task #105): every 2 s fan out new lifecycle events and send due deliveries;
// hourly prune of the 30-day delivery log.

export async function webhookTick(deps: Deps): Promise<void> {
  await dispatchWebhookEvents(deps)
  await runDueDeliveries(deps)
}

/** Register the webhook jobs (idempotent). Call once from main.ts before startJobs(). */
export function registerWebhookJobs(): void {
  const names = new Set(registeredJobs().map((j) => j.name))
  if (!names.has('webhooks')) registerJob({ name: 'webhooks', everyMs: 2_000, run: webhookTick })
  if (!names.has('webhooks-prune')) registerJob({ name: 'webhooks-prune', everyMs: 3600_000, run: (deps) => pruneWebhookLog(deps) })
}
