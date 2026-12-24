import { Plus } from 'lucide-react'
import { FAQ } from './faqContent'

export function Faq() {
  return (
    <div className="qs-pr-faq">
      {FAQ.map((item) => (
        <details key={item.q}>
          <summary>
            <span>{item.q}</span>
            <Plus size={20} strokeWidth={1.25} aria-hidden className="qs-pr-faq-icon" />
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
