import { Check, FileText, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx, HashText, ProgressBar, Spinner } from '../../ui'
import { formatBytes } from './hashFile'
import type { CheckedFile } from './types'

export type StepState = 'todo' | 'active' | 'done' | 'failed'

export interface VerifyProgressProps {
  file: CheckedFile
  /** Bytes read so far (reading step). */
  loaded: number
  reading: StepState
  hashing: StepState
  checking: StepState
  sha256?: string
  /** Rendered under the steps (the error notice when the check failed). */
  children?: ReactNode
}

/** The three local-then-remote steps of a check, each with its own state (read, fingerprint, compare). */
export function VerifyProgress({ file, loaded, reading, hashing, checking, sha256, children }: VerifyProgressProps) {
  const pct = file.size ? Math.min(1, loaded / file.size) : 1
  return (
    <section className="qs-verify-card qs-verify-progress" aria-label="Checking the document">
      <FileHeader file={file} />
      <ol className="qs-verify-steps">
        <Step
          state={reading}
          title="Read the file on this device"
          detail={
            reading === 'active' ? (
              <>
                <ProgressBar value={pct} label="Reading the file" />
                <span className="qs-tabular">
                  {formatBytes(loaded)} of {formatBytes(file.size)}
                </span>
              </>
            ) : reading === 'done' ? (
              <span className="qs-tabular">{formatBytes(file.size)} read. The file was not uploaded.</span>
            ) : null
          }
        />
        <Step
          state={hashing}
          title="Compute its SHA-256 fingerprint"
          detail={
            sha256 ? <HashText value={sha256} head={16} tail={16} what="fingerprint" /> : hashing === 'active' ? 'Hashing in your browser…' : null
          }
        />
        <Step
          state={checking}
          title="Compare it with our records"
          detail={
            checking === 'active'
              ? 'Only the fingerprint is sent.'
              : checking === 'failed'
                ? 'The check didn’t finish.'
                : null
          }
        />
      </ol>
      {children}
    </section>
  )
}

export function FileHeader({ file, aside }: { file: CheckedFile; aside?: ReactNode }) {
  return (
    <header className="qs-verify-file">
      <span className="qs-verify-file__icon" aria-hidden>
        <FileText size={18} />
      </span>
      <div className="qs-verify-file__text">
        <strong title={file.name}>{file.name}</strong>
        <span className="qs-tabular">PDF · {formatBytes(file.size)}</span>
      </div>
      {aside}
    </header>
  )
}

function Step({ state, title, detail }: { state: StepState; title: string; detail: ReactNode }) {
  return (
    <li className={cx('qs-verify-step', `is-${state}`)} aria-current={state === 'active' ? 'step' : undefined}>
      <span className="qs-verify-step__marker" aria-hidden>
        {state === 'done' ? <Check size={14} /> : state === 'failed' ? <X size={14} /> : state === 'active' ? <Spinner size={14} /> : null}
      </span>
      <div className="qs-verify-step__body">
        <span className="qs-verify-step__title">
          {title}
          <span className="qs-visually-hidden">
            {state === 'done' ? ' (done)' : state === 'failed' ? ' (failed)' : state === 'active' ? ' (in progress)' : ''}
          </span>
        </span>
        {detail && <div className="qs-verify-step__detail">{detail}</div>}
      </div>
    </li>
  )
}
