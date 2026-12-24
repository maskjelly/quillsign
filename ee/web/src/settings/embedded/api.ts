import { api } from '../community'

// Embedded signing settings (decision commercial:embedded-signing-api, docs/EMBEDDING.md §1-2).
export interface EmbeddedSettings {
  allowedOrigins: string[]
  maxAllowedOrigins: number
}

export const embeddedKey = ['ee', 'embedded', 'settings'] as const
export const getEmbeddedSettings = () => api.get<EmbeddedSettings>('/ee/embedded/settings')
export const putEmbeddedSettings = (allowedOrigins: string[]) => api.put<EmbeddedSettings>('/ee/embedded/settings', { allowedOrigins })

/**
 * Client-side mirror of the server's origin rules (ee/server/src/embedded/origins.ts) for instant feedback.
 * The server stays authoritative (its 422 per-entry messages win).
 */
export function checkOrigin(input: string): { ok: true; origin: string } | { ok: false; message: string } {
  let s = input.trim().toLowerCase()
  if (s.endsWith('/')) s = s.slice(0, -1)
  s = s.replace(/^https:\/\/([^/]+):443$/, 'https://$1')
  if (!s) return { ok: false, message: 'Enter an origin like https://app.example.com.' }
  if (/^https?:\/\/[^/]+\/./.test(s)) return { ok: false, message: 'Enter an origin without a path, for example https://app.example.com.' }
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(s)) return { ok: true, origin: s }
  if (s.startsWith('http://')) return { ok: false, message: 'Use https. Plain http is allowed only for localhost during development.' }
  const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
  if (new RegExp(`^https://(\\*\\.)?${label}(\\.${label})+(:\\d{1,5})?$`).test(s) || new RegExp(`^https://${label}(:\\d{1,5})?$`).test(s))
    return { ok: true, origin: s }
  return { ok: false, message: 'Enter an origin like https://app.example.com or https://*.example.com.' }
}
