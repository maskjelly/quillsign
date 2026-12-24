import { useMemo, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { cx } from './cx'
import { highlight, type CodeLanguage } from './highlight'
import { useClipboard } from './useClipboard'

export type { CodeLanguage } from './highlight'

export interface CodeBlockProps {
  code: string
  language?: CodeLanguage
  /** Header label, e.g. "cURL" or "Webhook payload". Defaults to the language name. */
  title?: ReactNode
  /** Copy button (default true). */
  copy?: boolean
  /** default = light sunken block; inverse = navy band (developer sections). */
  tone?: 'default' | 'inverse'
  /** Soft-wrap long lines instead of horizontal scroll. */
  wrap?: boolean
  /** Cap the height and scroll (px). */
  maxHeight?: number
  className?: string
}

const LANGUAGE_LABEL: Record<CodeLanguage, string> = { json: 'JSON', bash: 'Shell', js: 'JavaScript', ts: 'TypeScript', http: 'HTTP', text: 'Text' }

/** Mono code sample with a copy button and a light syntax tint in our palette (DESIGN.md §1.4 #13). */
export function CodeBlock({ code, language = 'text', title, copy = true, tone = 'default', wrap, maxHeight, className }: CodeBlockProps) {
  const { copied, copy: write } = useClipboard()
  const tokens = useMemo(() => highlight(code, language), [code, language])
  return (
    <div className={cx('qs-code', `qs-code--${tone}`, wrap && 'is-wrapped', className)}>
      <div className="qs-code__head">
        <span className="qs-code__title">{title ?? LANGUAGE_LABEL[language]}</span>
        {copy && (
          <button type="button" className={cx('qs-code__copy', copied && 'is-copied')} onClick={() => void write(code)}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
      </div>
      <pre className="qs-code__pre" style={maxHeight ? { maxHeight } : undefined} tabIndex={0}>
        <code>
          {tokens.map((t, i) =>
            t.kind === 'plain' ? (
              t.text
            ) : (
              <span key={i} className={`qs-tok-${t.kind}`}>
                {t.text}
              </span>
            ),
          )}
        </code>
      </pre>
    </div>
  )
}
