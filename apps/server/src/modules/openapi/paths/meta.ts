import type { OperationSpec } from '../types'

export const metaOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/health', tag: 'Meta', auth: 'public',
    summary: 'Health check',
    description: 'Liveness probe for load balancers and uptime monitors. Returns the server version and mode.',
    responses: { 200: { json: 'HealthResponse', description: 'The server is up.' } },
  },
  {
    method: 'get', path: '/api/openapi.json', tag: 'Meta', auth: 'public',
    summary: 'OpenAPI document',
    description: 'This API description as OpenAPI 3.1 JSON. Lists only the endpoints this server actually serves (edition and mode aware).',
    responses: { 200: { jsonInline: { type: 'object', description: 'OpenAPI 3.1 document.' }, description: 'The OpenAPI document.' } },
  },
  {
    method: 'get', path: '/api/docs', tag: 'Meta', auth: 'public',
    summary: 'API reference (HTML)',
    description: 'Human-readable reference rendered from the OpenAPI document. Self-contained: no scripts, no external assets.',
    responses: { 200: { jsonInline: { type: 'string', description: 'text/html page.' }, description: 'HTML page.' } },
  },
]
