import type { QuillsignPlugin } from '@quillsign/server/plugin-api'
import { createEeEntitlementProvider } from './licensing/provider'

/**
 * Quillsign commercial plugin (ee/, Quillsign Commercial License — see ee/LICENSE).
 * Loaded by the community server with a dynamic import when this package is present
 * (apps/server/src/platform/plugins.ts). Mounts routes under /api/ee/* and may replace deps.hooks.
 *
 * Feature folders: ee/server/src/<feature>/{schema,routes,service}.ts. Add a feature's tables to `schema`
 * and its routes inside register(). Gate every commercial route with the entitlements requireFeature().
 */
const plugin: QuillsignPlugin = {
  name: 'quillsign-ee',
  schema: {},
  register(_app, deps) {
    deps.hooks.entitlementProvider = createEeEntitlementProvider(deps, deps.hooks.entitlementProvider)
  },
}

export default plugin
