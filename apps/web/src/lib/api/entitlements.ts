import type { Entitlements, PlansResponse } from '@quillsign/core'
import { api } from './client'

// docs/ARCHITECTURE.md §10.7
export const getEntitlements = () => api.get<Entitlements>('/entitlements')
export const listPlans = () => api.get<PlansResponse>('/plans')
