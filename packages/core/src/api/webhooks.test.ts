import { describe, expect, it } from 'vitest'
import { createWebhookRequestSchema, updateWebhookRequestSchema, webhookDeliveriesQuerySchema } from './schemas'

// Webhook request schemas (task #105).
describe('webhook request schemas', () => {
  const events = ['envelope.sent', 'envelope.completed']

  it('accepts http(s) URLs and de-duplicates events', () => {
    expect(createWebhookRequestSchema.parse({ url: ' https://hooks.example.com/q?x=1 ', events: [...events, 'envelope.sent'] })).toEqual({
      url: 'https://hooks.example.com/q?x=1',
      events,
    })
    expect(createWebhookRequestSchema.safeParse({ url: 'http://10.0.0.1:8080', events }).success).toBe(true)
  })

  it.each(['ftp://example.com', 'https://user:pw@example.com/x', 'https://', 'example.com', 'javascript:alert(1)', 'https://exa mple.com'])('rejects %s', (url) => {
    expect(createWebhookRequestSchema.safeParse({ url, events }).success).toBe(false)
  })

  it('requires known events and at least one', () => {
    expect(createWebhookRequestSchema.safeParse({ url: 'https://example.com', events: [] }).success).toBe(false)
    expect(createWebhookRequestSchema.safeParse({ url: 'https://example.com', events: ['envelope.created'] }).success).toBe(false)
    expect(createWebhookRequestSchema.safeParse({ url: 'https://example.com', events: ['webhook.test'] }).success).toBe(false)
  })

  it('allows partial updates and coerces the deliveries query', () => {
    expect(updateWebhookRequestSchema.parse({ enabled: false })).toEqual({ enabled: false })
    expect(webhookDeliveriesQuerySchema.parse({ limit: '10', status: 'failed' })).toEqual({ limit: 10, status: 'failed' })
    expect(webhookDeliveriesQuerySchema.safeParse({ limit: '500' }).success).toBe(false)
  })
})
