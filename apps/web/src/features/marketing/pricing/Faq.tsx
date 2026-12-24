import { ChevronDown } from 'lucide-react'
import { FAQ } from './faqContent'

export function Faq() {
  return (
    <div className="qs-pr-faq">
      {FAQ.map((item) => (
        <details key={item.q}>
          <summary>
            <span>{item.q}</span>
            <ChevronDown size={18} aria-hidden className="qs-pr-chevron" />
          </summary>
          <div className="qs-pr-faq-answer">
            {item.a.map((p) => (
              <p key={p.slice(0, 32)}>{p}</p>
            ))}
          </div>
        </details>
      ))}
    </div>
  )
}
