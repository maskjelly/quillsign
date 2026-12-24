import { extractSeal } from '@quillsign/core/pdf/signature'
import { Fingerprint, ListChecks, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { checkSeal, getSealCertificate, isApiClientError, verifyHash } from '../../lib/api'
import { Button, Dropzone, Notice } from '../../ui'
import { SiteFooter } from '../marketing/SiteFooter'
import { useDocumentTitle } from '../marketing/useDocumentTitle'
import { fingerprint, readFileBytes } from './hashFile'
import type { CheckedFile, SealState, VerifyError, VerifyState } from './types'
import { VerifyOutcome, verdictField } from './VerifyOutcome'
import { VerifyProgress, type StepState } from './VerifyProgress'
import '../marketing/marketing.css'
import './verify.css'

// /verify (DESIGN.md §5.12, PRODUCT.md §6.2): the PDF is hashed in this browser and its SHA-256 goes to
// POST /api/verify. The file itself is never uploaded: for the PAdES seal, the last signature is read here and only
// its CMS and the SHA-256 of the bytes it covers go to POST /api/verify/seal.

export type { VerifyState } from './types'

const MAX_BYTES = 200 * 1024 * 1024

const ERRORS = {
  notPdf: { title: 'That isn’t a PDF.', message: 'Choose the signed PDF or its certificate of completion.' },
  tooLarge: { title: 'That file is too large to check here.', message: 'Files up to 200 MB can be checked in the browser.' },
  unreadable: { title: 'Couldn’t read that file.', message: 'Try saving it again and choose the copy.' },
  rateLimited: {
    title: 'Too many checks from your network.',
    message: 'Wait a minute and try again. The fingerprint is kept, so the file isn’t read again.',
  },
  offline: {
    title: 'We couldn’t reach Quillsign.',
    message: 'Check your connection and try again. The fingerprint is kept, so the file isn’t read again.',
  },
} satisfies Record<string, VerifyError>

export default function VerifyPage() {
  const [state, setState] = useState<VerifyState>({ step: 'idle' })
  const [seal, setSeal] = useState<SealState>({ status: 'checking' })
  const run = useRef(0)
  useDocumentTitle('Verify a document · Quillsign')

  const lookup = async (id: number, file: CheckedFile, sha256: string) => {
    setState({ step: 'checking', file, sha256 })
    try {
      const result = await verifyHash({ sha256 })
      if (id === run.current) setState({ step: 'done', file, sha256, result, checkedAt: new Date().toISOString() })
    } catch (err) {
      if (id !== run.current) return
      setState({ step: 'failed', file, sha256, error: isApiClientError(err, 'rate_limited') ? ERRORS.rateLimited : ERRORS.offline })
    }
  }

  const sealCheck = async (id: number, bytes: Uint8Array) => {
    setSeal({ status: 'checking' })
    let found: Awaited<ReturnType<typeof extractSeal>>
    try {
      found = await extractSeal(bytes)
    } catch {
      found = { kind: 'invalid' }
    }
    if (id !== run.current) return
    if (found.kind !== 'signature') {
      // Decided on this device: nothing is sent.
      const result = { verdict: found.kind, signer: null, certificateSha256: null, message: '' }
      return setSeal({ status: 'done', result, selfSigned: null })
    }
    const [res, cert] = await Promise.allSettled([checkSeal(found.request), getSealCertificate()])
    if (id !== run.current) return
    if (res.status === 'rejected') return setSeal({ status: 'unavailable' })
    setSeal({ status: 'done', result: res.value, selfSigned: cert.status === 'fulfilled' ? cert.value.selfSigned : null })
  }

  const check = async (picked: File) => {
    const id = ++run.current
    if (picked.type !== 'application/pdf' && !picked.name.toLowerCase().endsWith('.pdf')) {
      setState({ step: 'idle', error: ERRORS.notPdf })
      return
    }
    if (picked.size > MAX_BYTES) {
      setState({ step: 'idle', error: ERRORS.tooLarge })
      return
    }
    const file: CheckedFile = { name: picked.name, size: picked.size }
    setState({ step: 'reading', file, loaded: 0 })
    setSeal({ status: 'checking' })
    let sha256: string
    try {
      const bytes = await readFileBytes(
        picked,
        (loaded) => id === run.current && setState({ step: 'reading', file, loaded }),
        () => id !== run.current,
      )
      if (!bytes || id !== run.current) return
      setState({ step: 'hashing', file })
      void sealCheck(id, bytes)
      sha256 = await fingerprint(bytes)
    } catch {
      if (id === run.current) setState({ step: 'idle', error: ERRORS.unreadable })
      return
    }
    if (id !== run.current) return
    await lookup(id, file, sha256)
  }

  const reset = () => {
    run.current++
    setState({ step: 'idle' })
  }

  return (
    <>
      <main className="qs-marketing qs-verify">
        <div className="qs-verify-rails">
        <header className="qs-verify-head">
          <p className="qs-verify-eyebrow">
            <ShieldCheck size={14} aria-hidden />
            Document verification
          </p>
          <h1>Verify a document</h1>
          <p className="qs-verify-lede">
            Drop a completed PDF to check it against our records. It’s hashed in your browser; the file isn’t uploaded.
          </p>
        </header>

        <div className={`qs-verify-field is-${verdictField(state, seal)}`}>
          <div className="qs-verify-panel" aria-live="polite">
            <Panel state={state} seal={seal} onFile={(f) => void check(f)} onRetry={retry} onReset={reset} />
          </div>
        </div>

        <section className="qs-verify-how" aria-labelledby="how-title">
          <h2 id="how-title">How the check works</h2>
          <ol>
            <li>
              <span className="qs-verify-how__icon" aria-hidden>
                <Fingerprint size={18} />
              </span>
              <div>
                <strong>Your browser takes a fingerprint</strong>
                <span>
                  It computes the file’s SHA-256 hash, a 64-character code that changes completely if even one byte of the
                  PDF changes.
                </span>
              </div>
            </li>
            <li>
              <span className="qs-verify-how__icon" aria-hidden>
                <ShieldCheck size={18} />
              </span>
              <div>
                <strong>Only the fingerprint is sent</strong>
                <span>
                  The document itself is never uploaded. A fingerprint can’t be turned back into the file. Only the
                  seal’s signature data is checked with our server.
                </span>
              </div>
            </li>
            <li>
              <span className="qs-verify-how__icon" aria-hidden>
                <ListChecks size={18} />
              </span>
              <div>
                <strong>We compare it with our records</strong>
                <span>
                  Every original is fingerprinted when it is sent, and every completed PDF and certificate when signing
                  finishes. A match means the file is identical to the one in the audit trail.
                </span>
              </div>
            </li>
          </ol>
        </section>
        </div>
      </main>
      <SiteFooter />
    </>
  )

  function retry() {
    if (state.step !== 'failed') return
    void lookup(++run.current, state.file, state.sha256)
  }
}

function Panel({
  state, seal, onFile, onRetry, onReset,
}: { state: VerifyState; seal: SealState; onFile: (f: File) => void; onRetry: () => void; onReset: () => void }) {
  switch (state.step) {
    case 'idle':
      return (
        <div className="qs-verify-drop">
          <Dropzone
            variant="panel"
            onFiles={(files) => files[0] && onFile(files[0])}
            title="Drop a completed PDF to check it"
            hint="or click to choose a file. The file stays on this device."
          />
          {state.error && (
            <Notice tone="error" title={state.error.title}>
              {state.error.message}
            </Notice>
          )}
          <ul className="qs-verify-assurances">
            <li>SHA-256, computed on this device</li>
            <li>The file is never uploaded</li>
            <li>PDF up to 200 MB</li>
          </ul>
        </div>
      )
    case 'done':
      return (
        <VerifyOutcome
          file={state.file}
          sha256={state.sha256}
          result={state.result}
          checkedAt={state.checkedAt}
          seal={seal}
          actions={
            <Button variant="secondary" onClick={onReset}>
              Check another file
            </Button>
          }
        />
      )
    default: {
      const s = steps(state)
      return (
        <VerifyProgress
          file={state.file}
          loaded={state.step === 'reading' ? state.loaded : state.file.size}
          sha256={state.step === 'checking' || state.step === 'failed' ? state.sha256 : undefined}
          {...s}
        >
          {state.step === 'failed' && (
            <div className="qs-verify-progress__error">
              <Notice tone="error" title={state.error.title}>
                {state.error.message}
              </Notice>
              <div className="qs-verify-progress__actions">
                <Button variant="secondary" onClick={onReset}>
                  Choose another file
                </Button>
                <Button variant="primary" onClick={onRetry}>
                  Try again
                </Button>
              </div>
            </div>
          )}
        </VerifyProgress>
      )
    }
  }
}

function steps(state: Exclude<VerifyState, { step: 'idle' | 'done' }>): { reading: StepState; hashing: StepState; checking: StepState } {
  switch (state.step) {
    case 'reading':
      return { reading: 'active', hashing: 'todo', checking: 'todo' }
    case 'hashing':
      return { reading: 'done', hashing: 'active', checking: 'todo' }
    case 'checking':
      return { reading: 'done', hashing: 'done', checking: 'active' }
    case 'failed':
      return { reading: 'done', hashing: 'done', checking: 'failed' }
  }
}
