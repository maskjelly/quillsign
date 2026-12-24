import type { Branding } from '@quillsign/core'
import type { ReactNode } from 'react'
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
  return (
    <div className="qs-sg-cardlayout">
      <header className="qs-sg-topbar">
        <BrandMark branding={branding} senderName={senderName} />
      </header>
      <main className={`qs-sg-cardmain${backdrop ? ' has-backdrop' : ''}`}>
        {backdrop}
        <div className="qs-sg-cardcol">{children}</div>
      </main>
      <SignerFooter onDisclosure={onDisclosure} onHelp={onHelp} />
    </div>
  )
}
