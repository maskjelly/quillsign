import type { TemplateRole } from '@quillsign/core'
import { RecipientAvatar } from '../../ui'

/** Template roles as small chips in their recipient colours ("Client", "Landlord"); cc roles in gray. */
export function RoleChips({ roles }: { roles: TemplateRole[] }) {
  const sorted = [...roles].sort((a, b) => a.routingOrder - b.routingOrder)
  return (
    <ul className="qst-roles" aria-label="Roles">
      {sorted.map((r) => (
        <li key={r.id} className={`qst-role-chip${r.role === 'cc' ? ' is-cc' : ''}`} title={r.role === 'cc' ? `${r.name} · gets a copy` : `${r.name} · signs`}>
          <RecipientAvatar name={r.name} colorIndex={r.colorIndex} decorative dashed={r.role === 'cc'} />
          <span>{r.name}</span>
        </li>
      ))}
    </ul>
  )
}
