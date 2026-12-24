import { describe, expect, it } from 'vitest'
import disclosure from '../../../../../../docs/legal/ESIGN_DISCLOSURE.md?raw'
import privacy from '../../../../../../docs/legal/PRIVACY.md?raw'
import terms from '../../../../../../docs/legal/TERMS.md?raw'
import { countPlaceholders, parseInline, parseLegalMarkdown, slugify, type Block, type Inline } from './markdown'

const FILES = { 'TERMS.md': terms, 'PRIVACY.md': privacy, 'ESIGN_DISCLOSURE.md': disclosure }

describe('docs/legal public documents', () => {
  it('reports unfilled [[PLACEHOLDER]] counts per file (publication gate: all must reach 0)', () => {
    const counts = Object.fromEntries(Object.entries(FILES).map(([name, src]) => [name, countPlaceholders(src)]))
    // Visible in the test output on purpose: this is the remaining work before the cloud can launch.
    console.info('Unfilled legal placeholders:', counts)
    for (const [name, src] of Object.entries(FILES)) {
      expect(parseLegalMarkdown(src).placeholders.length, name).toBe(counts[name])
      // Same rule as the gate's grep: the page must never hide a placeholder the grep still finds.
      expect(counts[name], name).toBe((src.match(/\[\[/g) ?? []).length)
    }
  })

  for (const [name, src] of Object.entries(FILES)) {
    it(`${name} parses within the supported subset`, () => {
      const doc = parseLegalMarkdown(src)
      expect(doc.title, 'one # title').toBeTruthy()
      expect(doc.sections.length).toBeGreaterThan(3)
      const ids = doc.blocks.flatMap((b) => (b.type === 'heading' ? [b.id] : []))
      expect(new Set(ids).size, 'heading ids are unique').toBe(ids.length)
      // While the file starts with its DRAFT blockquote, the page must show it as the draft callout.
      expect(doc.draftNotice !== null, 'draft callout').toBe(/^#[^\n]*\n+> \*\*DRAFT/.test(src))
      // Nothing unsupported leaks through as raw Markdown syntax.
      const text = allText(doc.blocks)
      expect(text).not.toMatch(/(^|\s)#{1,6}\s|\*\*|\]\(|^>\s/m)
    })
  }
})

describe('parseInline', () => {
  it('parses bold, italic, code, placeholders and links', () => {
    expect(parseInline('a **b** *c* `d` [[E_F]] [g](/terms) [h](https://x.test) [i](mailto:a@b.test)')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'strong', children: [{ type: 'text', text: 'b' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'c' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'd' },
      { type: 'text', text: ' ' },
      { type: 'placeholder', name: 'E_F' },
      { type: 'text', text: ' ' },
      { type: 'link', href: '/terms', internal: true, children: [{ type: 'text', text: 'g' }] },
      { type: 'text', text: ' ' },
      { type: 'link', href: 'https://x.test', internal: false, children: [{ type: 'text', text: 'h' }] },
      { type: 'text', text: ' ' },
      { type: 'link', href: 'mailto:a@b.test', internal: false, children: [{ type: 'text', text: 'i' }] },
    ])
  })

  it('keeps links with other schemes as plain text', () => {
    for (const href of ['javascript:void0', 'data:text/html,x', '//evil.test', 'http://x.test']) {
      expect(parseInline(`[x](${href})`)).toEqual([{ type: 'text', text: `[x](${href})` }])
    }
  })

  it('finds placeholders inside bold text', () => {
    expect(parseInline('**[[A]]**')).toEqual([{ type: 'strong', children: [{ type: 'placeholder', name: 'A' }] }])
  })
})

describe('parseLegalMarkdown', () => {
  it('turns a leading DRAFT quote into the draft notice and later quotes into blocks', () => {
    const doc = parseLegalMarkdown('# T\n\n> **DRAFT.** x\n\n## 1. One\n\n- a\n- b\n\n> note\n\n### Sub\n\np')
    expect(doc.title).toBe('T')
    expect(doc.draftNotice).toHaveLength(1)
    expect(doc.blocks.map((b) => b.type)).toEqual(['heading', 'list', 'quote', 'heading', 'paragraph'])
    expect(doc.sections).toEqual([{ id: 'one', text: '1. One' }])
  })

  it('has no draft notice once the DRAFT quote is removed', () => {
    expect(parseLegalMarkdown('# T\n\n## A\n\ntext').draftNotice).toBeNull()
  })

  it('makes stable, unique ids', () => {
    expect(slugify('3. Quick Sign: what stays on your device')).toBe('quick-sign-what-stays-on-your-device')
    const doc = parseLegalMarkdown('# T\n\n## Contact\n\n## Contact')
    expect(doc.sections.map((s) => s.id)).toEqual(['contact', 'contact-2'])
  })
})

function allText(blocks: Block[]): string {
  const inline = (nodes: Inline[]): string =>
    nodes
      .map((n) => (n.type === 'text' || n.type === 'code' ? n.text : n.type === 'placeholder' ? '' : inline(n.children)))
      .join('')
  return blocks
    .map((b) =>
      b.type === 'list'
        ? b.items.map(inline).join('\n')
        : b.type === 'quote'
          ? b.paragraphs.map(inline).join('\n')
          : inline(b.children),
    )
    .join('\n')
}
