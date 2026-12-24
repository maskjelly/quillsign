import { SignatureModal } from '../../../components/pdf/SignatureModal'
import type { SavedMark } from '../../../components/pdf/types'
import type { MarkKind } from '../model'
import type { MarkMethod } from '@quillsign/core'

interface Props {
  kind: MarkKind
  name: string
  showRotateHint: boolean
  onCancel: () => void
  onAdopt: (mark: SavedMark, method: MarkMethod) => void
}

const STATEMENT: Record<MarkKind, string> = {
  signature:
    'This is the signature I will use on this document. By adopting it I agree it is my legally binding electronic signature, the same as signing by hand.',
  initials:
    'These are the initials I will use on this document. By adopting them I agree they are my legally binding electronic initials, the same as initialling by hand.',
}

/**
 * "Adopt your signature" (DESIGN.md §5.8.4): the Quick Sign SignatureModal (draw / type / upload) with the
 * adoption statement, Type tab first with the signer's name, no "Remember on this device" (shared devices).
 */
export function AdoptDialog({ kind, name, showRotateHint, onCancel, onAdopt }: Props) {
  return (
    <SignatureModal
      kind={kind}
      title={kind === 'signature' ? 'Adopt your signature' : 'Adopt your initials'}
      confirmLabel={kind === 'signature' ? 'Adopt and sign' : 'Adopt and initial'}
      initialTab="type"
      initialName={name}
      showRemember={false}
      className="qs-sg-adopt"
      statement={
        <>
          <p>{STATEMENT[kind]}</p>
          {showRotateHint && <p className="qs-sg-rotate-hint">Drawing? Turn your phone sideways for more room.</p>}
        </>
      }
      onCancel={onCancel}
      onDone={(mark, _remember, method) => onAdopt(mark, method)}
    />
  )
}
