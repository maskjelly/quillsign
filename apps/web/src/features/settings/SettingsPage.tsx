import { Navigate, useParams } from 'react-router'
import { settingsPath } from '../../app/routes'
import { useSettingsContext } from './kit'
import { DEFAULT_SECTION, visibleSections } from './registry'
import { SectionHeader, SettingsLayout } from './SettingsLayout'

/** /settings and /settings/:section (DESIGN.md §5.9). Sections self-register: see defineSection.ts. */
export default function SettingsPage() {
  const { section } = useParams()
  const ctx = useSettingsContext()
  const sections = visibleSections(ctx)
  const def = sections.find((s) => s.id === (section ?? DEFAULT_SECTION))
  if (!def) return <Navigate to={settingsPath(sections[0]?.id ?? DEFAULT_SECTION)} replace />
  const View = def.component
  return (
    <SettingsLayout active={def.id}>
      <SectionHeader title={def.label} description={def.description} />
      <div className="qs-settings__stack">
        <View key={def.id} />
      </div>
    </SettingsLayout>
  )
}
