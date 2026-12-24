import {
  ArrowRight,
  BadgeCheck,
  Code2,
  Fingerprint,
  Hash,
  KeyRound,
  ListOrdered,
  Lock,
  Mail,
  MonitorSmartphone,
  Scale,
  ScrollText,
  Server,
  ShieldCheck,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button, LinkButton } from '../../ui'
import { CertificatePreview } from './landing/CertificatePreview'
import { DevCode } from './landing/DevCode'
import { PricingTeaser } from './landing/PricingTeaser'
import { ProductShot } from './landing/ProductShot'
import { SELF_HOST_URL, SOURCE_URL } from './links'
import { SiteFooter } from './SiteFooter'
import './marketing.css'

// Marketing sections shown under the Quick Sign hero on / when no document is open (DESIGN.md v2
// §5.1, §1.4 point 12). Part of the client-only home page: must never import lib/api.
export function LandingSections({ onChooseFile }: { onChooseFile?: () => void }) {
  return (
    <>
      <div className="qs-landing">
        <TrustStrip />
        <PrivacySection />
        <SendSection />
        <EvidenceSection />
        <DeveloperSection />
        <div className="qs-lp-container">
          <PricingTeaser />
          <LegalSection />
          <section className="qs-cta" aria-labelledby="cta-title">
            <h2 id="cta-title" className="qs-lp-title">
              Your next PDF, signed in a minute.
            </h2>
            <p className="qs-lp-lede">Start with Quick Sign for free. Create an account when you need others to sign.</p>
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
      </div>
      <SiteFooter />
    </>
  )
}

function Feature({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <li className="qs-feature">
      <span className="qs-feature-icon" aria-hidden>
        <Icon size={18} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
    </li>
  )
}

function TrustStrip() {
  const items: [LucideIcon, string][] = [
    [Code2, 'Open source, AGPL-3.0'],
    [Hash, 'SHA-256 document fingerprints'],
    [ListOrdered, 'Tamper-evident audit trail'],
    [Scale, 'Simple e-signatures under ESIGN, UETA and eIDAS'],
  ]
  return (
    <div className="qs-lp-container">
      <ul className="qs-trust" aria-label="Built for trust">
        {items.map(([Icon, label]) => (
          <li key={label}>
            <Icon size={16} aria-hidden />
            {label}
          </li>
        ))}
      </ul>
    </div>
  )
}

function PrivacySection() {
  return (
    <section className="qs-lp-section qs-lp-container qs-privacy" aria-labelledby="privacy-title">
      <div className="qs-lp-head">
        <p className="qs-eyebrow">Quick Sign</p>
        <h2 id="privacy-title" className="qs-lp-title">
          Your PDF stays on your device.
        </h2>
        <p className="qs-lp-lede">
          Quick Sign opens, signs and saves the document inside your browser. There is no upload step to skip, because there
          is no upload at all. Close the tab and nothing is left anywhere but your downloads folder.
        </p>
      </div>
      <ul className="qs-features qs-features--3">
        <Feature icon={Lock} title="Nothing is uploaded">
          The file never leaves this device, so there is nothing for us to store, read or lose.
        </Feature>
        <Feature icon={BadgeCheck} title="No account, no watermark">
          Free for everyone, with no limit on documents or pages.
        </Feature>
        <Feature icon={Fingerprint} title="Your signature, only if you say so">
          Tick “remember” and it is saved in this browser alone. Otherwise it is gone when you leave.
        </Feature>
      </ul>
    </section>
  )
}

function SendSection() {
  return (
    <section className="qs-lp-section qs-send" id="send" aria-labelledby="send-title">
      <div className="qs-lp-container">
        <div className="qs-lp-head qs-lp-head--split">
          <div>
            <p className="qs-eyebrow">Send for signature</p>
            <h2 id="send-title" className="qs-lp-title">
              Need someone else to sign?
            </h2>
            <p className="qs-lp-lede">
              Send a document to one person or twenty. Quillsign guides each of them through it and hands everyone the same
              signed copy at the end.
            </p>
          </div>
          <LinkButton to="/envelopes/new" variant="primary" trailingIcon={<ArrowRight size={16} aria-hidden />}>
            Send for signature
          </LinkButton>
        </div>
        <ProductShot />
        <ul className="qs-features qs-features--3 qs-send-features">
          <Feature icon={Mail} title="Send to anyone">
            Signers get a private link by email. No account, no app, no fee for them. Set an order, or let everyone sign at
            once.
          </Feature>
          <Feature icon={MonitorSmartphone} title="Guided signing">
            Each signer is walked from field to field with a single “Next” button, on a phone as easily as on a laptop.
            Nobody hunts for a missing box.
          </Feature>
          <Feature icon={ScrollText} title="Proof for everyone">
            When the last person signs, every party receives the completed PDF with a certificate of completion and the full
            audit trail.
          </Feature>
        </ul>
      </div>
    </section>
  )
}

