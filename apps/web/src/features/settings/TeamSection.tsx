import { UserPlus } from 'lucide-react'
import { FeatureGate } from '../../app/FeatureGate'
import { useSession } from '../../lib/session'
import { Button, Card, RecipientAvatar, Select, Table, TextField } from '../../ui'
import { SectionHeader, SettingsGroup } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'team')!
const ROLES = [
  { value: 'admin', label: 'Admin' },
  { value: 'member', label: 'Member' },
  { value: 'viewer', label: 'Viewer' },
]

/** Commercial (Team). Real UI rendered disabled under FeatureGate when not entitled; ee owns the live version. */
export function TeamSection() {
  const { session } = useSession()
  const user = session!.user
  const role = session!.workspaces.find((w) => w.id === session!.activeWorkspaceId)?.role ?? 'owner'
  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <FeatureGate feature="teams" title="Teams" description="Share envelopes and templates with your colleagues, with owner, admin, member and viewer roles.">
        <SettingsGroup title="Invite people">
          <Card>
            <form className="qs-settings__inline-form" onSubmit={(e) => e.preventDefault()}>
              <TextField label="Email" type="email" placeholder="colleague@company.com" fieldClassName="qs-grow" />
              <Select label="Role" options={ROLES} defaultValue="member" />
              <Button type="submit" variant="primary" leadingIcon={<UserPlus aria-hidden />} disabled>
                Invite
              </Button>
            </form>
          </Card>
        </SettingsGroup>
        <SettingsGroup title="Members">
          <Table
            caption="Workspace members"
            rows={[user]}
            rowKey={(u) => u.id}
            columns={[
              {
                key: 'name',
                header: 'Name',
                mobile: 'primary',
                cell: (u) => (
                  <span className="qs-settings__person">
                    <RecipientAvatar name={u.name} email={u.email} colorIndex={7} decorative />
                    <span>
                      <strong>{u.name}</strong>
                      <small>{u.email}</small>
                    </span>
                  </span>
                ),
              },
              { key: 'role', header: 'Role', cell: () => role[0]!.toUpperCase() + role.slice(1) },
              { key: 'status', header: 'Status', cell: () => 'Active' },
            ]}
          />
        </SettingsGroup>
      </FeatureGate>
    </>
  )
}
