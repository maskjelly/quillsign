// The community web code the commercial settings sections build on, imported through one file so the
// relative paths into apps/web live in a single place. ee/ may import community code; never the reverse.
export * from '../../../../apps/web/src/ui'
export { api, buildUrl, isApiClientError, seg, ApiClientError } from '../../../../apps/web/src/lib/api'
export { useSession, useEntitlements } from '../../../../apps/web/src/lib/session'
export { FeatureGate } from '../../../../apps/web/src/app/FeatureGate'
export { envelopePath } from '../../../../apps/web/src/app/routes'
export {
  defineSettingsSection,
  FormRow,
  RoleNote,
  SaveFooter,
  SettingsCard,
  SettingsRow,
  useSettingsContext,
  type SettingsCardProps,
} from '../../../../apps/web/src/features/settings/public'
