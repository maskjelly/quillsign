import { SETTINGS_GROUPS, type SettingsContext, type SettingsGroupId, type SettingsSectionDef } from './defineSection'

// Build-time discovery of settings sections (see defineSection.ts). Eager: the metadata drives the sub-nav,
// and the whole settings area is already one lazy route chunk. The ee glob is empty when ee/ is deleted.
type SectionModule = { section?: SettingsSectionDef }
const modules: Record<string, SectionModule> = {
  ...import.meta.glob<SectionModule>('./sections/*.section.tsx', { eager: true }),
  ...import.meta.glob<SectionModule>('../../../../../ee/web/src/settings/**/*.section.tsx', { eager: true }),
}

const GROUP_RANK = new Map<SettingsGroupId, number>(SETTINGS_GROUPS.map((g, i) => [g.id, i]))

function collect(): SettingsSectionDef[] {
  const seen = new Map<string, SettingsSectionDef>()
  for (const [file, mod] of Object.entries(modules)) {
    const s = mod.section
    if (!s) continue
    if (seen.has(s.id)) {
      console.warn(`Settings section "${s.id}" from ${file} ignored: the id is already taken.`)
      continue
    }
    seen.set(s.id, s)
  }
  return [...seen.values()].sort(
    (a, b) => (GROUP_RANK.get(a.group) ?? 99) - (GROUP_RANK.get(b.group) ?? 99) || a.order - b.order || a.label.localeCompare(b.label),
  )
}

/** Every registered section, in nav order. */
export const SETTINGS_SECTIONS: readonly SettingsSectionDef[] = collect()

export const DEFAULT_SECTION = 'profile'

/** Sections visible to this user (a throwing `visible` hides its section rather than breaking settings). */
export function visibleSections(ctx: SettingsContext): SettingsSectionDef[] {
  return SETTINGS_SECTIONS.filter((s) => {
    if (!s.visible) return true
    try {
      return s.visible(ctx)
    } catch {
      return false
    }
  })
}

/** Sections grouped for the sub-nav, empty groups dropped. */
export function groupSections(sections: readonly SettingsSectionDef[]) {
  return SETTINGS_GROUPS.map((g) => ({ ...g, sections: sections.filter((s) => s.group === g.id) })).filter((g) => g.sections.length > 0)
}
