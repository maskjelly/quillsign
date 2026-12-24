import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Logo } from '../../app/Logo'
import './auth.css'

interface AuthLayoutProps {
  title: ReactNode
  lede?: ReactNode
  children: ReactNode
  /** Line under the form inside the card ("Already have an account? Sign in"). */
  footer?: ReactNode
  /** Hide the Quick Sign side note (e.g. on verify-email). */
  hideQuickSign?: boolean
}

/** Centred single card on paper, logo above, serif title (DESIGN.md §5.3). */
export function AuthLayout({ title, lede, children, footer, hideQuickSign }: AuthLayoutProps) {
  return (
    <main className="qs-auth">
      <Link to="/" className="qs-auth__logo" aria-label="Quillsign home">
        <Logo />
      </Link>
      <section className="qs-auth__card" aria-labelledby="auth-title">
        <h1 id="auth-title" className="qs-auth__title">
          {title}
        </h1>
        {lede && <p className="qs-auth__lede">{lede}</p>}
        {children}
        {footer && <p className="qs-auth__footer">{footer}</p>}
      </section>
      {!hideQuickSign && (
        <p className="qs-auth__aside">
          Just need to sign something? <Link to="/">Use Quick Sign</Link>, no account needed.
        </p>
      )}
    </main>
  )
}
