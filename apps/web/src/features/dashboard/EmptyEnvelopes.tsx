import { Archive, CircleCheck, Clock, FilePen, Files, FileText, ListFilter, SearchX } from 'lucide-react'
import { Link } from 'react-router'
import { ROUTES } from '../../app/routes'
import { Button, EmptyState, LinkButton } from '../../ui'
import type { FilterValue } from './filters'

interface Props {
  filter: FilterValue
  query: string
  /** Date/Sender chips are set. */
  filtered: boolean
  onClearSearch: () => void
  onClearFilters: () => void
}

/** Empty states that teach (DESIGN.md §5.5, §1.4.10): one sentence, one action, a pointer to what's next. */
export function EmptyEnvelopes({ filter, query, filtered, onClearSearch, onClearFilters }: Props) {
  if (query)
    return (
      <EmptyState
        icon={<SearchX />}
        title={`No envelopes match “${query}”.`}
        description="Search looks at envelope titles and recipient names and emails."
        action={<Button onClick={onClearSearch}>Clear search</Button>}
      />
    )
  if (filtered)
    return (
      <EmptyState
        icon={<ListFilter />}
        title="No envelopes match these filters."
        description="Widen the date range or include envelopes sent by anyone."
        action={<Button onClick={onClearFilters}>Clear filters</Button>}
      />
    )
  switch (filter) {
    case 'action':
      return (
        <EmptyState
          icon={<CircleCheck />}
          title="Nothing needs your signature."
          description="When someone sends you an envelope, or it’s your turn in one you sent, it shows up here."
          secondary={<Link to={ROUTES.home}>Need to sign a PDF yourself? Use Quick Sign</Link>}
        />
      )
    case 'waiting':
      return (
        <EmptyState
          icon={<Clock />}
          title="Nobody is holding anything up."
          description="Envelopes you sent that still need signatures show up here. Use the row menu to remind a signer."
        />
      )
    case 'completed':
      return (
        <EmptyState
          icon={<FileText />}
          title="Completed envelopes will appear here."
          description="Once everyone has signed, download the signed PDF and its certificate of completion from here."
          secondary={<Link to={ROUTES.verify}>Check a signed PDF on the verify page</Link>}
        />
      )
    case 'drafts':
      return (
        <EmptyState
          icon={<FilePen />}
          title="No drafts."
          description="Envelopes you start but don’t send yet are saved here automatically."
          action={<LinkButton to={ROUTES.newEnvelope} variant="primary">New envelope</LinkButton>}
        />
      )
    case 'closed':
      return (
        <EmptyState
          icon={<Archive />}
          title="No declined, voided or expired envelopes."
          description="If a signer declines or an envelope expires, you’ll find it here with the reason."
        />
      )
    default:
      return (
        <EmptyState
          icon={<Files />}
          title="No envelopes yet"
          description="Send a PDF to one or more people and track it here."
          action={<LinkButton to={ROUTES.newEnvelope} variant="primary">New envelope</LinkButton>}
          secondary={<Link to={ROUTES.home}>Or sign something yourself with Quick Sign</Link>}
        />
      )
  }
}
