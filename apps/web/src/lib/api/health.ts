import type { HealthResponse } from '@quillsign/core'
import { api } from './client'

export const getHealth = () => api.get<HealthResponse>('/health')
