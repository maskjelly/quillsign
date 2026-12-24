import { Link } from 'react-router'
import { LEGAL_LINKS } from '../features/marketing/legal/legalLinks'
import { SELF_HOST_URL, SOURCE_URL, STATUS_URL } from '../features/marketing/links'
import { useIsCloud } from './deployment'
import { Logo } from './Logo'

type FooterLink = { label: string; to?: string; href?: string }
type Col = { head: string; links: FooterLink[] }

/** External links come from build-time env and are left out when unset. */
const ext = (label: string, href: string | null): FooterLink[] => (href ? [{ label, href }] : [])

/**
 * Near-black site footer (design v3 D): Geist Mono uppercase column heads, giant faint wordmark, base row.
 * The Legal column is Quillsign Cloud's documents, so it only shows in cloud mode (decision executive:legal-docs).
 */
export function PublicFooter() {
  const cloud = useIsCloud()
  const cols: Col[] = [
    {
      head: 'Product',
      links: [
        { label: 'Sign a PDF', to: '/' },
        { label: 'Send for signature', to: '/envelopes/new' },
        { label: 'Verify a document', to: '/verify' },
        { label: 'Pricing', to: '/pricing' },
        ...ext('Status', STATUS_URL),
      ],
    },
    {
      head: 'Open source',
      links: [
        ...ext('Source code', SOURCE_URL),
        ...ext('Self-hosting guide', SELF_HOST_URL),
        { label: 'Run it on your server', to: '/pricing#self-host' },
        { label: 'API reference', href: '/api/docs' },
      ],
    },
    {
      head: 'Account',
      links: [
        { label: 'Sign in', to: '/login' },
        { label: 'Create an account', to: '/signup' },
      ],
    },
    ...(cloud ? [{ head: 'Legal', links: LEGAL_LINKS.map((l) => ({ label: l.label, to: l.to })) }] : []),
  ]

  return (
    <footer className="qs-site-footer">
      <div className="qs-site-footer__rail">
        <div className="qs-site-footer__cols">
          {cols.map((c) => (
            <nav key={c.head} aria-label={c.head}>
              <h2 className="qs-site-footer__head">{c.head}</h2>
              <ul>
                {c.links.map((l) => (
                  <li key={l.label}>{l.to ? <Link to={l.to}>{l.label}</Link> : <a href={l.href}>{l.label}</a>}</li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="qs-site-footer__mark" aria-hidden>
          <span className="qs-site-footer__big">
            <Logo wordmark={false} inverse />
            Quillsign
          </span>
        </div>
      </div>
      <div className="qs-site-footer__base">
        <span>{cloud ? `© ${new Date().getFullYear()} Quillsign` : 'Powered by Quillsign'}</span>
        <span>Open source under AGPL-3.0 · Quick Sign never uploads your documents</span>
      </div>
    </footer>
  )
}