function EvidenceSection() {
  return (
    <section className="qs-lp-section qs-lp-container qs-evidence" aria-labelledby="evidence-title">
      <div className="qs-evidence-visual">
        <CertificatePreview />
      </div>
      <div>
        <p className="qs-eyebrow">Evidence</p>
        <h2 id="evidence-title" className="qs-lp-title">
          Evidence you can check.
        </h2>
        <p className="qs-lp-lede">
          A signature is only as good as the record behind it. Every envelope keeps one that anybody can follow.
        </p>
        <ul className="qs-features qs-features--2">
          <Feature icon={Hash} title="Fingerprinted documents">
            A SHA-256 hash of each original is frozen when you send it, and the signed copy gets one too.
          </Feature>
          <Feature icon={ListOrdered} title="Tamper-evident audit trail">
            Every view, consent and signature is chained to the one before it, so a gap or an edit shows.
          </Feature>
          <Feature icon={ShieldCheck} title="Consent on record">
            Signers agree to sign electronically first, and we store exactly which wording they agreed to.
          </Feature>
          <Feature icon={BadgeCheck} title="Verify any copy">
            Drop a PDF on the <Link to="/verify">verify page</Link> to see whether it is the exact file that was signed. Only
            its fingerprint is sent.
          </Feature>
        </ul>
      </div>
    </section>
  )
}

function DeveloperSection() {
  return (
    <section className="qs-dev" id="open-source" aria-labelledby="oss-title">
      <div className="qs-lp-container qs-dev-inner">
        <div className="qs-dev-copy">
          <p className="qs-eyebrow">Open source and developers</p>
          <h2 id="oss-title" className="qs-lp-title">
            Open source. Yours to run.
          </h2>
          <p className="qs-lp-lede">
            The complete signing product is published under the AGPL-3.0 license: Quick Sign, accounts, envelopes, multiple
            signers, the certificate, the audit trail and the API. Read every line that touches your documents, and never be
            locked in.
          </p>
          <ul className="qs-dev-points">
            <li>
              <KeyRound size={16} aria-hidden />
              <span>
                <b>REST API with keys.</b> Everything the app does, from creating envelopes to downloading certificates.
              </span>
            </li>
            <li>
              <Webhook size={16} aria-hidden />
              <span>
                <b>Signed webhooks.</b> Hear about every signature as it happens, verified with HMAC.
              </span>
            </li>
            <li>
              <Server size={16} aria-hidden />
              <span>
                <b>Self-host in minutes.</b> One Node process and a data folder. No limits on your own server.
              </span>
            </li>
          </ul>
          <div className="qs-dev-actions">
            {SOURCE_URL && (
              <LinkButton href={SOURCE_URL} variant="secondary">
                View the source
              </LinkButton>
            )}
            <a className="qs-dev-link" href="/api/docs">
              API reference <ArrowRight size={14} aria-hidden />
            </a>
            {SELF_HOST_URL ? (
              <a className="qs-dev-link" href={SELF_HOST_URL}>
                Self-hosting guide <ArrowRight size={14} aria-hidden />
              </a>
            ) : (
              <Link className="qs-dev-link" to="/pricing#self-host">
                Self-hosting options <ArrowRight size={14} aria-hidden />
              </Link>
            )}
          </div>
        </div>
        <DevCode />
      </div>
    </section>
  )
}

function LegalSection() {
  return (
    <section className="qs-lp-section qs-lp-legal" aria-labelledby="legal-title">
      <h2 id="legal-title" className="qs-lp-legal-title">
        What electronic signatures are good for
      </h2>
      <div className="qs-lp-legal-cols">
        <p>
          Quillsign produces simple electronic signatures. In the United States the ESIGN Act and UETA say a signature cannot
          be refused just because it is electronic; the EU recognizes them under eIDAS and the UK under its own law. That
          covers most everyday agreements: offer letters, leases, contractor agreements, consent forms, quotes and purchase
          orders.
        </p>
        <p>
          Some documents still need ink, witnesses or a notary, such as wills, many family-law and court documents, deeds and
          some property transfers, and certain notices required by law. Check what your document needs before you sign it
          electronically. This is general information, not legal advice.
        </p>
      </div>
    </section>
  )
}
