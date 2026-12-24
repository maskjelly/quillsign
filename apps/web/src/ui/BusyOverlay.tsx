import { Spinner } from './Spinner'

/** Blurred overlay with a centred card: spinner + sentence (MVP .busy). Only for blocking actions over ~300ms. */
export function BusyOverlay({ message }: { message: string }) {
  return (
    <div className="qs-busy" role="status" aria-live="assertive">
      <div className="qs-busy__card">
        <Spinner size={18} />
        <span>{message}</span>
      </div>
    </div>
  )
}
