import type { TeamSeats } from '@quillsign/core'
import { plural } from '../../../ui'

/** "3 of 5 seats used (2 members, 1 pending invitation)" / "3 seats used, no limit". */
export function seatsText(s: TeamSeats): string {
  const parts = [plural(s.members, 'member')]
  if (s.pendingInvitations) parts.push(plural(s.pendingInvitations, 'pending invitation'))
  const used = s.limit === null ? `${plural(s.used, 'seat')} used, no limit` : `${s.used} of ${plural(s.limit, 'seat')} used`
  return `${used} (${parts.join(', ')}).`
}

export const seatsFull = (s: TeamSeats) => s.limit !== null && s.used >= s.limit
