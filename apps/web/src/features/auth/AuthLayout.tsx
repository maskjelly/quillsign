import type { ReactNode } from 'react'
import { FileLock2, Fingerprint, ScrollText, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router'
import { useIsCloud } from '../../app/deployment'
import { Logo } from '../../app/Logo'
import { cx } from '../../ui'
import { LEGAL_LINKS } from '../marketing/legal/legalLinks'
import './auth.css'

export type AuthIconTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

interface AuthLayoutProps {
  title: ReactNode
  lede?: ReactNode
  /** Small icon tile above the title (state screens: verified, expired, invitation...). */
  icon?: ReactNode
  iconTone?: AuthIconTone
  /** Replaces the icon tile (e.g. the invitation's workspace monogram). */
  badge?: ReactNode
  children?: ReactNode
  /** Strip at the bottom of the card ("New to Quillsign? Create an account"). */
  footer?: ReactNode
  /** Hide the Quick Sign note under the card (verify-email, invitation, setup). */
  hideQuickSign?: boolean
}

const TRUST_FACTS = [
  { Icon: ShieldCheck, title: 'Sealed PDFs', text: 'Each completed document carries a tamper-evident digital seal.' },
  { Icon: ScrollText, title: 'Hash-chained audit trail', text: 'Every view and signature is linked to the event before it.' },
  { Icon: Fingerprint, title: 'Anyone can verify', text: 'The public verify page checks a PDF without uploading it.' },
  { Icon: FileLock2, title: 'Open core', text: 'Self-host the same code, or use the hosted service.' },
]

/** Focused card on a quiet background, logo above (DESIGN.md v2 §5.3, §1.4). */
export function AuthLayout({ title, lede, icon, iconTone = 'neutral', badge, children, footer, hideQuickSign }: AuthLayoutProps) {
  const isCloud = useIsCloud()
  return (
    <main className="qs-auth">
      <div className="qs-auth__shell">
      <div className="qs-auth__column">
        <Link to="/" className="qs-auth__logo" aria-label="Quillsign home">
          <Logo />
        </Link>
        <section className="qs-auth__card" aria-labelledby="auth-title">
          <div className="qs-auth__body">
            {badge ??
              (icon && (
                <div className={cx('qs-auth__icon', iconTone !== 'neutral' && `qs-auth__icon--${iconTone}`)} aria-hidden>
                  {icon}
                </div>
              ))}
            <h1 id="auth-title" className="qs-auth__title">
              {title}
            </h1>
            {lede && <p className="qs-auth__lede">{lede}</p>}
            {children}
          </div>
          {footer && <p className="qs-auth__footer">{footer}</p>}
        </section>
        {!hideQuickSign && (
          <p className="qs-auth__aside">
            Just need to sign something? <Link to="/">Use Quick Sign</Link>, no account needed.
          </p>
        )}
      </div>
      <aside className="qs-auth__trust" aria-label="About Quillsign">
        <p className="qs-auth__trust-title">
          Signatures you can prove <span>with evidence sealed into every completed PDF.</span>
        </p>
        <ul>
          {TRUST_FACTS.map(({ Icon, title, text }) => (
            <li key={title}>
              <Icon size={20} strokeWidth={1.5} aria-hidden />
              <div>
                <strong>{title}</strong>
                <span>{text}</span>
              </div>
            </li>
          ))}
        </ul>
      </aside>
      </div>
      <footer className="qs-auth__legal">
        <span>© {new Date().getFullYear()} Quillsign</span>
        {isCloud &&
          LEGAL_LINKS.slice(0, 2).map((l) => (
            <Link key={l.to} to={l.to}>
              {l.label}
            </Link>
          ))}
      </footer>
    </main>
  )
}
