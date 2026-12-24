import { Link } from 'react-router'
import { Logo } from '../../app/Logo'
import { SELF_HOST_URL, SOURCE_URL } from './links'

/** Footer for the public marketing pages (landing, pricing, verify). */
export function SiteFooter() {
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
      </div>
      <p className="qs-site-footer-note">
        Quick Sign runs entirely in your browser. Documents you sign there are never uploaded.
      </p>
    </footer>
  )
}
