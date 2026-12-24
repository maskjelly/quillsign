import { Check, Download, FileCheck2, Hash, Mail, PenLine, ShieldCheck } from 'lucide-react'
import { Logo } from '../../../app/Logo'
import { RecipientAvatar, StatusBadge } from '../../../ui'

// Example data for the product shot (DESIGN.md v2 §5.1): fictional people, reserved .example domains.
const SIGNERS = [
  { name: 'Dana Okafor', email: 'dana@okafor.example', color: 0, signed: 'Dec 18, 09:15', script: 1 },
  { name: 'Marcus Lee', email: 'marcus@harborline.example', color: 1, signed: 'Dec 18, 10:42', script: 2 },
]

const ACTIVITY = [
  { icon: FileCheck2, text: 'Completed, copies sent', at: 'Dec 18, 10:42', done: true },
  { icon: PenLine, text: 'Signed by Marcus Lee', at: 'Dec 18, 10:42' },
  { icon: PenLine, text: 'Signed by Dana Okafor', at: 'Dec 18, 09:15' },
  { icon: Mail, text: 'Sent to 2 signers', at: 'Dec 17, 16:30' },
]

/**
 * Framed "product shot" of a completed envelope, built in HTML/CSS from the real kit badges and
 * avatars so it always matches the product. Decorative: screen readers get the label only.
 */
export function ProductShot() {
  return (
    <figure className="qs-shot" role="img" aria-label="A completed envelope in Quillsign: the signed agreement, both signers, the activity log and the document fingerprint.">
      <div className="qs-shot-frame" aria-hidden>
        <div className="qs-shot-bar">
          <Logo wordmark={false} />
          <span className="qs-shot-crumbs">
            <span className="qs-shot-crumb-parent">
              Envelopes <span>/</span>
            </span>{' '}
            <b>Services agreement</b>
          </span>
          <StatusBadge status="completed" size="sm" />
          <span className="qs-shot-spacer" />
          <span className="qs-shot-btn">Certificate</span>
          <span className="qs-shot-btn is-primary">
            <Download size={14} /> Download
          </span>
        </div>
        <div className="qs-shot-body">
          <div className="qs-shot-well">
            <div className="qs-shot-page qs-on-page">
              <p className="qs-shot-kicker">Agreement no. 2026-114</p>
              <h3 className="qs-shot-doc-title">Services agreement</h3>
              <p className="qs-shot-meta">
                Between Harbor Line Studio Ltd. (“Client”) and Okafor Consulting LLC (“Consultant”), effective 18 December 2026.
              </p>
              <h4>1. Services</h4>
              <p>
                Consultant will deliver the brand strategy and design system described in Schedule A, in the phases and on the
                dates set out there.
              </p>
              <h4>2. Fees and payment</h4>
              <p>
                Client will pay the fees in Schedule B within 30 days of each invoice. Approved expenses are reimbursed at cost.
              </p>
              <h4>3. Term and termination</h4>
              <p>
                This agreement runs until the services are accepted. Either party may end it with 14 days’ written notice.
              </p>
              <div className="qs-shot-signblock">
                {SIGNERS.map((s) => (
                  <div key={s.name} className="qs-shot-signer">
                    <div className="qs-shot-field" style={{ ['--c' as string]: `var(--qs-recipient-${s.color + 1}-fg)`, ['--cb' as string]: `var(--qs-recipient-${s.color + 1}-bg)` }}>
                      <span className="qs-shot-field-chip">{s.name.split(' ').map((p) => p[0]).join('')}</span>
                      <span className={`qs-typed-sig qs-typed-sig--${s.script}`}>{s.name}</span>
                    </div>
                    <span className="qs-shot-signer-name">{s.name}</span>
                    <span className="qs-shot-signer-date">Signed {s.signed}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <aside className="qs-shot-panel">
            <section>
              <h4 className="qs-shot-label">Recipients</h4>
              <ul className="qs-shot-recipients">
                {SIGNERS.map((s) => (
                  <li key={s.email}>
                    <RecipientAvatar name={s.name} colorIndex={s.color} size={32} decorative />
                    <span className="qs-shot-who">
                      <b>{s.name}</b>
                      <span>{s.email}</span>
                    </span>
                    <span className="qs-shot-signed">
                      <Check size={12} strokeWidth={2.5} /> Signed
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h4 className="qs-shot-label">Activity</h4>
              <ol className="qs-shot-activity">
                {ACTIVITY.map(({ icon: Icon, text, at, done }) => (
                  <li key={text} className={done ? 'is-done' : undefined}>
                    <span className="qs-shot-activity-icon">
                      <Icon size={12} strokeWidth={2} />
                    </span>
                    <span className="qs-shot-activity-text">{text}</span>
                    <time>{at}</time>
                  </li>
                ))}
              </ol>
            </section>
            <section className="qs-shot-hash">
              <h4 className="qs-shot-label">Document fingerprint</h4>
              <p>
                <Hash size={13} /> <code>SHA-256 9f2c7a1e…b04d41c2</code>
              </p>
              <p className="qs-shot-verified">
                <ShieldCheck size={13} /> Audit trail intact, 9 events
              </p>
            </section>
          </aside>
        </div>
      </div>
    </figure>
  )
}
