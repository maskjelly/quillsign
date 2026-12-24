import { KeyRound } from 'lucide-react'
import { defineSettingsSection } from '../community'
import { SsoSection } from './SsoSection'

export const section = defineSettingsSection({
  id: 'sso',
  label: 'Single sign-on',
  description: 'Let people sign in with your company identity provider: Okta, Microsoft Entra ID, Google Workspace or any OpenID Connect provider.',
  group: 'compliance',
  order: 10,
  icon: KeyRound,
  feature: 'sso',
  component: SsoSection,
})
