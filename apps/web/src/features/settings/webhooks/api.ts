import type {
  CreateWebhookRequest, CreateWebhookResponse, UpdateWebhookRequest, WebhookDeliveryDetail, WebhookDeliveryList, WebhookDeliveryStatus,
  WebhookEndpoint,
} from '@quillsign/core'
import { api, seg } from '../../../lib/api'

// /api/webhooks (decision backend:webhooks). Owner/admin only; GET and DELETE work without the entitlement.
export const listWebhooks = () => api.get<{ items: WebhookEndpoint[] }>('/webhooks')
export const getWebhook = (id: string) => api.get<WebhookEndpoint>(`/webhooks/${seg(id)}`)
export const createWebhook = (body: CreateWebhookRequest) => api.post<CreateWebhookResponse>('/webhooks', body)
export const updateWebhook = (id: string, body: UpdateWebhookRequest) => api.patch<WebhookEndpoint>(`/webhooks/${seg(id)}`, body)
export const deleteWebhook = (id: string) => api.del(`/webhooks/${seg(id)}`)
export const rotateWebhookSecret = (id: string) => api.post<CreateWebhookResponse>(`/webhooks/${seg(id)}/rotate-secret`, {})
export const testWebhook = (id: string) => api.post<WebhookDeliveryDetail>(`/webhooks/${seg(id)}/test`, {})
export const listDeliveries = (id: string, q: { limit?: number; cursor?: string; status?: WebhookDeliveryStatus }) =>
  api.get<WebhookDeliveryList>(`/webhooks/${seg(id)}/deliveries`, { query: q })
export const getDelivery = (id: string, deliveryId: string) => api.get<WebhookDeliveryDetail>(`/webhooks/${seg(id)}/deliveries/${seg(deliveryId)}`)
export const retryDelivery = (id: string, deliveryId: string) => api.post<WebhookDeliveryDetail>(`/webhooks/${seg(id)}/deliveries/${seg(deliveryId)}/retry`, {})

export const webhooksKey = ['webhooks'] as const
export const deliveriesKey = (id: string) => ['webhooks', id, 'deliveries'] as const
