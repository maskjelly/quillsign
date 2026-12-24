import type { OperationSpec } from '../types'

// Plans, entitlements and API keys (docs/ARCHITECTURE.md §10.7, §10.8).

export const platformOperations: OperationSpec[] = [
  {
    method: 'get', path: '/api/entitlements', tag: 'Entitlements', auth: 'user',
    summary: 'Get plan entitlements',
    description: 'Plan, enabled features, limits and current usage of the active workspace. Check this before calling a gated endpoint instead of handling 402.',
    responses: { 200: { json: 'Entitlements', description: 'Entitlements of the workspace.' } },
  },
  {
    method: 'get', path: '/api/plans', tag: 'Entitlements', auth: 'public',
    summary: 'List plans',
    responses: { 200: { json: 'PlansResponse', description: 'The plan catalog.' } },
  },
  {
    method: 'get', path: '/api/api-keys', tag: 'API keys', auth: 'session',
    summary: 'List API keys',
    description: 'Keys of the active workspace. Key management needs a browser session: an API key cannot list, create or revoke keys.',
    responses: { 200: { json: 'ApiKeyList', description: 'Keys (secrets are never returned again).' } },
  },
  {
    method: 'post', path: '/api/api-keys', tag: 'API keys', auth: 'session',
    summary: 'Create an API key',
    description: 'The secret (qs_…) is in the response once. The key acts as its creator within the active workspace.',
    body: { json: 'CreateApiKeyRequest' },
    responses: { 201: { json: 'CreateApiKeyResponse', description: 'The key and its secret.' } },
    errors: ['forbidden'],
  },
  {
    method: 'delete', path: '/api/api-keys/:id', tag: 'API keys', auth: 'session',
    summary: 'Revoke an API key',
    params: { id: { description: 'API key id.' } },
    responses: { 204: { empty: 'Revoked; the key stops working immediately.' } },
    errors: ['forbidden'],
  },
]
