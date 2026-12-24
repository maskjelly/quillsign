import type { CreateWebhookResponse, WebhookDeliveryDetail, WebhookDeliveryList, WebhookEndpoint } from '@quillsign/core'
import { createWebhookRequestSchema, updateWebhookRequestSchema, webhookDeliveriesQuerySchema } from '@quillsign/core/api/schemas'
import type { Context } from 'hono'
import type { AppEnv, AuthContext } from '../../platform/context'
import { AppError } from '../../platform/errors'
import { createRouter } from '../../platform/router'
import { parseJson, parseQuery } from '../../platform/validate'
import { requireAuth } from '../auth/middleware'
import { requireFeature } from '../entitlements/index'
import { attemptDelivery } from './deliver'
import { createTestDelivery } from './dispatch'
import {
  createEndpoint,
  deleteEndpoint,
  deliveryDetail,
  listDeliveries,
  listEndpoints,
  loadDelivery,
  loadEndpoint,
  requeueDelivery,
  rotateSecret,
  toEndpoint,
  updateEndpoint,
} from './service'

// /api/webhooks (task #105, decision backend:webhooks). Workspace owners and admins only: endpoint URLs
// often carry tokens and the events cover every envelope in the workspace. Reads work without the
// `webhooks` entitlement (the UI shows existing endpoints after a downgrade); writes and sends need it.

function admin(c: Context<AppEnv>): AuthContext {
  const auth = requireAuth(c)
  if (auth.role !== 'owner' && auth.role !== 'admin') throw new AppError('forbidden', 'Only workspace owners and admins can manage webhooks.')
  return auth
}

export function webhooksRoutes() {
  const r = createRouter()
  const gate = requireFeature('webhooks')
  r.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'private, no-store')
  })

  r.get('/', async (c) => {
    const auth = admin(c)
    return c.json<{ items: WebhookEndpoint[] }>({ items: await listEndpoints(c.get('deps'), auth.workspaceId) })
  })

  r.post('/', gate, async (c) => {
    const auth = admin(c)
    const body = await parseJson(c, createWebhookRequestSchema)
    const created = await createEndpoint(c.get('deps'), { workspaceId: auth.workspaceId, userId: auth.userId, body })
    return c.json<CreateWebhookResponse>(created, 201)
  })

  r.get('/:id', async (c) => {
    const auth = admin(c)
    return c.json<WebhookEndpoint>(toEndpoint(await loadEndpoint(c.get('deps'), auth.workspaceId, c.req.param('id'))))
  })

  r.patch('/:id', gate, async (c) => {
    const auth = admin(c)
    const body = await parseJson(c, updateWebhookRequestSchema)
    return c.json<WebhookEndpoint>(await updateEndpoint(c.get('deps'), auth.workspaceId, c.req.param('id'), body))
  })

  // Deleting is allowed without the entitlement, so a downgraded workspace can still clean up.
  r.delete('/:id', async (c) => {
    const auth = admin(c)
    await deleteEndpoint(c.get('deps'), auth.workspaceId, c.req.param('id'))
    return c.body(null, 204)
  })

  r.post('/:id/rotate-secret', gate, async (c) => {
    const auth = admin(c)
    return c.json<CreateWebhookResponse>(await rotateSecret(c.get('deps'), auth.workspaceId, c.req.param('id')))
  })

  // Test send: one synchronous attempt of a `webhook.test` event (never retried), logged like any delivery.
  r.post('/:id/test', gate, async (c) => {
    const auth = admin(c)
    const deps = c.get('deps')
    const endpoint = await loadEndpoint(deps, auth.workspaceId, c.req.param('id'))
    const deliveryId = await createTestDelivery(deps, endpoint)
    await attemptDelivery(deps, deliveryId)
    return c.json<WebhookDeliveryDetail>(await deliveryDetail(deps, await loadDelivery(deps, auth.workspaceId, endpoint.id, deliveryId)))
  })

  r.get('/:id/deliveries', async (c) => {
    const auth = admin(c)
    const q = parseQuery(c, webhookDeliveriesQuerySchema)
    return c.json<WebhookDeliveryList>(await listDeliveries(c.get('deps'), auth.workspaceId, c.req.param('id'), q))
  })

  r.get('/:id/deliveries/:deliveryId', async (c) => {
    const auth = admin(c)
    const deps = c.get('deps')
    return c.json<WebhookDeliveryDetail>(await deliveryDetail(deps, await loadDelivery(deps, auth.workspaceId, c.req.param('id'), c.req.param('deliveryId'))))
  })

  // Resend a settled delivery now (the worker picks it up within seconds and retries on failure).
  r.post('/:id/deliveries/:deliveryId/retry', gate, async (c) => {
    const auth = admin(c)
    const deps = c.get('deps')
    const row = await loadDelivery(deps, auth.workspaceId, c.req.param('id'), c.req.param('deliveryId'))
    return c.json<WebhookDeliveryDetail>(await deliveryDetail(deps, await requeueDelivery(deps, row)), 202)
  })

  return r
}
