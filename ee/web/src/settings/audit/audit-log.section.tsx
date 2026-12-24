import { ScrollText } from 'lucide-react'
import { defineSettingsSection } from '../community'
import { AuditLogSection } from './AuditLogSection'

export const section = defineSettingsSection({
  id: 'audit-log',
  label: 'Audit log',
  description: 'Who did what in this workspace, and when. Export it or stream it to your security tools.',
  group: 'compliance',
  order: 20,
  icon: ScrollText,
  feature: 'org_audit_log',
  component: AuditLogSection,
})
