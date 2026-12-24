// Public surface of the settings area for section modules, including commercial ones in ee/web/src/settings.
// See decision frontend:settings-sections and defineSection.ts.
export { defineSettingsSection, SETTINGS_GROUPS } from './defineSection'
export type { SettingsContext, SettingsGroupId, SettingsSectionDef } from './defineSection'
export { FormRow, LockedNotice, RoleNote, SaveFooter, SettingsCard, SettingsRow, useSettingsContext } from './kit'
export type { SaveFooterProps, SettingsCardProps } from './kit'
export { CodeBlock, CodeSample, CopyField, Tag, useCopy } from './devkit'
export type { CodeSampleTab, CopyFieldProps, TagTone } from './devkit'
