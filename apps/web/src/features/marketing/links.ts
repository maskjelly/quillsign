// Outbound links used by the marketing pages. They differ per deployment (the cloud site, a fork, a
// self-hosted instance), so they come from build-time env and are simply not shown when unset.
//   VITE_SOURCE_URL       public source repository (AGPL: offer the source to network users)
//   VITE_SELF_HOST_URL    self-hosting guide
//   VITE_SALES_URL        where Enterprise enquiries go (https:// or mailto:)
//   VITE_STATUS_URL       service status page, hosted off the app infrastructure (https:// only)
const env = import.meta.env as Record<string, string | undefined>

const url = (value: string | undefined) => {
  const v = value?.trim()
  return v && /^(https:\/\/|mailto:)/.test(v) ? v : null
}

export const SOURCE_URL = url(env.VITE_SOURCE_URL)
export const SELF_HOST_URL = url(env.VITE_SELF_HOST_URL)
export const SALES_URL = url(env.VITE_SALES_URL)
const statusUrl = url(env.VITE_STATUS_URL)
export const STATUS_URL = statusUrl?.startsWith('https://') ? statusUrl : null
