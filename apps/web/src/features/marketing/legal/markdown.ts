// Parser for the restricted Markdown subset of docs/legal/{TERMS,PRIVACY,ESIGN_DISCLOSURE}.md
// (decision executive:legal-docs, docs/legal/README.md "Markdown subset"):
//   # / ## / ### headings, one-line paragraphs, single-level "- " lists, **bold**, *italic*, `code`,
//   [text](/path | https:... | mailto:...) links, "> " blockquotes. [[UPPER_SNAKE]] = unfilled placeholder.
// Output is plain data; LegalMarkdown.tsx turns it into React elements (never innerHTML).

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; internal: boolean; children: Inline[] }
  | { type: 'placeholder'; name: string }

export type Block =
  | { type: 'heading'; level: 2 | 3; id: string; text: string; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; items: Inline[][] }
  | { type: 'quote'; paragraphs: Inline[][] }

export interface LegalDocument {
  title: string
  /** The leading "> **DRAFT..." notice, when the document still has one (rendered as a warning callout). */
  draftNotice: Inline[][] | null
  blocks: Block[]
  /** h2 headings, in order, for the table of contents. */
  sections: { id: string; text: string }[]
  /** Every unfilled [[PLACEHOLDER]] occurrence, in order (duplicates kept). */
  placeholders: string[]
}

const PLACEHOLDER = /\[\[([A-Z0-9_]+)\]\]/g

export function parseLegalMarkdown(source: string): LegalDocument {
  const chunks = source
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean)

  let title = ''
  let draftNotice: Inline[][] | null = null
  const blocks: Block[] = []
  const slugs = new Map<string, number>()

  for (const chunk of chunks) {
    const lines = chunk.split('\n').map((l) => l.trim())
    const first = lines[0]!

    const heading = /^(#{1,3})\s+(.+)$/.exec(first)
    if (heading && lines.length === 1) {
      const level = heading[1]!.length
      const text = heading[2]!.trim()
      if (level === 1) {
        if (!title) title = stripMarkup(text)
        continue
      }
      blocks.push({ type: 'heading', level: level as 2 | 3, id: uniqueSlug(text, slugs), text: stripMarkup(text), children: parseInline(text) })
      continue
    }

    if (lines.every((l) => l.startsWith('>'))) {
      // Paragraphs are one line each in this subset, so every non-empty quoted line is one paragraph.
      const paragraphs = lines
        .map((l) => l.replace(/^>\s?/, '').trim())
        .filter(Boolean)
        .map(parseInline)
      const isDraft = /^\*\*DRAFT\b/.test(lines[0]!.replace(/^>\s?/, ''))
      if (isDraft && draftNotice === null && blocks.length === 0) draftNotice = paragraphs
      else blocks.push({ type: 'quote', paragraphs })
      continue
    }

    if (lines.every((l) => /^-\s+/.test(l))) {
      blocks.push({ type: 'list', items: lines.map((l) => parseInline(l.replace(/^-\s+/, ''))) })
      continue
    }

    blocks.push({ type: 'paragraph', children: parseInline(lines.join(' ')) })
  }

  return {
    title,
    draftNotice,
    blocks,
    sections: blocks.flatMap((b) => (b.type === 'heading' && b.level === 2 ? [{ id: b.id, text: b.text }] : [])),
    placeholders: [...source.matchAll(PLACEHOLDER)].map((m) => m[1]!),
  }
}

/** Number of unfilled placeholders, per the publication gate in docs/legal/README.md. */
export function countPlaceholders(source: string): number {
  return [...source.matchAll(PLACEHOLDER)].length
}

// ---------- inline ----------

// Order matters: code first (its content is literal), then placeholders, links, bold, italic.
const INLINE =
  /(`[^`]+`)|(\[\[[A-Z0-9_]+\]\])|(\[[^\]]+\]\([^)\s]+\))|(\*\*[^*]+(?:\*(?!\*)[^*]*)*\*\*)|(\*[^*\s][^*]*\*)/g

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push({ type: 'text', text: text.slice(last, m.index) })
    const [token] = m
    if (m[1]) out.push({ type: 'code', text: token.slice(1, -1) })
    else if (m[2]) out.push({ type: 'placeholder', name: token.slice(2, -2) })
    else if (m[3]) out.push(link(token))
    else if (m[4]) out.push({ type: 'strong', children: parseInline(token.slice(2, -2)) })
    else out.push({ type: 'em', children: parseInline(token.slice(1, -1)) })
    last = m.index! + token.length
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out
}

function link(token: string): Inline {
  const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)!
  const label = m[1]!
  const href = m[2]!
  // Only the three schemes the subset allows; anything else (javascript:, data:, //host) stays plain text.
  if (href.startsWith('/') && !href.startsWith('//')) return { type: 'link', href, internal: true, children: parseInline(label) }
  if (/^(https:\/\/|mailto:)/i.test(href)) return { type: 'link', href, internal: false, children: parseInline(label) }
  return { type: 'text', text: token }
}

// ---------- helpers ----------

function stripMarkup(text: string): string {
  return text.replace(/\*\*|\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
}

/** "## 3. Paper copies" -> "paper-copies": section numbers are dropped so anchors survive renumbering. */
export function slugify(text: string): string {
  return (
    stripMarkup(text)
      .toLowerCase()
      .replace(/^\d+(\.\d+)*\.?\s+/, '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  )
}

function uniqueSlug(text: string, seen: Map<string, number>): string {
  const base = slugify(text)
  const n = (seen.get(base) ?? 0) + 1
  seen.set(base, n)
  return n === 1 ? base : `${base}-${n}`
}
