import { Check, Copy } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { cx, isApiClientError, Notice, useSession } from './community'

export { FormRow, SaveFooter, SettingsCard } from './community'
import './ee-settings.css'

// Building blocks shared by the commercial settings sections (SSO, audit log, retention, embedded signing).
// Cards and rows are the settings kit's own (apps/web/src/features/settings/kit.tsx) so every section matches.

/** Role and kind of the active workspace. */
export function useActiveWorkspace() {
  const { session } = useSession()
  const ws = session?.workspaces.find((w) => w.id === session.activeWorkspaceId)
  return {
    workspace: ws,
    isAdmin: ws?.role === 'owner' || ws?.role === 'admin',
    isTeam: ws?.kind === 'team',
    isInstanceAdmin: !!session?.user.isInstanceAdmin,
  }
}

export type TagTone = 'success' | 'danger' | 'warning' | 'info' | 'neutral' | 'accent'

/** Small 22px status tag with an icon (never colour alone). */
export function Tag({ tone = 'neutral', icon, children, className }: { tone?: TagTone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cx('qse-tag', `qse-tag--${tone}`, className)}>
      {icon}
      {children}
    </span>
  )
}

/** Copies text; `copied` flips back after a moment. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => {
    if (!copied) return
    const t = window.setTimeout(() => setCopied(null), 1600)
    return () => window.clearTimeout(t)
  }, [copied])
  const copy = (value: string, key = value) => {
    void navigator.clipboard?.writeText(value).then(() => setCopied(key), () => undefined)
  }
  return { copied, copy }
}

/** Read-only value in a mono well with a copy button (redirect URIs, DNS records, secrets). */
export function CopyField({ label, value, what, multiline, className }: { label?: ReactNode; value: string; what: string; multiline?: boolean; className?: string }) {
  const { copied, copy } = useCopy()
  return (
    <div className={cx('qse-copy', className)}>
      {label && <span className="qse-copy__label">{label}</span>}
      <div className={cx('qse-copy__well', multiline && 'is-multiline')}>
        <code>{value}</code>
        <button type="button" className="qse-copy__btn" onClick={() => copy(value)} aria-label={copied ? 'Copied' : `Copy ${what}`}>
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </div>
  )
}

/** "Maya Chen <maya@x.com>" -> { name: 'Maya Chen', email: 'maya@x.com' } (actor labels from the server). */
export function splitPerson(label: string): { name: string; email: string | null } {
  const m = /^(.*?)\s*<([^>]+)>$/.exec(label)
  return m && m[1] ? { name: m[1], email: m[2] ?? null } : { name: label, email: null }
}

/** Person label: name, full label (with email) on hover. */
export function PersonName({ label }: { label: string }) {
  const p = splitPerson(label)
  return (
    <span className="qse-truncate" title={label}>
      {p.name}
    </span>
  )
}

/** Shown instead of a section body to members and viewers. */
export function AdminOnlyNotice({ what }: { what: string }) {
  return (
    <Notice tone="info" title="Only owners and admins can manage this">
      Ask a workspace owner or admin if {what} needs to change.
    </Notice>
  )
}

/** Human message for a failed request. */
export function errorText(err: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (isApiClientError(err)) return err.message || fallback
  return fallback
}

/** 422 validation details -> { path: message }. */
export function fieldErrors(err: unknown): Record<string, string> {
  if (!isApiClientError(err) || err.code !== 'validation_failed') return {}
  const issues = Array.isArray(err.details) ? (err.details as { path?: string; message?: string }[]) : []
  const out: Record<string, string> = {}
  for (const issue of issues) {
    const path = issue.path ?? ''
    if (issue.message && !out[path]) out[path] = issue.message
  }
  return out
}
