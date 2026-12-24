import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { Block, Inline } from './markdown'

/** Renders parsed legal Markdown blocks as React elements. Never uses innerHTML. */
export function LegalBlocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((block, i) => {
        switch (block.type) {
          case 'heading': {
            const H = block.level === 2 ? 'h2' : 'h3'
            return (
              <H key={i} id={block.id} className="qs-legal__heading">
                <InlineNodes nodes={block.children} />
                <a className="qs-legal__anchor" href={`#${block.id}`} aria-label={`Link to “${block.text}”`}>
                  #
                </a>
              </H>
            )
          }
          case 'paragraph':
            return (
              <p key={i}>
                <InlineNodes nodes={block.children} />
              </p>
            )
          case 'list':
            return (
              <ul key={i}>
                {block.items.map((item, j) => (
                  <li key={j}>
                    <InlineNodes nodes={item} />
                  </li>
                ))}
              </ul>
            )
          case 'quote':
            return (
              <blockquote key={i} className="qs-legal__quote">
                {block.paragraphs.map((p, j) => (
                  <p key={j}>
                    <InlineNodes nodes={p} />
                  </p>
                ))}
              </blockquote>
            )
        }
      })}
    </>
  )
}

export function InlineNodes({ nodes }: { nodes: Inline[] }) {
  return <>{nodes.map((n, i) => <Fragment key={i}>{renderInline(n)}</Fragment>)}</>
}

function renderInline(node: Inline): ReactNode {
  switch (node.type) {
    case 'text':
      return node.text
    case 'strong':
      return (
        <strong>
          <InlineNodes nodes={node.children} />
        </strong>
      )
    case 'em':
      return (
        <em>
          <InlineNodes nodes={node.children} />
        </em>
      )
    case 'code':
      return <code>{node.text}</code>
    case 'placeholder':
      return (
        <mark className="qs-legal__placeholder" title="Placeholder: not filled in yet">
          <span className="qs-visually-hidden">Placeholder, not filled in yet: </span>
          {node.name}
        </mark>
      )
    case 'link':
      return node.internal ? (
        <Link to={node.href}>
          <InlineNodes nodes={node.children} />
        </Link>
      ) : (
        <a href={node.href} rel="noopener noreferrer">
          <InlineNodes nodes={node.children} />
        </a>
      )
  }
}
