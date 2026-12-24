import { ANNUAL_FREE_MONTHS, PLANS } from '@quillsign/core/plans'
import {
  AppWindow,
  Archive,
  BadgeCheck,
  Bell,
  Brush,
  Calendar,
  ChartLine,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Clock,
  Code,
  Download,
  FileCheck2,
  FilePenLine,
  FileSearch,
  FileText,
  Fingerprint,
  GitBranch,
  HardDrive,
  IdCard,
  KeyRound,
  LayoutTemplate,
  Link as LinkIcon,
  ListOrdered,
  Lock,
  MessageSquare,
  Palette,
  PenLine,
  Plug,
  Plus,
  ScrollText,
  Send,
  SendHorizontal,
  Server,
  Signature,
  SquareCheck,
  Stamp,
  Type,
  Upload,
  UserX,
  Users,
  UsersRound,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Cube, Cursor, FakeQr, IsoLattice, Nib, SignatureInk } from './landing/LandingArt'
import { SALES_URL, SELF_HOST_URL, SOURCE_URL } from './links'
import { SiteFooter } from './SiteFooter'
import './marketing.css'

// Marketing sections shown under the Quick Sign hero on / when no document is open (design v3 D,
// design/v3/d-reference/landing.html). Part of the client-only home page: must never import lib/api.
export function LandingSections({ onChooseFile }: { onChooseFile?: () => void }) {
  return (
    <>
      <div className="lp-scope qs-landing">
        <TrustGrid />
        <Joint />
        <Products />
        <Joint />
        <Bento />
        <Joint />
        <Lifecycle />
        <Joint />
        <Evidence />
        <Joint />
        <OpenSource />
        <Joint />
        <Pricing onChooseFile={onChooseFile} />
        <Joint />
        <Security />
        <Joint />
        <Faq />
        <Joint />
        <section className="lp-panel lp-white" aria-labelledby="cta-title">
          <div className="lp-cta">
            <h2 id="cta-title" className="lp-h1">
              Your next signature is one PDF away
            </h2>
            <p className="lp-lede">
              Open a PDF, sign it, download it. When you need other people to sign, send an envelope and watch it complete.
            </p>
            <div className="lp-row">
              <SignNow onChooseFile={onChooseFile} />
              <Link className="lp-btn lp-btn-lg" to="/envelopes/new">
                Send for signature
              </Link>
            </div>
          </div>
        </section>
        <div style={{ height: 'var(--lp-gap-h)' }} />
      </div>
      <SiteFooter />
      {onChooseFile && (
        <button type="button" className="lp-scope lp-launcher" aria-label="Sign a PDF" onClick={onChooseFile}>
          <span className="lp-lbl" aria-hidden>
            Sign a PDF
          </span>
          <Signature />
        </button>
      )}
    </>
  )
}

function SignNow({ onChooseFile, block }: { onChooseFile?: () => void; block?: boolean }) {
  const cls = `lp-btn lp-btn-lg${block ? ' lp-btn-block' : ' lp-btn-primary'}`
  return onChooseFile ? (
    <button type="button" className={cls} onClick={onChooseFile}>
      Sign a PDF now
    </button>
  ) : (
    <Link className={cls} to="/">
      Sign a PDF now
    </Link>
  )
}

const Joint = () => (
  <div className="lp-joint" aria-hidden>
    <i />
  </div>
)

/** External link when configured, otherwise an in-app route. */
function Out({ href, to, className, children }: { href: string | null; to: string; className?: string; children: ReactNode }) {
  return href ? (
    <a className={className} href={href}>
      {children}
    </a>
  ) : (
    <Link className={className} to={to}>
      {children}
    </Link>
  )
}

/* ───────── Trust facts grid ───────── */
const TRUST: { icon: LucideIcon; label: string; plus?: boolean; cls?: string }[] = [
  { icon: GitBranch, label: 'Open source AGPL-3.0', plus: true },
  { icon: Fingerprint, label: 'SHA-256 fingerprints' },
  { icon: ScrollText, label: 'Tamper-evident audit trail', plus: true },
  { icon: Stamp, label: 'Sealed PDFs' },
  { icon: FileCheck2, label: 'Works on any PDF', plus: true },
  { icon: UserX, label: 'No account to sign', cls: 'lp-last-row lp-hide-m lp-keep-m' },
  { icon: HardDrive, label: 'Nothing uploaded', plus: true, cls: 'lp-last-row lp-hide-m' },
  { icon: ListOrdered, label: 'Signer order', cls: 'lp-last-row lp-hide-m' },
  { icon: Webhook, label: 'REST API & webhooks', plus: true, cls: 'lp-last-row lp-hide-m' },
  { icon: Server, label: 'Self-host with Docker', cls: 'lp-last-row lp-hide-m' },
]

