import type { ApiKey, CreateApiKeyRequest, CreateApiKeyResponse } from '@quillsign/core'
import { api, seg } from './client'

// docs/ARCHITECTURE.md §10.8 (session only)
export const listApiKeys = () => api.get<{ items: ApiKey[] }>('/api-keys')
export const createApiKey = (body: CreateApiKeyRequest) => api.post<CreateApiKeyResponse>('/api-keys', body)
export const revokeApiKey = (id: string) => api.del(`/api-keys/${seg(id)}`)
