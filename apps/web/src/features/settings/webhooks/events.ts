import type { WebhookEventType, WebhookPayloadType } from '@quillsign/core'

export const EVENT_INFO: Record<WebhookEventType, { label: string; description: string }> = {
  'envelope.sent': { label: 'Envelope sent', description: 'An envelope went out to its first recipients.' },
  'recipient.viewed': { label: 'Recipient viewed', description: 'A recipient opened their signing link.' },
  'recipient.signed': { label: 'Recipient signed', description: 'A recipient finished signing.' },
  'recipient.declined': { label: 'Recipient declined', description: 'A recipient declined to sign.' },
  'envelope.completed': { label: 'Envelope completed', description: 'Everyone signed and the completed PDF is ready.' },
  'envelope.voided': { label: 'Envelope voided', description: 'The sender voided the envelope.' },
  'envelope.expired': { label: 'Envelope expired', description: 'The envelope passed its expiry date unsigned.' },
}

export const eventLabel = (t: WebhookPayloadType) => (t === 'webhook.test' ? 'Test event' : (EVENT_INFO[t]?.label ?? t))
