import type { FeatureKey } from '@quillsign/core'
import type { FormEvent, ReactNode } from 'react'
import { Link } from 'react-router'
import { isSelfHosted, unlockHint } from '../../app/edition'
import { useEntitlements, useSession } from '../../lib/session'
import { Button, cx, Notice, PlanBadge } from '../../ui'
import type { SettingsContext } from './defineSection'

// Building blocks for settings sections (DESIGN.md §5.9). Exported to ee through public.ts.

/** Who is looking at settings: role, workspace kind, entitlements. Requires a signed-in session. */
export function useSettingsContext(): SettingsContext {
  const { session } = useSession()
  const { data: entitlements } = useEntitlements()
  const workspace = session!.workspaces.find((w) => w.id === session!.activeWorkspaceId)
  const role = workspace?.role ?? 'owner'
  return {
    session: session!,
    workspace,
    role,
    isWorkspaceAdmin: role === 'owner' || role === 'admin',
    entitlements,
    selfHosted: isSelfHosted(entitlements),
  }
}

export interface SettingsCardProps {
  title: ReactNode
  description?: ReactNode
  /** Right side of the header: secondary actions, a status tag. */
  actions?: ReactNode
  /** Footer on the subtle surface; usually <SaveFooter>. */
  footer?: ReactNode
  /** Body without padding (tables, lists that run edge to edge). */
  flush?: boolean
  /** split (default): title + description left, surface right (stacked below 1024px). stacked: header inside the card, for tables and logs. */
  layout?: 'split' | 'stacked'
  /** Render the card as a <form>: the footer's Save button submits it. */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
  /** Anchor id; also labels the card for assistive tech. */
  id?: string
  className?: string
  children?: ReactNode
}

/** One setting group: header (title, description, actions), body, optional footer. */
export function SettingsCard({ title, description, actions, footer, flush, layout = 'split', onSubmit, id, className, children }: SettingsCardProps) {
  const titleId = id ? `${id}-title` : undefined
  const body = children !== undefined && children !== null && children !== false
  const inner = (
    <>
      <header className="qs-set-card__head">
        <div className="qs-set-card__titles">
          <h2 className="qs-set-card__title" id={titleId}>
            {title}
          </h2>
          {description && <p className="qs-set-card__desc">{description}</p>}
        </div>
        {actions && <div className="qs-set-card__actions">{actions}</div>}
      </header>
      <div className="qs-set-card__surface">
        {body && <div className={cx('qs-set-card__body', flush && 'qs-set-card__body--flush')}>{children}</div>}
        {footer && <footer className="qs-set-card__foot">{footer}</footer>}
      </div>
    </>
  )
  const cls = cx('qs-set-card', `qs-set-card--${layout}`, className)
  if (onSubmit)
    return (
      <form
        id={id}
        className={cls}
        aria-labelledby={titleId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit(e)
        }}
      >
        {inner}
      </form>
    )
  return (
    <section id={id} className={cls} aria-labelledby={titleId}>
      {inner}
    </section>
  )
}

/** Form row: label column (240px on ≥1024) + control column; stacked below. */
export function SettingsRow({ label, hint, htmlFor, children, className }: { label: ReactNode; hint?: ReactNode; htmlFor?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx('qs-set-row', className)}>
      <div className="qs-set-row__label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {hint && <p>{hint}</p>}
      </div>
      <div className="qs-set-row__control">{children}</div>
    </div>
  )
}

/** Same as SettingsRow (name used by the ee sections). */
export const FormRow = SettingsRow

export interface SaveFooterProps {
  dirty: boolean
  saving?: boolean
  /** Shown when given and dirty. */
  onDiscard?: () => void
  /** Muted text on the left (e.g. "Applies to new envelopes."). */
  note?: ReactNode
  label?: string
  /** Click handler when the card is not a form; otherwise the button submits the card's form. */
  onSave?: () => void
  disabled?: boolean
}

/** Card footer with that group's "Save changes" (enabled only when dirty). */
export function SaveFooter({ dirty, saving, onDiscard, note, label = 'Save changes', onSave, disabled }: SaveFooterProps) {
  return (
    <>
      <span className="qs-set-card__note">{note}</span>
      {dirty && onDiscard && (
        <Button size="sm" variant="subtle" onClick={onDiscard} disabled={saving}>
          Discard
        </Button>
      )}
      <Button size="sm" variant="primary" type={onSave ? 'button' : 'submit'} onClick={onSave} loading={saving} disabled={!dirty || disabled}>
        {label}
      </Button>
    </>
  )
}

/** Small read-only explanation shown in place of controls the user's role can't use. */
export function RoleNote({ children }: { children: ReactNode }) {
  return <p className="qs-set-rolenote">{children}</p>
}

/**
 * Upgrade notice for a section that stays usable in part while locked (e.g. a downgraded workspace can
 * still remove members or delete endpoints). Same look and copy as FeatureGate's notice.
 */
export function LockedNotice({ feature, title, children }: { feature: FeatureKey; title: string; children?: ReactNode }) {
  const { entitlements } = useSettingsContext()
  const hint = unlockHint(feature, title, entitlements)
  return (
    <div className="qs-set-locked">
      <Notice
        tone="info"
        icon={<PlanBadge plan={hint.plan} />}
        title={hint.message}
        action={
          <Link className="qs-btn qs-btn--secondary qs-btn--sm" to={hint.to}>
            {hint.linkLabel}
          </Link>
        }
      >
        {children}
      </Notice>
    </div>
  )
}
