import type { Deps, EntitlementProvider } from '@quillsign/server/plugin-api'

/**
 * Commercial entitlement provider (docs/ARCHITECTURE.md §9.2). Wraps the community provider:
 * - cloud: delegates (subscription plan or free).
 * - selfhost + QUILLSIGN_LICENSE_KEY: will verify the offline Ed25519 license (task #10) and grant its plan.
 *   Until verification lands, a configured key is reported as not yet verified and the instance runs as Community.
 */
export function createEeEntitlementProvider(deps: Deps, community: EntitlementProvider): EntitlementProvider {
  return {
    async resolve(workspaceId) {
      if (deps.config.mode === 'cloud' || !deps.config.licenseKey) return community.resolve(workspaceId)
      return {
        plan: 'community',
        source: 'community',
        warning: 'License verification is not available in this build yet; running as Community.',
      }
    },
  }
}
