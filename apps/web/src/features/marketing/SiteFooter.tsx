import { Lock } from 'lucide-react'
import { Link } from 'react-router'
import { useIsCloud } from '../../app/deployment'
import { Logo } from '../../app/Logo'
import { LEGAL_LINKS } from './legal/legalLinks'
import { SELF_HOST_URL, SOURCE_URL, STATUS_URL } from './links'

/** Footer for the public marketing pages (landing, pricing, verify). */
export function SiteFooter() {
  // The legal documents are Quillsign Cloud's; a self-hosted instance must not present them as its own.
  const cloud = useIsCloud()
  return (
    <footer className="qs-site-footer">
      <div className="qs-site-footer-inner">
        <div className="qs-site-footer-brand">
          <Logo />
          <p>The open-source way to get a PDF signed.</p>
        </div>
        <nav aria-label="Product">
          <h2>Product</h2>
          <ul>
            <li>
              <Link to="/">Sign a PDF</Link>
            </li>
            <li>
              <Link to="/envelopes/new">Send for signature</Link>
            </li>
            <li>
              <Link to="/pricing">Pricing</Link>
            </li>
            <li>
              <Link to="/verify">Verify a document</Link>
            </li>
            {STATUS_URL && (
              <li>
                <a href={STATUS_URL}>Status</a>
              </li>
            )}
          </ul>
        </nav>
        <nav aria-label="Open source">
          <h2>Open source</h2>
          <ul>
            {SOURCE_URL && (
              <li>
                <a href={SOURCE_URL}>Source code</a>
              </li>
            )}
            {SELF_HOST_URL && (
              <li>
                <a href={SELF_HOST_URL}>Self-hosting guide</a>
              </li>
            )}
            <li>
              <Link to="/pricing#self-host">Run it on your server</Link>
            </li>
            <li>
              <a href="/api/docs">API reference</a>
            </li>
            <li>
              <span>Licensed under AGPL-3.0</span>
            </li>
          </ul>
        </nav>
        <nav aria-label="Account">
          <h2>Account</h2>
          <ul>
            <li>
              <Link to="/login">Sign in</Link>
            </li>
            <li>
              <Link to="/signup">Create an account</Link>
            </li>
          </ul>
        </nav>
        {cloud && (
          <nav aria-label="Legal">
            <h2>Legal</h2>
            <ul>
              {LEGAL_LINKS.map((l) => (
                <li key={l.to}>
                  <Link to={l.to}>{l.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      <div className="qs-site-footer-bottom">
        <p>{cloud ? `© ${new Date().getFullYear()} Quillsign` : 'Powered by Quillsign, open source under AGPL-3.0'}</p>
        <p className="qs-site-footer-note">
          <Lock size={13} aria-hidden /> Quick Sign runs entirely in your browser. Documents you sign there are never uploaded.
        </p>
      </div>
    </footer>
  )
}
