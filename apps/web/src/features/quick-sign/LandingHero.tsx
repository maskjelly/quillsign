import { Lock } from 'lucide-react'
import { forwardRef } from 'react'
import { Dropzone } from '../../ui'
import { useMediaQuery } from './useMediaQuery'

/** Above-the-fold Quick Sign hero (MVP landing, DESIGN.md §5.1): the drop zone is the primary action. */
export const LandingHero = forwardRef<HTMLDivElement, { onFile: (f: File) => void; busy: boolean }>(function LandingHero(
  { onFile, busy },
  ref,
) {
  const phone = useMediaQuery('(max-width: 760px)')
  return (
    <main className="landing qs-quick-hero" ref={ref}>
      <h1>
        Sign any PDF. <em>Properly.</em>
      </h1>
      <p className="lede">
        No printing, no scanning, no pasting screenshots into Word. Drop in a document, add your signature, download it
        signed.
      </p>
      <Dropzone
        variant="hero"
        className="qs-quick-dropzone"
        disabled={busy}
        onFiles={(files) => files[0] && onFile(files[0])}
        title={busy ? 'Opening…' : phone ? 'Choose a PDF' : 'Drop a PDF here'}
        hint={phone ? 'It opens right here on your phone' : 'or click to choose a file'}
      />
      <ol className="steps">
        <li>
          <b>1</b> Open the PDF you were sent
        </li>
        <li>
          <b>2</b> Draw, type, or photograph your signature
        </li>
        <li>
          <b>3</b> Click where it goes, then download
        </li>
      </ol>
      <p className="privacy center">
        <Lock size={14} aria-hidden /> Your document never leaves this device. Nothing is uploaded.
      </p>
    </main>
  )
})
