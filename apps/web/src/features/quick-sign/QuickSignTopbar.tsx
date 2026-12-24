import { Check, Download, FileText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { AccountMenu } from '../../app/AccountMenu'
import { Logo } from '../../app/Logo'
import { useSession } from '../../lib/session'
import { Button, LinkButton } from '../../ui'

interface DocControls {
  name: string
  /** null while the file is still opening. */
  pageCount: number | null
  canDownload: boolean
  downloading: boolean
  /** Briefly true after a download: the button confirms it. */
  downloaded: boolean
  onClose: () => void
  onDownload: () => void
}

/**
 * Quick Sign's own topbar (the home route has no app shell). Without a document it is the landing
 * header (transparent over paper, solid after scrolling); with one it holds the document controls.
 */
export function QuickSignTopbar({ doc }: { doc: DocControls | null }) {
  const scrolled = useScrolled(8)
  const cls = ['topbar', 'qs-quick-topbar', doc ? 'has-doc' : 'is-landing', scrolled || doc ? 'is-solid' : ''].join(' ')
  return (
    <header className={cls}>
      {doc ? (
        // Already home; a link here would do nothing (or, reloading, silently drop the placed fields).
        <Logo />
      ) : (
        <Link to="/" className="qs-quick-home" aria-label="Quillsign home">
          <Logo />
        </Link>
      )}
      {doc ? <DocumentBar {...doc} /> : <LandingNav />}
    </header>
  )
}

function LandingNav() {
  const { session } = useSession()
  return (
    <nav className="qs-quick-nav" aria-label="Main">
      <Link to="/pricing" className="qs-quick-navlink">
        Pricing
      </Link>
      <Link to="/verify" className="qs-quick-navlink is-wide">
        Verify a document
      </Link>
      <a href="#open-source" className="qs-quick-navlink is-wide">
        Open source
      </a>
      {session ? (
        <LinkButton to="/dashboard" variant="secondary" size="sm">
          Go to dashboard
        </LinkButton>
      ) : (
        <>
          <Link to="/login" className="qs-quick-navlink">
            Sign in
          </Link>
          <LinkButton to="/envelopes/new" variant="secondary" size="sm" className="qs-quick-send">
            Send for signature
          </LinkButton>
        </>
      )}
    </nav>
  )
}

function DocumentBar({ name, pageCount, canDownload, downloading, downloaded, onClose, onDownload }: DocControls) {
  const { session } = useSession()
  return (
    <>
      <div className="qs-quick-doc" title={name}>
        <FileText size={16} strokeWidth={1.75} aria-hidden className="qs-quick-doc__icon" />
        <span className="qs-quick-doc__name">{name}</span>
        <span className="qs-quick-doc__meta">
          {pageCount === null ? 'Opening…' : `${pageCount} page${pageCount === 1 ? '' : 's'}`}
        </span>
      </div>
      <div className="qs-quick-actions">
        <Button variant="secondary" onClick={onClose} disabled={pageCount === null}>
          Close
        </Button>
        <Button
          variant="primary"
          disabled={!canDownload}
          loading={downloading}
          onClick={onDownload}
          aria-keyshortcuts="Meta+S Control+S"
          className={downloaded ? 'qs-quick-download is-done' : 'qs-quick-download'}
          leadingIcon={downloaded ? <Check size={16} strokeWidth={2} aria-hidden /> : <Download size={16} strokeWidth={1.75} aria-hidden />}
        >
          <span>
            {downloaded ? 'Downloaded' : 'Download'}
            {!downloaded && <span className="qs-quick-wide"> signed PDF</span>}
          </span>
        </Button>
        {session && <AccountMenu />}
      </div>
    </>
  )
}

function useScrolled(threshold: number) {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > threshold)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [threshold])
  return scrolled
}
