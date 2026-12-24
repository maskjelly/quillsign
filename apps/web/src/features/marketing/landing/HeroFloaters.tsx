import { ArrowRight, Check } from 'lucide-react'
import { RecipientAvatar, StatusBadge } from '../../../ui'

// Example data for the hero composition: fictional people, no real organisations.
const ENVELOPES = [
  { title: 'Services agreement', people: [['Dana Okafor', 0], ['Marcus Lee', 1]], status: 'completed' as const, when: 'Dec 18' },
  { title: 'Office lease renewal', people: [['Priya Raman', 2]], status: 'sent' as const, when: 'Dec 17' },
  { title: 'Contractor NDA', people: [['Tomás Ruiz', 3], ['Ana Kim', 4]], status: 'sent' as const, action: true, when: 'Dec 16' },
] as const

/**
 * Decorative product cards layered around the live drop zone in the hero (DESIGN.md §1.4 point 12):
 * an envelope list, a signer's field and a certificate. Hidden from assistive tech and below 1024px.
 */
export function HeroFloaters() {
  return (
    <div className="qs-floaters" aria-hidden>
      <div className="qs-float qs-float-list">
        <div className="qs-float-head">
          <b>Envelopes</b>
          <span>3 this week</span>
        </div>
        <ul>
          {ENVELOPES.map((e) => (
            <li key={e.title}>
              <span className="qs-float-list-title">
                <b>{e.title}</b>
                <span>Sent {e.when}</span>
              </span>
              <span className="qs-float-avatars">
                {e.people.map(([name, c]) => (
                  <RecipientAvatar key={name} name={name} colorIndex={c} decorative />
                ))}
              </span>
              <StatusBadge status={e.status} actionRequired={'action' in e && e.action} size="sm" />
            </li>
          ))}
        </ul>
      </div>

      <div className="qs-float qs-float-cert qs-on-page">
        <span className="qs-float-cert-title">Certificate of completion</span>
        <span className="qs-float-cert-rule" />
        <dl>
          <div>
            <dt>Status</dt>
            <dd>
              <Check size={10} strokeWidth={3} /> Completed
            </dd>
          </div>
          <div>
            <dt>Signers</dt>
            <dd>2 of 2</dd>
          </div>
          <div>
            <dt>SHA-256</dt>
            <dd className="is-mono">9f2c7a1e…41c2</dd>
          </div>
        </dl>
      </div>

      <div className="qs-float qs-float-field">
        <div className="qs-float-field-top">
          <span>Field 2 of 3</span>
          <span className="qs-float-progress">
            <span />
          </span>
        </div>
        <div className="qs-float-field-box">
          <span className="qs-float-field-chip">DO</span>
          <span className="qs-typed-sig qs-typed-sig--1">Dana Okafor</span>
        </div>
        <div className="qs-float-field-foot">
          <span>Signature · required</span>
          <span className="qs-float-next">
            Next <ArrowRight size={12} strokeWidth={2.25} />
          </span>
        </div>
      </div>
    </div>
  )
}
