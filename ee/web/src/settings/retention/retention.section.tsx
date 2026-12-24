import { Archive } from 'lucide-react'
import { defineSettingsSection } from '../community'
import { RetentionSection } from './RetentionSection'

export const section = defineSettingsSection({
  id: 'retention',
  label: 'Retention',
  description: 'How long Quillsign keeps the files of finished envelopes, and which envelopes are on legal hold.',
  group: 'compliance',
  order: 30,
  icon: Archive,
  feature: 'retention_policies',
  component: RetentionSection,
})
