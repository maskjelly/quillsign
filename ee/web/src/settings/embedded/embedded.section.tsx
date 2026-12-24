import { AppWindow } from 'lucide-react'
import { defineSettingsSection } from '../community'
import { EmbeddedSection } from './EmbeddedSection'

export const section = defineSettingsSection({
  id: 'embedded',
  label: 'Embedded signing',
  description: 'Let signers sign inside your own app or website instead of following an email link.',
  group: 'developers',
  order: 30,
  icon: AppWindow,
  feature: 'embedded_signing',
  component: EmbeddedSection,
})
