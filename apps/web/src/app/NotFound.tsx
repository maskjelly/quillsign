import { Link } from 'react-router'
import { InProgress } from './InProgress'

export default function NotFound() {
  return (
    <InProgress title="Page not found">
      That link doesn’t lead anywhere. <Link to="/">Go to Quillsign</Link>
    </InProgress>
  )
}
