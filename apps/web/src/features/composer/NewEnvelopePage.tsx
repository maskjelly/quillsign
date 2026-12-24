import { useQueryClient } from '@tanstack/react-query'
import { FileText, Lock } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { editEnvelopePath } from '../../app/routes'
import { createEnvelope, deleteEnvelope, documentFileUrl, isApiClientError } from '../../lib/api'
import { openPdf } from '../../lib/pdf'
import { Button, Card, Dropzone, Notice, Stepper } from '../../ui'
import { envelopeKey } from '../envelope/queries'
import { STEPS } from './validation'
import { ComposerBar } from './ComposerBar'
import { peekDocument, takeDocument, type HandoffDocument } from './handoff'
import { checkFile, rebuildLockedPdf, titleFromFilename, UploadError, uploadPdf } from './upload'
import './composer.css'

/**
 * /envelopes/new — step 1 before a draft exists. The draft is created on the first upload (so merely
 * opening this page never leaves empty drafts behind), then the builder continues at /envelopes/:id/edit.
 * Also receives a PDF handed over from Quick Sign, after an explicit confirmation to upload it.
 */
export default function NewEnvelopePage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [handoff, setHandoff] = useState<HandoffDocument | null>(() => peekDocument())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<UploadError | null>(null)
  const [locked, setLocked] = useState<{ filename: string; bytes: Uint8Array } | null>(null)

  const start = async (docs: { filename: string; bytes: Uint8Array }[]) => {
    setBusy(true)
    setError(null)
    setLocked(null)
    let envelopeId: string | null = null
    let uploaded = 0
    try {
      const env = await createEnvelope({ title: titleFromFilename(docs[0]!.filename) })
      envelopeId = env.id
      for (const d of docs) {
        const info = await uploadPdf(env.id, d.bytes, d.filename)
        uploaded++
        void openPdf(d.bytes).then((pdf) => queryClient.setQueryData(['pdf', documentFileUrl(env.id, info.id)], pdf), () => undefined)
      }
      await queryClient.invalidateQueries({ queryKey: envelopeKey(env.id) })
      void queryClient.invalidateQueries({ queryKey: ['envelopes'] })
      navigate(`${editEnvelopePath(env.id)}?step=documents`, { replace: true })
    } catch (err) {
      // Some files made it: continue in the builder, where the rest can be added again.
      if (envelopeId && uploaded > 0) {
        navigate(`${editEnvelopePath(envelopeId)}?step=documents`, { replace: true })
        return
      }
      // Don't leave an empty draft behind when the very first upload failed.
      if (envelopeId) void deleteEnvelope(envelopeId).catch(() => undefined)
      const e = err instanceof UploadError ? err : new UploadError('other', isApiClientError(err) ? err.message : 'Couldn’t start the envelope. Try again.')
      setError(e)
      if (e.kind === 'encrypted' && docs.length === 1) setLocked(docs[0]!)
      setBusy(false)
    }
  }

  const onFiles = async (files: File[]) => {
    for (const f of files) {
      const bad = checkFile(f)
      if (bad) {
        setError(new UploadError(bad.kind, `${f.name}: ${bad.message}`))
        return
      }
    }
    const docs = await Promise.all(files.map(async (f) => ({ filename: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
    await start(docs)
  }

  const rebuild = async () => {
    if (!locked) return
    setBusy(true)
    try {
      const bytes = await rebuildLockedPdf(locked.bytes)
      await start([{ filename: locked.filename, bytes }])
    } catch {
      setError(new UploadError('invalid', 'Couldn’t rebuild this PDF. Try exporting it again from the app that made it.'))
      setBusy(false)
    }
  }

  return (
    <div className="qsc-composer">
      <ComposerBar
        title="New envelope"
        status={null}
        onBack={() => navigate('/dashboard')}
        stepper={<Stepper label="Envelope steps" steps={STEPS.map((s, i) => ({ label: s.label, state: i === 0 ? 'current' : 'upcoming' }))} />}
        actions={
          <Button variant="primary" disabled>
            Next
          </Button>
        }
      />
      <div className="qsc-body step-documents">
        <div className="qsc-step-page qsc-documents">
          {handoff ? (
            <Card className="qsc-handoff" padding="lg" aria-labelledby="qsc-handoff-title">
              <div>
                <h1 id="qsc-handoff-title">Send this PDF for signature?</h1>
                <div className="qsc-handoff-file">
                  <FileText size={20} aria-hidden />
                  <strong>{handoff.filename}</strong>
                </div>
                <p>
                  To send it to other people, Quillsign uploads it to your account. Quick Sign never uploads anything; this only happens
                  because you chose to send it.
                </p>
                {error && <Notice tone="error">{error.message}</Notice>}
                <div className="qsc-handoff-actions">
                  <Button
                    variant="primary"
                    loading={busy}
                    onClick={() => {
                      const doc = takeDocument() ?? handoff
                      void start([{ filename: doc.filename, bytes: doc.bytes }])
                    }}
                  >
                    Upload and continue
                  </Button>
                  <Button
                    variant="subtle"
                    disabled={busy}
                    onClick={() => {
                      takeDocument()
                      setHandoff(null)
                    }}
                  >
                    Use a different PDF
                  </Button>
                </div>
                <p className="qsc-handoff-privacy">
                  <Lock size={13} aria-hidden /> Stored privately in your workspace. Only the people you send it to can open it.
                </p>
              </div>
            </Card>
          ) : (
            <>
              <div className="qsc-step-head">
                <h1>Add the documents to sign</h1>
                <p>Upload one or more PDFs. Next you’ll add the people who sign them.</p>
              </div>
              <Dropzone
                variant="panel"
                multiple
                className="qsc-dropzone"
                onFiles={(f) => void onFiles(f)}
                disabled={busy}
                title={busy ? 'Uploading…' : 'Drop a PDF here'}
                hint="or click to choose a file · PDF, up to 25 MB"
              />
              {error && (
                <Notice
                  tone="error"
                  action={
                    locked ? (
                      <Button size="sm" variant="secondary" loading={busy} onClick={() => void rebuild()}>
                        Rebuild and upload
                      </Button>
                    ) : undefined
                  }
                >
                  {error.message}
                </Notice>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
