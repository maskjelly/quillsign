import { Minus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Logo } from '../../app/Logo'
import { useSession } from '../../lib/session'
import { Button, IconButton, LinkButton } from '../../ui'

interface DocControls {
  name: string
  scale: number
  canDownload: boolean
  downloading: boolean
  onZoom: (delta: number) => void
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

function DocumentBar({ name, scale, canDownload, downloading, onZoom, onClose, onDownload }: DocControls) {
  return (
    <>
      <div className="doc-name" title={name}>
        {name}
      </div>
      <div className="zoom" role="group" aria-label="Zoom">
        <IconButton label="Zoom out" onClick={() => onZoom(-0.2)} tooltipPlacement="bottom">
          <Minus size={16} />
        </IconButton>
        <span aria-live="polite">{Math.round(scale * 100)}%</span>
        <IconButton label="Zoom in" onClick={() => onZoom(0.2)} tooltipPlacement="bottom">
          <Plus size={16} />
        </IconButton>
      </div>
      <Button variant="secondary" onClick={onClose}>
        Close
      </Button>
      <Button variant="primary" disabled={!canDownload} loading={downloading} onClick={onDownload}>
        Download<span className="qs-quick-wide">signed PDF</span>
      </Button>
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
