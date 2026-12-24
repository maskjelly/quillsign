import type { WebhookDelivery } from '@quillsign/core'
import { CircleCheck, CircleX, Clock } from 'lucide-react'
import { Tag } from '../devkit'

/** Delivery status tag: Succeeded / Failed / Pending (retrying) with the HTTP code when there is one. */
export function DeliveryStatus({ d }: { d: Pick<WebhookDelivery, 'status' | 'responseStatus' | 'error' | 'attempts'> }) {
  const code = d.responseStatus ? ` ${d.responseStatus}` : ''
  if (d.status === 'succeeded')
    return (
      <Tag tone="success" icon={<CircleCheck aria-hidden />}>
        Succeeded{code}
      </Tag>
    )
  if (d.status === 'failed')
    return (
      <Tag tone="danger" icon={<CircleX aria-hidden />} title={d.error ?? undefined}>
        Failed{code || (d.error ? ` · ${d.error}` : '')}
      </Tag>
    )
  return (
    <Tag tone="warning" icon={<Clock aria-hidden />} title={d.error ?? undefined}>
      {d.attempts > 0 ? `Retrying${code}` : 'Pending'}
    </Tag>
  )
}
