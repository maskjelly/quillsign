import type { SignerField } from '@quillsign/core'
import { RotateCw } from 'lucide-react'
import { PdfPage } from '../../../components/pdf/PdfPage'
import { Button } from '../../../ui'
import type { SigningDraft } from '../model'
import { SignerFieldBox } from './SignerFieldBox'
import type { LoadedDoc } from './usePdfs'

interface Props {
  docs: LoadedDoc[]
  /** All fields in reading order (DOM order = Tab order = "Next" order). */
  ordered: SignerField[]
  scale: number
  draft: SigningDraft
  currentId: string | null
  arrival: number
  sheetInput: boolean
  onActivate: (f: SignerField) => void
  onFocusField: (f: SignerField) => void
  onText: (f: SignerField, value: string) => void
  onClear: (f: SignerField) => void
  onEnter: (f: SignerField) => void
  senderName: string
}

/** Text-line placeholders on a page whose PDF is still loading (layout matches the final page: no shift). */
export function PageSkeleton() {
  return (
    <div className="qs-sg-page-lines" aria-hidden>
      {['38%', '92%', '86%', '90%', '64%', '', '30%', '94%', '88%', '72%', '', '34%', '90%', '82%'].map((w, i) =>
        w ? <span key={i} className="qs-skeleton" style={{ width: w }} /> : <i key={i} />,
      )}
    </div>
  )
}

/** Every document of the request, page by page, with the signer's field layer on each page. */
export function DocumentPages({ docs, ordered, scale, draft, currentId, arrival, ...handlers }: Props) {
  if (!scale) return null
  const multi = docs.length > 1
  return (
    <>
      {docs.map(({ info, pdf, error, retry }, di) => (
        <section key={info.id} className="qs-sg-doc" aria-label={multi ? `Document ${di + 1} of ${docs.length}: ${info.filename}` : info.filename}>
          {multi && (
            <h2 className="qs-sg-doc-title">
              <span>
                Document {di + 1} of {docs.length}
              </span>{' '}
              {info.filename}
            </h2>
          )}
          {error ? (
            <div className="qs-sg-doc-error" role="alert">
              <p>Couldn't load this document. Check your connection and try again.</p>
              <Button leadingIcon={<RotateCw size={16} aria-hidden />} onClick={retry}>
                Try again
              </Button>
            </div>
          ) : (
            info.pages.map((size, pi) => {
              const layer = ordered
                .filter((f) => f.documentId === info.id && f.page === pi)
                .map((f) => (
                  <SignerFieldBox key={f.id} field={f} scale={scale} pageWidth={size.width} draft={draft} current={f.id === currentId} arrival={arrival} {...handlers} />
                ))
              const label = `Page ${pi + 1} of ${info.pages.length}`
              return pdf ? (
                <PdfPage key={pi} pdf={pdf} index={pi} size={size} scale={scale} eager={pi < 2} pinchZoom label={label}>
                  {layer}
                </PdfPage>
              ) : (
                <div key={pi} className="page-block qs-pdf-page-block">
                  <div className="page loading qs-on-page qs-sg-page-skeleton" style={{ width: size.width * scale, height: size.height * scale }}>
                    <PageSkeleton />
                    {layer}
                  </div>
                  <div className="page-label">{label}</div>
                </div>
              )
            })
          )}
        </section>
      ))}
    </>
  )
}
