import { CircleCheck, Clock, FileText, Inbox, SearchX, Archive, PenLine } from 'lucide-react'
import { Link } from 'react-router'
import { ROUTES } from '../../app/routes'
import { Button, EmptyState, LinkButton } from '../../ui'
import type { FilterValue } from './filters'

/** Specific, calm empty state per filter (DESIGN.md §5.5). */
export function EmptyEnvelopes({ filter, query, onClearSearch }: { filter: FilterValue; query: string; onClearSearch: () => void }) {
  if (query)
    return (
      <EmptyState
        icon={<SearchX />}
        title={`No envelopes match “${query}”.`}
        description="Try a different title, name or email."
        action={<Button onClick={onClearSearch}>Clear search</Button>}
      />
    )
  switch (filter) {
    case 'action':
      return <EmptyState icon={<CircleCheck />} title="Nothing needs your signature." description="When someone sends you an envelope, it shows up here." />
    case 'waiting':
      return <EmptyState icon={<Clock />} title="Nobody is holding anything up." description="Envelopes you sent that still need signatures show up here." />
    case 'completed':
      return <EmptyState icon={<FileText />} title="Completed envelopes will appear here." description="Once everyone has signed, you can download the signed PDF and certificate." />
    case 'drafts':
      return (
        <EmptyState
          icon={<PenLine />}
          title="No drafts."
          description="Envelopes you start but don’t send yet are saved here."
          action={<LinkButton to={ROUTES.newEnvelope} variant="primary">New envelope</LinkButton>}
        />
      )
    case 'closed':
      return <EmptyState icon={<Archive />} title="No declined, voided or expired envelopes." description="If a signer declines or an envelope expires, you’ll find it here." />
    default:
      return (
        <EmptyState
          icon={<Inbox />}
          title="No envelopes yet"
          description="Send a PDF to one or more people and track it here."
          action={<LinkButton to={ROUTES.newEnvelope} variant="primary">New envelope</LinkButton>}
          secondary={<Link to={ROUTES.home}>Or sign something yourself with Quick Sign</Link>}
        />
      )
  }
}
