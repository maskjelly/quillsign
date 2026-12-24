import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useDeploymentMode } from '../../../app/deployment'
import { Notice } from '../../../ui'
import { SiteFooter } from '../SiteFooter'
import { useDocumentTitle } from '../useDocumentTitle'
import { InlineNodes, LegalBlocks } from './LegalMarkdown'
import { LEGAL_LINKS } from './legalLinks'
import { parseLegalMarkdown } from './markdown'
import '../marketing.css'
import './legal.css'

/** Documents with at least this many sections get a table of contents. */
const TOC_MIN_SECTIONS = 4

/** Shared layout for /terms, /privacy and /esign-disclosure; `source` is the docs/legal file, imported at build time. */
export function LegalDocumentPage({ source, path }: { source: string; path: string }) {
  const doc = useMemo(() => parseLegalMarkdown(source), [source])
  const mode = useDeploymentMode()
  useDocumentTitle(`${doc.title} · Quillsign`)
  useScrollToHash()
  const hasToc = doc.sections.length >= TOC_MIN_SECTIONS
  const active = useActiveSection(hasToc ? doc.sections.map((s) => s.id) : [])
  const others = LEGAL_LINKS.filter((l) => l.to !== path)

  return (
    <>
      <main className={hasToc ? 'qs-legal qs-legal--toc' : 'qs-legal'}>
        <article className="qs-legal__article" aria-labelledby="legal-title">
          <header className="qs-legal__header">
            <p className="qs-legal__eyebrow">Legal</p>
            <h1 id="legal-title">{doc.title}</h1>
          </header>

          {mode === 'selfhost' && (
            <Notice tone="info" title="This server is not Quillsign Cloud" className="qs-legal__notice">
              This page shows the document for Quillsign Cloud, the hosted service. This server is run by its own
              operator, so this document does not apply here. Ask the operator for their own terms and privacy policy.
            </Notice>
          )}

          {doc.draftNotice && (
            <Notice tone="warning" className="qs-legal__notice qs-legal__draft">
              {doc.draftNotice.map((p, i) => (
                <p key={i}>
                  <InlineNodes nodes={p} />
                </p>
              ))}
              {doc.placeholders.length > 0 && (
                <p>
                  {doc.placeholders.length} {doc.placeholders.length === 1 ? 'placeholder is' : 'placeholders are'} still
                  open on this page, highlighted like <mark className="qs-legal__placeholder">THIS_ONE</mark>.
                </p>
              )}
            </Notice>
          )}

          {hasToc && (
            <details className="qs-legal__toc-inline">
              <summary>On this page</summary>
              <TocList sections={doc.sections} active={active} />
            </details>
          )}

          <div className="qs-legal__body">
            <LegalBlocks blocks={doc.blocks} />
          </div>

          <nav className="qs-legal__related" aria-label="Other legal documents">
            <h2>Other documents</h2>
            <ul>
              {others.map((l) => (
                <li key={l.to}>
                  <Link to={l.to}>{l.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </article>

        {hasToc && (
          <aside className="qs-legal__toc" aria-label="On this page">
            <p className="qs-legal__toc-title">On this page</p>
            <TocList sections={doc.sections} active={active} />
          </aside>
        )}
      </main>
      <SiteFooter />
    </>
  )
}

function TocList({ sections, active }: { sections: { id: string; text: string }[]; active: string | null }) {
  return (
    <ol className="qs-legal__toc-list">
      {sections.map((s) => (
        <li key={s.id}>
          <a href={`#${s.id}`} aria-current={s.id === active ? 'location' : undefined}>
            {s.text}
          </a>
        </li>
      ))}
    </ol>
  )
}

/** Scroll to #section on load (react-router does not), e.g. /privacy#subprocessors. */
function useScrollToHash() {
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'start' })
  }, [hash])
}

/** The h2 section currently at the top of the viewport, for highlighting the table of contents. */
function useActiveSection(ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null)
  const key = ids.join(' ')
  useEffect(() => {
    if (!key || typeof IntersectionObserver === 'undefined') return
    const headings = key
      .split(' ')
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => !!el)
    const update = () => {
      let current: string | null = null
      for (const h of headings) if (h.getBoundingClientRect().top <= 120) current = h.id
      setActive(current ?? headings[0]?.id ?? null)
    }
    const observer = new IntersectionObserver(update, { rootMargin: '0px 0px -60% 0px' })
    headings.forEach((h) => observer.observe(h))
    update()
    return () => observer.disconnect()
  }, [key])
  return active
}
