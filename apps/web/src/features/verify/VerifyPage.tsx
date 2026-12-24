import { Fingerprint, ListOrdered, ShieldCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import type { VerifyResult } from '@quillsign/core'
import { sha256Hex } from '@quillsign/core/hash'
import { isApiClientError, verifyHash } from '../../lib/api'
import { Button, Dropzone } from '../../ui'
import { SiteFooter } from '../marketing/SiteFooter'
import { useDocumentTitle } from '../marketing/useDocumentTitle'
import { VerifyOutcome } from './VerifyOutcome'
import '../marketing/marketing.css'
import './verify.css'

// /verify (DESIGN.md §5.11, PRODUCT.md §6.2): the PDF is hashed in this browser and only its SHA-256
// goes to POST /api/verify. The file itself is never uploaded.

export type VerifyState =
  | { step: 'idle'; error?: string }
  | { step: 'hashing'; name: string }
  | { step: 'checking'; name: string; sha256: string }
  | { step: 'done'; name: string; sha256: string; result: VerifyResult }

const MAX_BYTES = 200 * 1024 * 1024

export default function VerifyPage() {
  const [state, setState] = useState<VerifyState>({ step: 'idle' })
  const run = useRef(0)
  useDocumentTitle('Verify a document · Quillsign')

  const check = async (file: File) => {
    const id = ++run.current
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setState({ step: 'idle', error: 'That isn’t a PDF. Choose the signed PDF or its certificate of completion.' })
      return
    }
    if (file.size > MAX_BYTES) {
      setState({ step: 'idle', error: 'That file is too large to check here.' })
      return
    }
    setState({ step: 'hashing', name: file.name })
    let sha256: string
    try {
      sha256 = await sha256Hex(new Uint8Array(await file.arrayBuffer()))
    } catch {
      if (id === run.current) setState({ step: 'idle', error: 'Couldn’t read that file. Try saving it again and choose the copy.' })
      return
    }
    if (id !== run.current) return
    setState({ step: 'checking', name: file.name, sha256 })
    try {
      const result = await verifyHash({ sha256 })
      if (id === run.current) setState({ step: 'done', name: file.name, sha256, result })
    } catch (err) {
      if (id !== run.current) return
      const message = isApiClientError(err, 'rate_limited')
        ? 'Too many checks from your network in a short time. Wait a minute and try again.'
        : 'We couldn’t reach Quillsign to check the fingerprint. Check your connection and try again.'
      setState({ step: 'idle', error: message })
    }
  }

  const busy = state.step === 'hashing' || state.step === 'checking'

  return (
    <>
      <main className="qs-marketing qs-verify">
        <header className="qs-verify-head">
          <h1>
            Verify a <em>signed document</em>
          </h1>
          <p className="qs-lede">
            Check that a PDF is exactly the file that was signed with this Quillsign service, unchanged down to the last
            byte.
          </p>
        </header>

        <div className="qs-verify-panel">
          {state.step === 'done' ? (
            <>
              <VerifyOutcome name={state.name} sha256={state.sha256} result={state.result} />
              <div className="qs-verify-again">
                <Button variant="secondary" onClick={() => setState({ step: 'idle' })}>
                  Check another file
                </Button>
              </div>
            </>
          ) : (
            <Dropzone
              variant="hero"
              disabled={busy}
              onFiles={(files) => files[0] && void check(files[0])}
              title={
                state.step === 'hashing'
                  ? 'Reading the file on this device…'
                  : state.step === 'checking'
                    ? 'Checking the fingerprint…'
                    : 'Drop a completed PDF to check it'
              }
              hint={busy ? state.name : 'or click to choose a file. The file stays on this device.'}
              error={state.step === 'idle' ? state.error : undefined}
            />
          )}
        </div>

        <section className="qs-section" aria-labelledby="how-title">
          <h2 id="how-title" className="qs-section-title">
            How the check works
          </h2>
          <ul className="qs-facts qs-verify-how">
            <li>
              <Fingerprint size={20} aria-hidden />
              <div>
                <strong>Your browser takes a fingerprint</strong>
                <span>
                  It computes the file’s SHA-256 hash, a 64-character code that changes completely if even one byte of the
                  PDF changes.
                </span>
              </div>
            </li>
            <li>
              <ShieldCheck size={20} aria-hidden />
              <div>
                <strong>Only the fingerprint is sent</strong>
                <span>The document itself is never uploaded. A fingerprint can’t be turned back into the file.</span>
              </div>
            </li>
            <li>
              <ListOrdered size={20} aria-hidden />
              <div>
                <strong>We compare it with our records</strong>
                <span>
                  Every original is fingerprinted when it is sent, and every completed PDF and certificate when signing
                  finishes. A match means the file is identical to the one in the audit trail.
                </span>
              </div>
            </li>
          </ul>
        </section>
      </main>
      <SiteFooter />
    </>
  )
}
