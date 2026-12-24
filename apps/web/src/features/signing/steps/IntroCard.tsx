import type { SignerView } from '@quillsign/core'
import { useLayoutEffect, useRef, useState } from 'react'
import { initialsOf } from '../model'

/** "Alex Rivera sent you a document to sign" + title + quoted message (DESIGN.md §5.8.1). */
export function IntroCard({ view }: { view: SignerView }) {
  const { sender, envelope } = view
  return (
    <div className="qs-sg-intro">
      <div className="qs-sg-intro-from">
        <span className="qs-sg-sender-avatar" aria-hidden>
          {initialsOf(sender.name)}
        </span>
        <p>
          <strong>{sender.name}</strong> sent you a document to sign
        </p>
      </div>
      <h1 className="qs-sg-display-s qs-sg-intro-title">{envelope.title}</h1>
      {envelope.message && <SenderMessage text={envelope.message} name={sender.name} />}
    </div>
  )
}

function SenderMessage({ text, name }: { text: string; name: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && !open) setOverflows(el.scrollHeight > el.clientHeight + 1)
  }, [text, open])
  return (
    <figure className="qs-sg-message">
      <blockquote aria-label={`Message from ${name}`}>
        <p ref={ref} className={open ? '' : 'clamped'}>
          {text}
        </p>
      </blockquote>
      {overflows && (
        <figcaption>
          <button type="button" className="qs-sg-textlink" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? 'Show less' : 'Show more'}
          </button>
        </figcaption>
      )}
    </figure>
  )
}
