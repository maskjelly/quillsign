import { ArrowRight, BadgeCheck, Fingerprint, Hash, ListOrdered, Lock, Mail, MonitorSmartphone, ScrollText, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router'
import { Button, LinkButton } from '../../ui'
import { CertificatePreview } from './landing/CertificatePreview'
import { PricingTeaser } from './landing/PricingTeaser'
import { SelfHostCommand } from './landing/SelfHostCommand'
import { SELF_HOST_URL, SOURCE_URL } from './links'
import { SiteFooter } from './SiteFooter'
import './marketing.css'

// Marketing sections shown under the Quick Sign hero on / when no document is open (DESIGN.md §5.1).
// Part of the client-only home page: must never import lib/api.
export function LandingSections({ onChooseFile }: { onChooseFile?: () => void }) {
  return (
    <>
      <div className="qs-marketing qs-landing">
        <PrivacySection />
        <SendSection />
        <EvidenceSection />
        <OpenSourceSection />
        <PricingTeaser />
        <LegalSection />
        <section className="qs-cta-band" aria-labelledby="cta-title">
          <h2 id="cta-title">
            Your next PDF, <em>signed in a minute.</em>
          </h2>
          <div className="qs-cta-actions">
            {onChooseFile && (
              <Button variant="primary" size="lg" onClick={onChooseFile}>
                Sign a PDF now
              </Button>
            )}
            <LinkButton to="/envelopes/new" variant="secondary" size="lg">
              Send for signature
            </LinkButton>
          </div>
        </section>
      </div>
      <SiteFooter />
    </>
  )
}

function PrivacySection() {
  return (
    <section className="qs-section qs-privacy-band" aria-labelledby="privacy-title">
      <div className="qs-privacy-copy">
        <p className="qs-overline">Quick Sign</p>
        <h2 id="privacy-title" className="qs-section-title">
          Your PDF stays on your device
        </h2>
        <p className="qs-section-lede">
          Quick Sign opens, signs and saves the document inside your browser. There is no upload step to skip, because
          there is no upload at all. Close the tab and nothing is left anywhere but your downloads folder.
        </p>
      </div>
      <ul className="qs-facts">
        <li>
          <Lock size={20} aria-hidden />
          <div>
            <strong>Nothing is uploaded</strong>
            <span>The file never leaves this device, so there is nothing for us to store, read or lose.</span>
          </div>
        </li>
        <li>
          <BadgeCheck size={20} aria-hidden />
          <div>
            <strong>No account, no watermark</strong>
            <span>Free for everyone, with no limit on documents or pages.</span>
          </div>
        </li>
        <li>
          <Fingerprint size={20} aria-hidden />
          <div>
            <strong>Your signature, only if you say so</strong>
            <span>Tick "remember" and it is saved in this browser alone. Otherwise it is gone when you leave.</span>
          </div>
        </li>
      </ul>
    </section>
  )
}

function SendSection() {
  return (
    <section className="qs-section" id="send" aria-labelledby="send-title">
      <h2 id="send-title" className="qs-display-title">
        Need someone else to sign?
      </h2>
      <p className="qs-section-lede">
        Send a document to one person or twenty. Quillsign guides each of them through it and hands everyone the same
        signed copy at the end.
      </p>
      <div className="qs-cards">
        <article className="qs-feature-card">
          <Mail size={22} aria-hidden />
          <h3>Send to anyone</h3>
          <p>
            Signers get a private link by email. No account, no app, no fee for them. Set an order, or let everyone sign
            at once.
          </p>
        </article>
        <article className="qs-feature-card">
          <MonitorSmartphone size={22} aria-hidden />
          <h3>Guided signing</h3>
          <p>
            Each signer is walked from field to field with a single "Next" button, on a phone as easily as on a laptop.
            Nobody hunts for a missing box.
          </p>
        </article>
        <article className="qs-feature-card">
          <ScrollText size={22} aria-hidden />
          <h3>Proof for everyone</h3>
          <p>
            When the last person signs, every party receives the completed PDF with a certificate of completion and the
            full audit trail.
          </p>
        </article>
      </div>
      <div className="qs-section-actions">
        <LinkButton to="/envelopes/new" variant="secondary" trailingIcon={<ArrowRight size={16} aria-hidden />}>
          Send for signature
        </LinkButton>
      </div>
    </section>
  )
}

function EvidenceSection() {
  return (
    <section className="qs-section qs-evidence" aria-labelledby="evidence-title">
      <CertificatePreview />
      <div>
        <h2 id="evidence-title" className="qs-section-title">
          Evidence you can check
        </h2>
        <p className="qs-section-lede">
          A signature is only as good as the record behind it. Every envelope keeps one that anybody can follow.
        </p>
        <ul className="qs-facts">
          <li>
            <Hash size={20} aria-hidden />
            <div>
              <strong>Fingerprinted documents</strong>
              <span>A SHA-256 hash of each original is frozen when you send it, and the signed copy gets one too.</span>
            </div>
          </li>
          <li>
            <ListOrdered size={20} aria-hidden />
            <div>
              <strong>A tamper-evident audit trail</strong>
              <span>Every view, consent and signature is chained to the one before it, so a gap or an edit shows.</span>
            </div>
          </li>
          <li>
            <ShieldCheck size={20} aria-hidden />
            <div>
              <strong>Consent on record</strong>
              <span>Signers agree to sign electronically first, and we store exactly which wording they agreed to.</span>
            </div>
          </li>
          <li>
            <BadgeCheck size={20} aria-hidden />
            <div>
              <strong>Verify any copy</strong>
              <span>
                Drop a PDF on the <Link to="/verify">verify page</Link> to see whether it is the exact file that was
                signed. Only its fingerprint is sent.
              </span>
            </div>
          </li>
        </ul>
      </div>
    </section>
  )
}

function OpenSourceSection() {
  return (
    <section className="qs-section qs-oss" id="open-source" aria-labelledby="oss-title">
      <div>
        <h2 id="oss-title" className="qs-display-title">
          Open source. <em>Yours to run.</em>
        </h2>
        <p className="qs-section-lede">
          The complete signing product is published under the AGPL-3.0 license: Quick Sign, accounts, envelopes,
          multiple signers, the certificate, the audit trail and the API. Run it on your own server with no limits, read
          every line that touches your documents, and never be locked in.
        </p>
        <div className="qs-section-actions">
          {SOURCE_URL && (
            <LinkButton href={SOURCE_URL} variant="secondary">
              View the source
            </LinkButton>
          )}
          {SELF_HOST_URL ? (
            <LinkButton href={SELF_HOST_URL} variant="link">
              Self-hosting guide
            </LinkButton>
          ) : (
            <LinkButton to="/pricing#self-host" variant="link">
              Self-hosting options
            </LinkButton>
          )}
        </div>
      </div>
      <SelfHostCommand />
    </section>
  )
}

function LegalSection() {
  return (
    <section className="qs-section qs-legal" aria-labelledby="legal-title">
      <h2 id="legal-title" className="qs-section-title">
        What electronic signatures are good for
      </h2>
      <div className="qs-legal-cols">
        <p>
          Quillsign produces simple electronic signatures. In the United States the ESIGN Act and UETA say a signature
          cannot be refused just because it is electronic; the EU recognizes them under eIDAS and the UK under its own
          law. That covers most everyday agreements: offer letters, leases, contractor agreements, consent forms, quotes
          and purchase orders.
        </p>
        <p>
          Some documents still need ink, witnesses or a notary, such as wills, many family-law and court documents,
          deeds and some property transfers, and certain notices required by law. Check what your document needs before
          you sign it electronically. This is general information, not legal advice.
        </p>
      </div>
    </section>
  )
}
