import type { ComponentType } from 'react'
import { Navigate, useParams } from 'react-router'
import { settingsPath } from '../../app/routes'
import { ApiKeysSection } from './ApiKeysSection'
import { BillingSection } from './BillingSection'
import { BrandingSection } from './BrandingSection'
import { ProfileSection } from './ProfileSection'
import { DEFAULT_SECTION, SECTIONS } from './sections'
import { SecuritySection } from './SecuritySection'
import { SettingsLayout } from './SettingsLayout'
import { SignatureSection } from './SignatureSection'
import { TeamSection } from './TeamSection'
import { WebhooksSection } from './WebhooksSection'

const VIEWS: Record<string, ComponentType> = {
  profile: ProfileSection,
  signature: SignatureSection,
  team: TeamSection,
  branding: BrandingSection,
  'api-keys': ApiKeysSection,
  webhooks: WebhooksSection,
  billing: BillingSection,
  security: SecuritySection,
}

/** /settings and /settings/:section (DESIGN.md §5.9). Owner: frontend-shell (#30). */
export default function SettingsPage() {
  const { section } = useParams()
  const id = section ?? DEFAULT_SECTION
  const View = VIEWS[id]
  if (!View || !SECTIONS.some((s) => s.id === id)) return <Navigate to={settingsPath(DEFAULT_SECTION)} replace />
  return (
    <SettingsLayout active={id}>
      <View />
    </SettingsLayout>
  )
}
