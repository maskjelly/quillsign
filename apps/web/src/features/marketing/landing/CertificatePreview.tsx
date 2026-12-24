import { Check } from 'lucide-react'

/**
 * Decorative miniature of the certificate of completion (DESIGN.md §5.12): drawn with CSS so it
 * stays crisp and light. Text lines are abstract bars; it carries no example names or hashes.
 */
export function CertificatePreview() {
  return (
    <figure className="qs-cert-preview" aria-hidden>
      <div className="qs-cert-sheet">
        <div className="qs-cert-head">
          <span className="qs-cert-title">Certificate of completion</span>
          <span className="qs-cert-badge">
            <Check size={12} /> Completed
          </span>
        </div>
        <div className="qs-cert-rows">
          <Bar w={62} />
          <Bar w={44} />
        </div>
        <div className="qs-cert-signers">
          {[1, 2].map((i) => (
            <div className="qs-cert-signer" key={i}>
              <svg viewBox="0 0 120 36" className="qs-cert-sig">
                <path
                  d={i === 1 ? 'M6 26c10-3 12-20 22-20s-2 20 8 20 9-11 16-11 3 9 9 9 6-6 12-8 10 4 16 2' : 'M6 24c6-10 14-16 18-10s-6 14 4 12 12-16 18-12-2 12 8 10 14-8 22-6'}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <Bar w={70} />
              <Bar w={50} faint />
            </div>
          ))}
        </div>
        <div className="qs-cert-hashes">
          <span className="qs-cert-mono">SHA-256</span>
          <Bar w={86} mono />
          <span className="qs-cert-mono">Audit chain</span>
          <Bar w={74} mono />
        </div>
        <div className="qs-cert-timeline">
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <span className="qs-cert-dot" />
              <Bar w={[58, 66, 48, 72][i]!} faint />
            </div>
          ))}
        </div>
      </div>
    </figure>
  )
}

function Bar({ w, faint, mono }: { w: number; faint?: boolean; mono?: boolean }) {
  return <span className={`qs-cert-bar${faint ? ' is-faint' : ''}${mono ? ' is-mono' : ''}`} style={{ width: `${w}%` }} />
}
