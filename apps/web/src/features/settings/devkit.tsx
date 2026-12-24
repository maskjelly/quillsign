import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy, Eye, EyeOff } from 'lucide-react'
import { cx } from '../../ui'

// Developer-surface pieces for settings (DESIGN.md §1.4 principles 3 and 13): copyable mono values,
// code samples with tabs + copy, compact status tags. Exported to ee through public.ts.

/** Copies text; `copied` holds the key of the last copy for a moment. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    if (!copied) return
    const t = window.setTimeout(() => setCopied(null), 1600)
    return () => window.clearTimeout(t)
  }, [copied])
  const copy = (value: string, key = value) => {
    void navigator.clipboard?.writeText(value).then(
      () => setCopied(key),
      () => undefined,
    )
  }
  return { copied, copy }
}

function CopyButton({ value, what, compact }: { value: string; what: string; compact?: boolean }) {
  const { copied, copy } = useCopy()
  return (
    <button type="button" className={cx('qs-dev-copy__btn', compact && 'is-compact')} onClick={() => copy(value)} aria-label={copied ? 'Copied' : `Copy ${what}`}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {!compact && <span>{copied ? 'Copied' : 'Copy'}</span>}
      <span className="qs-visually-hidden" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </button>
  )
}

export interface CopyFieldProps {
  label?: ReactNode
  value: string
  /** What is copied, for the button's accessible name ("signing secret"). */
  what: string
  /** Mask the value until "Reveal" is pressed (secrets). */
  secret?: boolean
  /** Emphasised well for a value shown once. */
  tone?: 'default' | 'callout'
  className?: string
}

/** Read-only mono value in a well with Copy (and optional Reveal). */
export function CopyField({ label, value, what, secret, tone = 'default', className }: CopyFieldProps) {
  const [shown, setShown] = useState(!secret)
  return (
    <div className={cx('qs-dev-copy', tone === 'callout' && 'is-callout', className)}>
      {label && <span className="qs-dev-copy__label">{label}</span>}
      <div className="qs-dev-copy__well">
        <code translate="no">{shown ? value : '•'.repeat(Math.min(32, value.length))}</code>
        {secret && (
          <button type="button" className="qs-dev-copy__btn is-compact" onClick={() => setShown((s) => !s)} aria-label={shown ? `Hide ${what}` : `Reveal ${what}`}>
            {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </button>
        )}
        <CopyButton value={value} what={what} />
      </div>
    </div>
  )
}

// ---- code samples ----

export interface CodeSampleTab {
  id: string
  label: string
  code: string
}

const TOKEN = /((?<![:\w])\/\/[^\n]*|(?<=^|\n)[ \t]*#[^\n]*|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|\b(?:const|let|await|async|import|from|export|function|return|new|if|throw|def|curl)\b|\s-[A-Za-z]\b|\b\d+\b)/g

/** Minimal syntax tint for curl / JavaScript: comments, strings, keywords, flags, numbers. Builds nodes, never HTML. */
function tint(code: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  for (const m of code.matchAll(TOKEN)) {
    const t = m[0]
    const at = m.index ?? 0
    if (at > last) out.push(code.slice(last, at))
    const cls =
      t.startsWith('//') || t.trimStart().startsWith('#')
        ? 'tok-com'
        : /^['"`]/.test(t)
          ? 'tok-str'
          : /^\s-/.test(t)
            ? 'tok-flag'
            : /^\d/.test(t)
              ? 'tok-num'
              : 'tok-kw'
    out.push(<span key={i++} className={cls}>{t}</span>)
    last = at + t.length
  }
  if (last < code.length) out.push(code.slice(last))
  return out
}

/** Dark code panel with language tabs and Copy (principle 13). */
export function CodeSample({ tabs, title, className }: { tabs: CodeSampleTab[]; title?: ReactNode; className?: string }) {
  const [active, setActive] = useState(tabs[0]?.id)
  const tab = tabs.find((t) => t.id === active) ?? tabs[0]
  if (!tab) return null
  return (
    <div className={cx('qs-devcode', className)}>
      <div className="qs-devcode__bar">
        {title && <span className="qs-devcode__title">{title}</span>}
        <div className="qs-devcode__tabs" role="tablist" aria-label="Language" hidden={tabs.length < 2}>
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tab.id} className={cx('qs-devcode__tab', t.id === tab.id && 'is-active')} onClick={() => setActive(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <CopyButton value={tab.code} what={`${tab.label} sample`} />
      </div>
      <pre className="qs-devcode__pre" tabIndex={0}>
        <code translate="no">{tint(tab.code)}</code>
      </pre>
    </div>
  )
}

/** Raw request/response viewer: mono, scrollable, copy. Pretty-prints JSON when it parses. */
export function CodeBlock({ label, value, empty = 'Nothing recorded.' }: { label: string; value: string | null; empty?: string }) {
  let text = value ?? ''
  try {
    if (text) text = JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    /* not JSON: show as is */
  }
  return (
    <div className="qs-codeblock">
      <div className="qs-codeblock__bar">
        <span>{label}</span>
        {value && <CopyButton value={text} what={label.toLowerCase()} compact />}
      </div>
      <pre className="qs-codeblock__pre" tabIndex={0}>
        {value ? <code translate="no">{tint(text)}</code> : <span className="qs-codeblock__empty">{empty}</span>}
      </pre>
    </div>
  )
}

// ---- status tags ----

export type TagTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral' | 'accent'

/** 22px status tag with an icon (meaning never by colour alone). */
export function Tag({ tone = 'neutral', icon, children, className, title }: { tone?: TagTone; icon?: ReactNode; children: ReactNode; className?: string; title?: string }) {
  return (
    <span className={cx('qs-tag', `qs-tag--${tone}`, className)} title={title}>
      {icon}
      {children}
    </span>
  )
}
