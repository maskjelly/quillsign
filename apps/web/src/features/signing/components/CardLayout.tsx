import type { Branding } from '@quillsign/core'
import type { ReactNode } from 'react'
import { useEmbedded } from '../embedded'
import { BrandMark } from './BrandMark'
import { SignerFooter } from './SignerFooter'

interface Props {
  branding: Branding | null
  senderName: string
  children: ReactNode
  /** Rendered behind the card (blurred document preview before consent). */
  backdrop?: ReactNode
  onDisclosure?: () => void
  onHelp?: () => void
}

/** Shared frame for every non-document signer screen: brand topbar, centred content, footer line. */
export function CardLayout({ branding, senderName, children, backdrop, onDisclosure, onHelp }: Props) {
  // Embedded sessions (ee): the host page is the chrome, so no brand topbar (docs/EMBEDDING.md §6).
  const embedded = useEmbedded()
  return (
    <div className="qs-sg-cardlayout">
      {!embedded && (
        // is-branded keeps the Quillsign mark in Quill blue when the sender's accent is applied (DESIGN.md §6).
        <header className={`qs-sg-topbar${branding?.accentColor ? ' is-branded' : ''}`}>
          <BrandMark branding={branding} senderName={senderName} />
        </header>
      )}
      <main className={`qs-sg-cardmain${backdrop ? ' has-backdrop' : ''}`}>
        {backdrop}
        <div className="qs-sg-cardcol">{children}</div>
      </main>
      <SignerFooter onDisclosure={onDisclosure} onHelp={onHelp} whiteLabel={branding?.whiteLabel === true} />
    </div>
  )
}
