import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'

export interface BreadcrumbItem {
  label: string
  to?: string
}

/** "Envelopes / Lease renewal" (DESIGN.md §4.6). The last item is the current page. */
export function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Breadcrumb" className="qs-breadcrumb">
      <ol>
        {items.map((item, i) => {
          const last = i === items.length - 1
          return (
            <li key={`${item.label}-${i}`}>
              {item.to && !last ? <Link to={item.to}>{item.label}</Link> : <span aria-current={last ? 'page' : undefined}>{item.label}</span>}
              {!last && <ChevronRight className="qs-breadcrumb__sep" aria-hidden />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
