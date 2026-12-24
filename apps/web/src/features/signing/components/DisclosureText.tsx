import { Fragment, type ReactNode } from 'react'

/**
 * Renders the disclosure's small Markdown subset (paragraphs, "- " lists, **bold**, *italic*) as React elements.
 * Never uses innerHTML: the text comes from the server.
 */
export function DisclosureText({ markdown }: { markdown: string }) {
  const blocks = markdown.replace(/\r\n/g, '\n').split(/\n{2,}/)
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split('\n').filter((l) => l.trim())
        if (lines.length && lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ''))}</li>
              ))}
            </ul>
          )
        }
        const heading = /^#{1,6}\s+(.*)$/.exec(lines[0] ?? '')
        if (heading && lines.length === 1) return <h3 key={i}>{inline(heading[1]!)}</h3>
        return <p key={i}>{inline(lines.join(' '))}</p>
      })}
    </>
  )
}

function inline(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g)
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>
    return <Fragment key={i}>{p}</Fragment>
  })
}