function TrustGrid() {
  return (
    <div className="lp-rail">
      <ul className="lp-trust" aria-label="What you get">
        {TRUST.map(({ icon: Icon, label, plus, cls }) => (
          <li key={label} className={`lp-trust-cell ${cls ?? ''}`}>
            {plus && <span className="lp-plus" aria-hidden />}
            <Icon aria-hidden />
            {label}
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ───────── Three products + founder note ───────── */
function Products() {
  return (
    <section className="lp-panel" aria-labelledby="products-title">
      <div className="lp-pad">
        <h2 id="products-title" className="lp-h2">
          Sign it yourself or send it to anyone{' '}
          <span className="lp-muted">with one product for quick signatures, signing workflows and proof that holds up</span>
        </h2>
        <div className="lp-iso-grid">
          <Link className="lp-iso-card" to="/">
            <div className="lp-iso-art">
              <IsoLattice />
              <Cube colors={['#c8158f', '#8f0566', '#fe6737', '#fe8a5f']} glyph="nib" />
            </div>
            <h3 className="lp-h3">
              Quick Sign <ChevronRight aria-hidden />
            </h3>
            <p>Open a PDF, sign it and download it in the browser. Free, no account, nothing uploaded.</p>
          </Link>
          <Link className="lp-iso-card" to="/envelopes/new">
            <div className="lp-iso-art">
              <IsoLattice />
              <Cube colors={['#3a50c9', '#2436a0', '#59a7de', '#8cc5ee']} glyph="send" />
            </div>
            <h3 className="lp-h3">
              Send for signature <ChevronRight aria-hidden />
            </h3>
            <p>Upload PDFs, add signers in order, place fields and send. Signers need no account.</p>
          </Link>
          <Link className="lp-iso-card" to="/verify">
            <div className="lp-iso-art">
              <IsoLattice />
              <Cube colors={['#f7ab2a', '#ec9a13', '#b0067e', '#b0067e']} glyph="shield" />
            </div>
            <h3 className="lp-h3">
              Verify a signed PDF <ChevronRight aria-hidden />
            </h3>
            <p>Drop in any Quillsign PDF to check its fingerprint, seal and audit trail in seconds.</p>
          </Link>
        </div>
      </div>
      <div className="lp-pad" style={{ borderTop: '1px solid var(--qs-line)', background: 'var(--qs-surface)' }}>
        <div className="lp-story">
          <div>
            <div className="lp-stat">Why we built it</div>
            <div className="lp-stat-l">A note from the founder</div>
            <blockquote>
              “I always had trouble signing documents properly. Printing, signing, scanning, emailing, for one line of ink.{' '}
              <span className="lp-muted">
                So we made signing a PDF take less time than finding a pen, and made the proof something anyone can check.”
              </span>
            </blockquote>
            <div className="lp-who">
              <span className="lp-av">
                <Nib style={{ color: '#fff' }} />
              </span>
              <div>
                <b>Quillsign founder</b>
                <span>Open-source e-signatures</span>
              </div>
            </div>
          </div>
          <div className="lp-story-art" aria-hidden>
            <div className="lp-field lp-field-orange">
              <div className="lp-ui-card" style={{ width: 290, padding: 18 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--qs-fill)', display: 'grid', placeItems: 'center' }}>
                    <FileText />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--qs-font-display)', fontWeight: 500, fontSize: 14 }}>Lease renewal.pdf</div>
                    <div style={{ fontSize: 12, color: 'var(--qs-grey)' }}>Signed by 2 of 2 · Sealed</div>
                  </div>
                  <span className="lp-pill lp-green">Completed</span>
                </div>
                <div
                  style={{
                    marginTop: 14,
                    paddingTop: 12,
                    borderTop: '1px solid var(--qs-line)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="lp-muted">Fingerprint</span>
                    <span className="lp-mono" style={{ fontSize: 11.5 }}>9f3a…c21e</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="lp-muted">Audit events</span>
                    <span>14, chain intact</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="lp-barline" />
          </div>
        </div>
      </div>
    </section>
  )
}

/* ───────── Feature bento ───────── */
const bigChip: CSSProperties = { height: 42, padding: '0 18px', fontSize: 14 }
const DRAW_INK =
  'M8 62C18 30 26 14 32 18s-4 44 4 44 14-36 22-36-2 28 8 28 12-20 18-20 0 16 8 16 10-24 18-24-6 26 6 26c8 0 12-10 20-10s8 8 16 8 16-12 28-12c10 0 18 4 44 0'

function Tt({ title, children }: { title: string; children: ReactNode }) {
  return (
    <h3 className="lp-tt">
      {title} <span className="lp-muted">{children}</span>
    </h3>
  )
}

function Bento() {
  return (
    <section className="lp-panel" aria-labelledby="bento-title">
      <div className="lp-pad">
        <h2 id="bento-title" className="lp-h2">
          Everything between “please sign” and a signed PDF.{' '}
          <span className="lp-muted">Quick signatures for you, signing workflows for everyone else, in one place.</span>
        </h2>

        <div className="lp-bento lp-c2">
          <div className="lp-cell">
            <Tt title="Quick Sign">keeps your PDF on your device. Nothing is uploaded, ever.</Tt>
            <div className="lp-art" aria-hidden>
              <div className="lp-fade-x" style={{ display: 'flex', gap: 10, justifyContent: 'center', margin: '0 -32px' }}>
                <span className="lp-chip" style={{ ...bigChip, color: 'var(--qs-grey-400)' }}><FileText />Lease renewal.pdf</span>
                <span className="lp-chip lp-on" style={bigChip}><FilePenLine />Consulting Agreement.pdf</span>
                <span className="lp-chip" style={{ ...bigChip, color: 'var(--qs-grey-400)' }}><FileText />W-9 form.pdf</span>
              </div>
              <div className="lp-frag lp-fade-b lp-w410" style={{ margin: '28px auto 0', padding: '14px 20px 0', height: 250 }}>
                <ol className="lp-num-list">
                  <li><span>1.</span><span>Open the PDF. It renders right here in the browser.</span></li>
                  <li><span>2.</span><span>Draw, type or photograph your signature.</span></li>
                  <li><span>3.</span><span>Place it on any page, with initials, text or a date.</span></li>
                  <li>
                    <span>4.</span>
                    <span>
                      Download the signed PDF{' '}
                      <span className="lp-tok"><HardDrive />0 bytes uploaded</span>
                    </span>
                  </li>
                  <li><span>5.</span><span>Close the tab. Nothing is kept.</span></li>
                </ol>
              </div>
            </div>
          </div>
          <div className="lp-cell">
            <Tt title="Draw">with your trackpad, type it, or hand off to your phone with a QR code.</Tt>
            <div className="lp-art" style={{ display: 'flex', justifyContent: 'center', gap: 16 }} aria-hidden>
              <div className="lp-frag" style={{ width: 300, height: 250, overflow: 'hidden', flex: 'none' }}>
                <div style={{ display: 'flex', gap: 4, padding: 10, borderBottom: '1px solid var(--qs-line)' }}>
                  <span className="lp-chip lp-on" style={{ height: 28 }}>Draw</span>
                  <span className="lp-chip" style={{ height: 28, borderColor: 'transparent' }}>Type</span>
                  <span className="lp-chip" style={{ height: 28, borderColor: 'transparent' }}>Phone</span>
                </div>
                <div style={{ position: 'relative', height: 150, margin: 14, border: '1px dashed var(--qs-grey-300)', borderRadius: 8, background: 'var(--qs-canvas)' }}>
                  <SignatureInk
                    viewBox="0 0 240 90"
                    d={DRAW_INK}
                    width={2.2}
                    className="lp-draw-ink"
                  />
                  <div style={{ position: 'absolute', left: 14, right: 14, bottom: 22, borderTop: '1px solid var(--qs-line)' }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 14px', fontSize: 12, color: 'var(--qs-grey)' }}>
                  <span>Clear</span>
                  <span style={{ color: 'var(--qs-ink)', fontWeight: 500 }}>Use signature</span>
                </div>
              </div>
              <div className="lp-frag lp-qr-frag" style={{ width: 150, height: 200, padding: 14, textAlign: 'center', alignSelf: 'center', flex: 'none' }}>
                <FakeQr />
                <div style={{ fontSize: 12, fontWeight: 500, marginTop: 12 }}>Sign on your phone</div>
                <div style={{ fontSize: 11, color: 'var(--qs-grey)', marginTop: 4 }}>Scan to draw with your finger</div>
              </div>
            </div>
          </div>
        </div>

        <div className="lp-bento lp-c2">
          <div className="lp-cell">
            <Tt title="Envelopes">send one or many PDFs to every signer, in the order you choose.</Tt>
            <div className="lp-art" aria-hidden>
              <div className="lp-frag lp-fade-r" style={{ marginRight: -60, borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderBottom: 0, height: '100%' }}>
                <div className="lp-frag-h">
                  Recipients <span className="lp-muted" style={{ fontSize: 13, fontFamily: 'var(--qs-font-sans)', fontWeight: 400 }}>Signer order on</span>
                </div>
                <div className="lp-frag-row lp-frag-th">
                  <span style={{ width: 28 }}>#</span><span style={{ width: 70 }}>Status</span><span style={{ width: 130 }}>Name</span><span>Role</span>
                </div>
                {(
                  [
                    ['1', 'green', 'Signed', 'Jane Cooper', 'Signer', 'jane@northwind.co'],
                    ['2', 'blue', 'Sent', 'Wade Warren', 'Signer', 'wade@northwind.co'],
                    ['3', 'amber', 'Waiting', 'Esther Howard', 'Approver', 'esther@lumen.io'],
                    ['–', 'grey', 'CC', 'Legal team', 'Copy', 'legal@lumen.io'],
                  ] as const
                ).map(([n, tone, st, name, role, mail]) => (
                  <div className="lp-frag-row" key={name}>
                    <span style={{ width: 28 }} className="lp-muted">{n}</span>
                    <span style={{ width: 70 }}><span className={`lp-pill lp-${tone}`}>{st}</span></span>
                    <span style={{ width: 130, fontWeight: 500 }}>{name}</span>
                    <span>{role} <span className="lp-muted">· {mail}</span></span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="lp-cell">
            <Tt title="Reminders">go out on their own until everyone has signed. You just watch it finish.</Tt>
            <div className="lp-art" style={{ padding: '0 30px' }} aria-hidden>
              <div style={{ fontSize: 13, color: 'var(--qs-grey-600)', display: 'flex', alignItems: 'center', gap: 4 }}>
                Completed 3 reminders <ChevronDown style={{ width: 14, height: 14 }} />
              </div>
              <div style={{ fontSize: 13, margin: '8px 0 14px' }}>Master services agreement · Northwind</div>
              <div className="lp-frag" style={{ padding: '16px 20px' }}>
                <ul className="lp-rank">
                  {(
                    [
                      [72, 'Envelope sent', 'Mon 09:00'],
                      [64, 'Reminder to Wade', 'Wed 09:00'],
                      [56, 'Wade signed', 'Wed 11:42'],
                      [48, 'Reminder to Esther', 'Fri 09:00'],
                      [40, 'Completed', 'Fri 14:12'],
                    ] as const
                  ).map(([w, label, when]) => (
                    <li key={label}>
                      <span className="lp-b" style={{ width: `${w}%`, ...(label === 'Completed' ? { background: 'rgba(22,163,74,.12)' } : {}) }}>{label}</span>
                      <span>{when}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="lp-ai-tag"><Bell />Automatic reminders</div>
            </div>
          </div>
        </div>

        <div className="lp-bento lp-c3">
          <div className="lp-cell lp-nb">
            <Tt title="Fields">for signatures, initials, text and dates.</Tt>
            <div className="lp-art" aria-hidden>
              <div className="lp-frag lp-fade-b" style={{ width: 290, padding: 8, height: 200 }}>
                <div className="lp-frag-row" style={{ background: 'var(--qs-fill)', borderRadius: 8, border: 0 }}>
                  <Signature /><span style={{ flex: 1, fontWeight: 500 }}>Signature</span><CheckMark />
                </div>
                <div className="lp-frag-row" style={{ border: 0 }}><PenLine /><span>Initials</span></div>
                <div className="lp-frag-row" style={{ border: 0 }}><Type /><span>Text</span></div>
                <div className="lp-frag-row" style={{ border: 0 }}><Calendar /><span>Date signed</span></div>
                <div className="lp-frag-row" style={{ border: 0, color: 'var(--qs-grey-400)' }}><SquareCheck /><span>Checkbox</span></div>
              </div>
            </div>
          </div>
          <div className="lp-cell lp-nb">
            <Tt title="Any PDF">works: contracts, leases, forms, even scans.</Tt>
            <div className="lp-art lp-fade-x" style={{ display: 'flex', gap: 12, margin: '32px -32px 0', justifyContent: 'center' }} aria-hidden>
              {[
                [60, 100, 80, 70, 45],
                [45, 100, 100, 60, 90],
                null,
                [80, 100, 60, 90, 30],
                [100, 70, 80, 45],
              ].map((bars, i) =>
                bars ? (
                  <div key={i} className="lp-page lp-thumb">
                    {bars.map((w, j) => <div key={j} className={w === 100 ? 'lp-bar' : `lp-bar lp-w${w}`} />)}
                  </div>
                ) : (
                  <div key={i} className="lp-page lp-thumb" style={{ boxShadow: '0 0 0 1.5px var(--qs-ink)' }}>
                    <div className="lp-bar lp-w70" /><div className="lp-bar lp-w90" /><div className="lp-bar lp-w80" />
                    <div style={{ marginTop: 22, borderBottom: '1px solid var(--qs-grey-300)', height: 16 }}>
                      <SignatureInk
                        viewBox="0 0 60 16"
                        width={1.2}
                        d="M2 13C5 6 7 3 8 4s-1 9 1 9 4-7 6-7-1 6 2 6 3-4 5-4 0 3 2 3 8-3 14-3 10 1 20 0"
                        className="lp-mini-ink"
                      />
                    </div>
                  </div>
                ),
              )}
            </div>
          </div>
          <div className="lp-cell lp-nb">
            <Tt title="Download">a sealed PDF with its certificate attached.</Tt>
            <div className="lp-art" aria-hidden>
              <div className="lp-frag" style={{ width: 290, padding: 6 }}>
                <div className="lp-frag-row" style={{ borderColor: 'var(--qs-line)' }}>
                  <span className="lp-fi"><FileCheck2 /></span>
                  <span style={{ flex: 1 }}><b style={{ fontWeight: 500, display: 'block' }}>NDA_signed.pdf</b><span className="lp-muted" style={{ fontSize: 12 }}>Sealed · 3 pages</span></span>
                </div>
                <div className="lp-frag-row">
                  <span className="lp-fi"><ScrollText /></span>
                  <span style={{ flex: 1 }}><b style={{ fontWeight: 500, display: 'block' }}>Certificate.pdf</b><span className="lp-muted" style={{ fontSize: 12 }}>Completion record</span></span>
                </div>
              </div>
              <div style={{ position: 'relative', width: 290, marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
                <span className="lp-btn lp-btn-primary lp-btn-sm"><Download />Download</span>
                <Cursor style={{ right: -6, top: 18 }} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

const CheckMark = () => <CircleCheck style={{ color: 'var(--qs-ink)' }} />

/* ───────── Lifecycle stepper on magenta ───────── */
const STEPS = [
  { t: 'Upload', p: 'Add one or more PDFs to a new envelope. They are fingerprinted the moment they arrive.' },
  { t: 'Place fields', p: 'Drag signature, initials, text and date fields onto each page, and assign every field to the right signer.' },
  { t: 'Send', p: 'Signers get a private link by email, in the order you set. Nobody needs an account.' },
  { t: 'Track', p: 'See who has viewed and signed. Reminders go out on their own until everyone is done.' },
  { t: 'Complete', p: 'Everyone gets the sealed PDF with its certificate of completion and audit trail.' },
]

function Lifecycle() {
  const [on, setOn] = useState(1)
  return (
    <section className="lp-panel" aria-labelledby="life-title">
      <div className="lp-life">
        <div className="lp-life-copy">
          <h2 id="life-title" className="lp-h2">The envelope lifecycle</h2>
          <ol className="lp-steps">
            {STEPS.map((s, i) => (
              <li key={s.t} className={i === on ? 'lp-step lp-on' : 'lp-step'}>
                <button type="button" aria-expanded={i === on} onClick={() => setOn(i)}>
                  <span className="lp-n">{String(i + 1).padStart(2, '0')}</span>
                  <span className="lp-t">{s.t}</span>
                </button>
                <p>{s.p}</p>
              </li>
            ))}
          </ol>
          <Link className="lp-btn lp-btn-primary lp-btn-lg" to="/envelopes/new" style={{ marginTop: 28 }}>
            Create envelope
          </Link>
        </div>
        <div className="lp-field lp-field-magenta" aria-hidden>
          <div className="lp-place-card">
            <div className="lp-top">
              <div><b>Place fields</b><span>Master services agreement · page 2 of 6</span></div>
              <span className="lp-btn lp-btn-sm"><Plus />Add field</span>
            </div>
            <div className="lp-place-sheet">
              <div className="lp-bar lp-w45" style={{ background: '#e3e3e7', height: 6, marginBottom: 12 }} />
              <div className="lp-bar" /><div className="lp-bar lp-w90" /><div className="lp-bar" /><div className="lp-bar lp-w70" />
              <div style={{ height: 10 }} />
              <div className="lp-bar lp-w90" /><div className="lp-bar" /><div className="lp-bar lp-w60" />
              <div style={{ height: 10 }} />
              <div className="lp-bar" /><div className="lp-bar lp-w80" /><div className="lp-bar lp-w45" />
              <div className="lp-pf lp-pf-mag" style={{ left: 22, top: 212, width: 170 }}><Signature />Signature · Jane</div>
              <div className="lp-pf lp-pf-blue" style={{ left: 210, top: 212, width: 110 }}><Calendar />Date · Jane</div>
              <div className="lp-pf lp-pf-dash" style={{ left: 22, top: 290, width: 170 }}><Signature />Signature · Wade</div>
              <Cursor style={{ left: 178, top: 318 }} />
            </div>
          </div>
        </div>
      </div>
      <div className="lp-life-strip">
        <div className="lp-ico3" aria-hidden>
          <span><Upload /></span>
          <span className="lp-on"><Send /></span>
          <span><CircleCheck /></span>
        </div>
        <p><b>Every step</b> is written to a hash-chained audit trail, from upload to the last signature.</p>
        <Link className="lp-link-more" to="/verify">
          Learn more <ChevronRight aria-hidden />
        </Link>
      </div>
    </section>
  )
}

/* ───────── Evidence tabs on green ───────── */
const TABS = ['Certificate', 'Seal', 'Audit trail', 'Verify page'] as const

function Evidence() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Certificate')
  return (
    <section className="lp-panel" aria-labelledby="evidence-title">
      <div className="lp-pad lp-center" style={{ paddingBottom: 72 }}>
        <h2 id="evidence-title" className="lp-h2" style={{ maxWidth: 1020 }}>
          Evidence you can check <span className="lp-muted">with a certificate, a seal and an audit trail in every signed PDF</span>
        </h2>
      </div>
      <div className="lp-tabs-row" role="tablist" aria-label="Evidence">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'lp-on' : undefined} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="lp-field lp-field-green lp-evidence-field" role="tabpanel" aria-label={tab}>
        <EvidenceCard tab={tab} />
      </div>
      <div className="lp-channels">
        Every completed envelope includes
        <span className="lp-chip"><ScrollText aria-hidden />Certificate</span>
        <span className="lp-chip"><Stamp aria-hidden />Seal</span>
        <span className="lp-chip"><LinkIcon aria-hidden />Audit trail</span>
      </div>
      <div className="lp-bento lp-c3" style={{ margin: 0, borderLeft: 0, borderRight: 0, borderBottom: 0 }}>
        <div className="lp-cell lp-nb" style={{ minHeight: 360 }}>
          <Tt title="Seal">locks the finished PDF. Any later edit breaks it visibly.</Tt>
          <div className="lp-art" aria-hidden>
            <div className="lp-frag" style={{ width: 300, padding: 6 }}>
              <div className="lp-frag-row"><BadgeCheck style={{ color: 'var(--lp-green)' }} /><span style={{ flex: 1, fontWeight: 500 }}>Seal valid</span><span className="lp-muted" style={{ fontSize: 12 }}>Quillsign</span></div>
              <div className="lp-frag-row"><Lock /><span style={{ flex: 1 }}>Document not modified</span></div>
              <div className="lp-frag-row"><Clock /><span style={{ flex: 1 }}>Sealed 24 Dec 2026, 11:42</span></div>
            </div>
          </div>
        </div>
        <div className="lp-cell lp-nb" style={{ minHeight: 360 }}>
          <Tt title="Audit trail">chains every event to the one before it.</Tt>
          <div className="lp-art lp-fade-b" aria-hidden>
            <div className="lp-frag" style={{ width: 300, padding: '6px 6px 0' }}>
              <div className="lp-frag-row"><span className="lp-mono lp-muted" style={{ fontSize: 11 }}>#12</span><span style={{ flex: 1 }}>Wade viewed the document</span></div>
              <div className="lp-frag-row"><span className="lp-mono lp-muted" style={{ fontSize: 11 }}>#13</span><span style={{ flex: 1 }}>Wade signed</span></div>
              <div className="lp-frag-row"><span className="lp-mono lp-muted" style={{ fontSize: 11 }}>#14</span><span style={{ flex: 1 }}>Envelope completed</span><span className="lp-tok" style={{ fontSize: 11 }}>a91c…</span></div>
              <div className="lp-frag-row"><span className="lp-mono lp-muted" style={{ fontSize: 11 }}>#15</span><span style={{ flex: 1, color: 'var(--qs-grey-400)' }}>Copies sent to 3 people</span></div>
            </div>
          </div>
        </div>
        <div className="lp-cell lp-nb" style={{ minHeight: 360 }}>
          <Tt title="Verify page">lets anyone check a PDF without an account.</Tt>
          <div className="lp-art">
            <Link className="lp-frag" to="/verify" style={{ display: 'block', width: 300, padding: 16 }}>
              <div className="lp-verify-drop"><span><Upload aria-hidden />Drop a signed PDF</span></div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, fontWeight: 500, color: 'var(--lp-green)' }}>
                <CircleCheck aria-hidden />Matches the original
              </div>
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}

function Row({ k, children, mono }: { k: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="lp-frag-row" style={{ padding: '12px 0', borderColor: 'var(--qs-line)' }}>
      <span className="lp-muted" style={{ width: 120 }}>{k}</span>
      <span className={mono ? 'lp-mono' : undefined} style={mono ? { fontSize: 12 } : undefined}>{children}</span>
    </div>
  )
}

function EvidenceCard({ tab }: { tab: (typeof TABS)[number] }) {
  const head = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <span className="lp-logo" style={{ fontSize: 16 }}>
        <span className="lp-logo-mark" style={{ width: 22, height: 22, borderRadius: 6 }}>
          <Nib style={{ width: 13, height: 13 }} />
        </span>
        Quillsign
      </span>
      <span className="lp-pill lp-green"><CircleCheck style={{ width: 12, height: 12 }} />{tab === 'Seal' ? 'Valid' : 'Completed'}</span>
    </div>
  )
  const title = (t: string, s: string) => (
    <>
      <div style={{ fontFamily: 'var(--qs-font-display)', fontWeight: 500, fontSize: 22, letterSpacing: '-.02em', marginTop: 22 }}>{t}</div>
      <div style={{ fontSize: 13, color: 'var(--qs-grey)', marginTop: 4 }}>{s}</div>
    </>
  )
  return (
    <div className="lp-ui-card lp-evidence-card" aria-hidden>
      {head}
      {tab === 'Certificate' && (
        <>
          {title('Certificate of completion', 'Master services agreement · 6 pages')}
          <div style={{ marginTop: 20, borderTop: '1px solid var(--qs-line)' }}>
            <Row k="Envelope ID" mono>env_8Kq2…Xr4</Row>
            <Row k="SHA-256" mono>9f3a 61d0 … 4b7e c21e</Row>
            <Row k="Jane Cooper">Signed 24 Dec, 10:14</Row>
            <Row k="Wade Warren">Signed 24 Dec, 11:42</Row>
            <Row k="Audit trail">14 events · chain intact</Row>
          </div>
        </>
      )}
      {tab === 'Seal' && (
        <>
          {title('Document seal', 'Applied when the last signer finished')}
          <div style={{ marginTop: 20, borderTop: '1px solid var(--qs-line)' }}>
            <Row k="Status">Seal valid</Row>
            <Row k="Sealed by">Quillsign</Row>
            <Row k="Sealed at">24 Dec 2026, 11:42</Row>
            <Row k="Changes">None since sealing</Row>
          </div>
        </>
      )}
      {tab === 'Audit trail' && (
        <>
          {title('Audit trail', '14 events · each linked to the one before')}
          <div style={{ marginTop: 20, borderTop: '1px solid var(--qs-line)' }}>
            <Row k="#11 · 10:14">Jane signed</Row>
            <Row k="#12 · 11:30">Wade viewed the document</Row>
            <Row k="#13 · 11:42">Wade signed</Row>
            <Row k="#14 · 11:42" mono>completed · a91c…</Row>
          </div>
        </>
      )}
      {tab === 'Verify page' && (
        <>
          {title('Verify a signed PDF', 'Anyone can check it, no account needed')}
          <div style={{ marginTop: 20, borderTop: '1px solid var(--qs-line)' }}>
            <Row k="Fingerprint">Matches the original</Row>
            <Row k="Seal">Valid</Row>
            <Row k="Audit trail">Chain intact</Row>
          </div>
        </>
      )}
    </div>
  )
}

/* ───────── Open source & API (dark) ───────── */
function OpenSource() {
  return (
    <section className="lp-dark" aria-labelledby="oss-title">
      <div className="lp-rail">
        <div className="lp-dark-split">
          <h2 id="oss-title" className="lp-h2">
            Open source at the core, <span className="lp-muted">with an API for everything else.</span>
          </h2>
          <div className="lp-code">
            <div className="lp-bar-top">
              <span className="lp-dot" /><span className="lp-dot" /><span className="lp-dot" />
              <span style={{ marginLeft: 8 }}>send-envelope.ts</span>
            </div>
            <pre>
              <span className="lp-k">const</span> <span className="lp-p">res</span> = <span className="lp-k">await</span> <span className="lp-p">fetch</span>(<span className="lp-s">"/api/envelopes"</span>, {'{'}
              {'\n  '}<span className="lp-p">method</span>: <span className="lp-s">"POST"</span>,
              {'\n  '}<span className="lp-p">headers</span>: {'{'} <span className="lp-p">Authorization</span>: <span className="lp-s">{'`Bearer ${key}`'}</span> {'}'},
              {'\n  '}<span className="lp-p">body</span>: <span className="lp-p">JSON</span>.<span className="lp-p">stringify</span>({'{'}
              {'\n    '}<span className="lp-p">title</span>: <span className="lp-s">"Master services agreement"</span>,
              {'\n    '}<span className="lp-p">signers</span>: [
              {'\n      '}{'{'} <span className="lp-p">name</span>: <span className="lp-s">"Jane Cooper"</span>, <span className="lp-p">order</span>: <span className="lp-s">1</span> {'}'},
              {'\n      '}{'{'} <span className="lp-p">name</span>: <span className="lp-s">"Wade Warren"</span>, <span className="lp-p">order</span>: <span className="lp-s">2</span> {'}'},
              {'\n    '}],
              {'\n  '}{'}'}),
              {'\n'}{'}'})
              {'\n'}<span className="lp-c">// → 201 Created</span>  <span className="lp-g">status: "sent"</span>
            </pre>
          </div>
        </div>
        <div className="lp-feat3">
          <div>
            <h3><GitBranch aria-hidden />AGPL-3.0 core</h3>
            <p>
              The whole signing product is open source.{' '}
              {SOURCE_URL ? <a href={SOURCE_URL} className="lp-ulink">Read it</a> : 'Read it'}, run it, change it.
            </p>
          </div>
          <div>
            <h3><Webhook aria-hidden />REST API and webhooks</h3>
            <p>
              Create envelopes, add signers and get an event the moment a document completes.{' '}
              <a href="/api/docs" className="lp-ulink">API reference</a>
            </p>
          </div>
          <div>
            <h3><Server aria-hidden />Self-host with Docker</h3>
            <p>
              Run Quillsign on your own servers with one container and a SQLite file.{' '}
              <Out href={SELF_HOST_URL} to="/pricing#self-host" className="lp-ulink">Self-hosting</Out>
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ───────── Pricing (prices from packages/core/src/plans.ts) ───────── */
const n = (v: number | null) => (v === null ? 'Unlimited' : v.toLocaleString('en-US'))

function Pricing({ onChooseFile }: { onChooseFile?: () => void }) {
  const [yearly, setYearly] = useState(false)
  const price = (usd: number) => {
    const v = yearly ? (usd * (12 - ANNUAL_FREE_MONTHS)) / 12 : usd
    return `$${Number.isInteger(v) ? v : v.toFixed(2)}`
  }
  const { free, pro, team, enterprise } = PLANS
  return (
    <section className="lp-panel" id="pricing" aria-labelledby="pricing-title">
      <div className="lp-price-head">
        <h2 id="pricing-title" className="lp-h1">Pricing</h2>
        <label className="lp-toggle">
          <input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} />
          <span className="lp-sw" aria-hidden />
          Yearly <span className="lp-badge-o">{ANNUAL_FREE_MONTHS} months free</span>
        </label>
      </div>
      <div className="lp-tiers">
        <Tier
          color="var(--qs-field-blue)"
          name={free.name}
          price={<div className="lp-price">{price(free.priceMonthlyUsd ?? 0)} <small>/month</small></div>}
          desc="Quick Sign forever, plus a few envelopes a month."
          quota={`${n(free.limits.envelopes_per_month)} envelopes/month`}
          cta={<SignNow onChooseFile={onChooseFile} block />}
          feats={[
            [Signature, 'Unlimited Quick Sign'],
            [Users, `Up to ${n(free.limits.signers_per_envelope)} signers per envelope`],
            [LayoutTemplate, `${n(free.limits.templates)} templates`],
            [ScrollText, 'Certificate of completion'],
            [LinkIcon, 'Audit trail and verify page'],
            [Code, `${n(free.limits.api_requests_per_day)} API requests/day`],
          ]}
        />
        <Tier
          color="var(--qs-field-magenta)"
          name={<>{pro.name} <span className="lp-badge-ink">Popular</span></>}
          price={<div className="lp-price">{price(pro.priceMonthlyUsd ?? 0)} <small>/month</small></div>}
          desc="For freelancers and owners who send every week."
          quota={`${n(pro.limits.envelopes_per_month)} envelopes/month`}
          cta={<Link className="lp-btn lp-btn-primary lp-btn-lg lp-btn-block" to="/signup">Start with Pro</Link>}
          plus="Everything in Free, plus"
          feats={[
            [LayoutTemplate, 'Unlimited templates'],
            [Users, `${n(pro.limits.signers_per_envelope)} signers per envelope`],
            [Palette, 'Your logo and colours'],
            [Webhook, 'Webhooks'],
            [Code, `${n(pro.limits.api_requests_per_day)} API requests/day`],
            [Archive, 'Unlimited retention'],
          ]}
        />
        <Tier
          color="#ec9a13"
          name={team.name}
          price={<div className="lp-price">{price(team.priceMonthlyUsd ?? 0)} <small>per user<br />/month</small></div>}
          desc={`For teams that share templates. Minimum ${team.minSeats ?? 2} seats.`}
          quota={`${n(team.limits.envelopes_per_month)} envelopes/user/month`}
          cta={<Link className="lp-btn lp-btn-lg lp-btn-block" to="/signup">Start with Team</Link>}
          plus="Everything in Pro, plus"
          feats={[
            [UsersRound, 'Teams and shared templates'],
            [SendHorizontal, 'Bulk send'],
            [AppWindow, 'Embedded signing'],
            [Plug, 'Integrations'],
            [ChartLine, 'Analytics'],
            [MessageSquare, 'SMS verification'],
          ]}
        />
        <Tier
          color="#3888c1"
          name={enterprise.name}
          price={<><div className="lp-price">{enterprise.priceLabel}</div><span className="lp-badge-o">Cloud or self-hosted</span></>}
          desc="For companies with security reviews and scale."
          quota="Unlimited envelopes"
          cta={<Out href={SALES_URL} to="/pricing" className="lp-btn lp-btn-lg lp-btn-block">Talk to us</Out>}
          plus="Everything in Team, plus"
          feats={[
            [KeyRound, 'SSO and SCIM'],
            [FileSearch, 'Organization audit log'],
            [Archive, 'Retention policies and legal hold'],
            [IdCard, 'ID verification'],
            [Brush, 'White-label'],
            [Server, 'Self-hosted license'],
          ]}
        />
      </div>
    </section>
  )
}

function Tier(p: {
  color: string
  name: ReactNode
  price: ReactNode
  desc: string
  quota: string
  cta: ReactNode
  plus?: string
  feats: [LucideIcon, string][]
}) {
  return (
    <div className="lp-tier" style={{ '--c': p.color } as CSSProperties}>
      <div className="lp-tier-top"><div className="lp-cbar" /></div>
      <div className="lp-tier-body">
        <h3 className="lp-tier-name">{p.name}</h3>
        <div className="lp-price-wrap">{p.price}</div>
        <p className="lp-tier-desc">{p.desc}</p>
        <div className="lp-quota"><Send aria-hidden />{p.quota}</div>
        {p.cta}
      </div>
      <div className="lp-tier-feats">
        {p.plus && <p className="lp-plus-l">{p.plus}</p>}
        <ul>
          {p.feats.map(([Icon, label]) => (
            <li key={label}><Icon aria-hidden /><span>{label}</span></li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/* ───────── Security (dark) ───────── */
const SecLines = () => (
  <svg className="lp-lines" preserveAspectRatio="none" viewBox="0 0 345 335" aria-hidden>
    <path d="M0 0 172 112 345 0M0 112h345M50 0 0 50M295 0l50 50" stroke="#27272a" fill="none" />
  </svg>
)

function Security() {
  const cells: [string, LucideIcon, string, string][] = [
    ['var(--qs-field-blue)', Fingerprint, 'SHA-256 fingerprints', 'Each PDF is hashed at every step, so any change shows.'],
    ['var(--qs-field-green)', LinkIcon, 'Hash-chained audit trail', 'Events link to the one before. Nothing can be removed quietly.'],
    ['var(--qs-field-magenta)', Stamp, 'Sealed PDFs', 'Completed documents are sealed, with the certificate inside.'],
  ]
  return (
    <section className="lp-dark" aria-labelledby="sec-title">
      <div className="lp-rail">
        <div className="lp-pad" style={{ paddingBottom: 64 }}>
          <div className="lp-sec-head">
            <div>
              <h2 id="sec-title" className="lp-h2">Security you can verify</h2>
              <p className="lp-lede lp-sec-lede">
                Every document gets a SHA-256 fingerprint, every event is chained into the audit trail, and the code is open for anyone to read.
              </p>
            </div>
            <Link className="lp-link-more" to="/verify">
              Learn more <ChevronRight aria-hidden />
            </Link>
          </div>
          <div className="lp-sec-cells">
            {cells.map(([c, Icon, h, p]) => (
              <div className="lp-sec-cell" key={h}>
                <SecLines />
                <div className="lp-emblem" style={{ '--c': c } as CSSProperties} aria-hidden>
                  <span className="lp-ring"><Icon /></span>
                </div>
                <h3>{h}</h3>
                <p>{p}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="lp-feat3">
          <div><h3><HardDrive aria-hidden />Quick Sign never uploads</h3><p>Your PDF is opened, signed and saved in the browser. It never reaches our servers.</p></div>
          <div><h3><Code aria-hidden />Open code you can audit</h3><p>Security reviews can read every line that handles your documents.</p></div>
          <div><h3><Server aria-hidden />Self-host on your servers</h3><p>Keep documents inside your own network when policy requires it.</p></div>
        </div>
      </div>
    </section>
  )
}

/* ───────── FAQ ───────── */
const FAQ: [string, string][] = [
  ['Is Quick Sign really free?', 'Yes. Signing your own PDF with Quick Sign is free with no account, no watermark and no limit. Paid plans are for sending envelopes to other people at volume.'],
  ['Does my PDF get uploaded when I use Quick Sign?', 'No. The file is opened, signed and saved inside your browser.'],
  ['Are Quillsign signatures legally binding?', 'Electronic signatures are accepted for most agreements in many countries. Quillsign records consent, identity details and every event so you can show who signed and when.'],
  ["How can someone check that a signed PDF wasn't changed?", 'Open the verify page and drop in the PDF. It checks the fingerprint, the seal and the audit trail.'],
  ['Can I self-host Quillsign?', 'Yes. The community edition is AGPL-3.0 and runs from a single Docker container.'],
  [
    'What is the difference between Free and Pro?',
    `Free includes Quick Sign and ${PLANS.free.limits.envelopes_per_month} envelopes a month. Pro raises that to ${PLANS.pro.limits.envelopes_per_month}, removes template limits and adds branding and webhooks.`,
  ],
]

function Faq() {
  return (
    <section className="lp-panel" aria-labelledby="faq-title">
      <div className="lp-pad lp-center">
        <h2 id="faq-title" className="lp-h2">Frequently asked questions</h2>
        <div className="lp-faq" style={{ textAlign: 'left' }}>
          {FAQ.map(([q, a], i) => (
            <details key={q} open={i === 0}>
              <summary>
                {q} <Plus aria-hidden />
              </summary>
              <p className="lp-ans">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
