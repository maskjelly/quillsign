import { FAQ } from './faqContent'

export function Faq() {
  return (
    <div className="qs-faq">
      {FAQ.map((item) => (
        <details key={item.q}>
          <summary>{item.q}</summary>
          {item.a.map((p) => (
            <p key={p.slice(0, 32)}>{p}</p>
          ))}
        </details>
      ))}
    </div>
  )
}
