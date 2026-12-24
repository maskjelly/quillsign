// The one place ee/web reaches into the community web app (apps/web/src). Route modules are compiled by
// the web app's Vite build (apps/web/src/app/ee.ts), so these are the same module instances it uses.
export * from '../../../apps/web/src/ui'
export { api, isApiClientError, ApiClientError } from '../../../apps/web/src/lib/api'
export { useSession, useFeature } from '../../../apps/web/src/lib/session'
export { FeatureGate } from '../../../apps/web/src/app/FeatureGate'
export { ROUTES, envelopePath } from '../../../apps/web/src/app/routes'
