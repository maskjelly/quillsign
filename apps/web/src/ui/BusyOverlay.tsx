import { Spinner } from './Spinner'

/** Blurred paper overlay with a sentence (MVP .busy). Only for blocking actions over ~300ms. */
export function BusyOverlay({ message }: { message: string }) {
  return (
    <div className="qs-busy" role="status" aria-live="assertive">
      <Spinner size={22} />
      <span>{message}</span>
    </div>
  )
}
