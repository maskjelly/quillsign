import type { Branding, UpdateBrandingRequest } from '@quillsign/core'
import { api } from './client'

// docs/ARCHITECTURE.md §10.9 (ee routes; community UI shows them gated by FeatureGate)
export const getBranding = () => api.get<Branding>('/ee/branding')
export const updateBranding = (body: UpdateBrandingRequest) => api.put<Branding>('/ee/branding', body)
export function uploadBrandingLogo(file: Blob, filename: string) {
  const form = new FormData()
  form.append('file', file, filename)
  return api.post<Branding>('/ee/branding/logo', form)
}
export const deleteBrandingLogo = () => api.del<Branding>('/ee/branding/logo')
