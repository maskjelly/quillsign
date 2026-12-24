import type { AnalyticsCohort } from '@quillsign/core'
import { formatCount, formatRate } from './format'

// Where the envelopes sent in the range stand now (cohort). A thin segmented bar; the legend carries names,
// counts and shares. Order keeps declined (red) and expired (amber) apart, with voided (gray) between them.
const PARTS: { key: keyof Omit<AnalyticsCohort, 'sent' | 'completionRate'>; label: string; tone: string }[] = [
  { key: 'completed', label: 'Completed', tone: 'completed' },
  { key: 'pending', label: 'Out for signature', tone: 'sent' },
  { key: 'declined', label: 'Declined', tone: 'declined' },
  { key: 'voided', label: 'Voided', tone: 'voided' },
  { key: 'expired', label: 'Expired', tone: 'expired' },
]

export function OutcomeBar({ cohort }: { cohort: AnalyticsCohort }) {
  const total = cohort.sent
  const parts = PARTS.map((p) => ({ ...p, value: cohort[p.key], share: total ? cohort[p.key] / total : null }))
  const summary = parts.map((p) => `${p.label} ${formatCount(p.value)} (${formatRate(p.share)})`).join(', ')
  return (
    <div className="qs-an-outcome">
      <div className="qs-an-outcome__bar" role="img" aria-label={`${formatCount(total)} envelopes sent: ${summary}`}>
        {parts.map((p) =>
          p.value > 0 ? <span key={p.key} className={`qs-an-outcome__part is-${p.tone}`} style={{ flexGrow: p.value }} title={`${p.label}: ${formatCount(p.value)}`} /> : null,
        )}
      </div>
      <ul className="qs-an-legend qs-an-outcome__legend">
        {parts.map((p) => (
          <li key={p.key}>
            <span className={`qs-an-swatch is-${p.tone}`} aria-hidden="true" />
            <span className="qs-an-legend__label">{p.label}</span>
            <span className="qs-an-legend__value">{formatCount(p.value)}</span>
            <span className="qs-an-legend__share">{formatRate(p.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
