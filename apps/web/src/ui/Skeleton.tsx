import { cx } from './cx'

export type SkeletonVariant = 'text' | 'title' | 'circle' | 'badge' | 'button' | 'rect'

const PRESET: Record<SkeletonVariant, { width: number | string; height: number | string; radius: number | string }> = {
  text: { width: '100%', height: 14, radius: 4 },
  title: { width: '40%', height: 20, radius: 4 },
  circle: { width: 32, height: 32, radius: '50%' },
  badge: { width: 88, height: 22, radius: 6 },
  button: { width: 96, height: 36, radius: 6 },
  rect: { width: '100%', height: 120, radius: 8 },
}

export interface SkeletonProps {
  width?: number | string
  height?: number | string
  radius?: number | string
  /** Shape preset matching the final layout; explicit width/height/radius override it. */
  variant?: SkeletonVariant
  className?: string
}

/** Shimmer placeholder shaped like the content it stands in for (DESIGN.md §4.3, §1.4). */
export function Skeleton({ width, height, radius, variant = 'text', className }: SkeletonProps) {
  const p = PRESET[variant]
  const w = width ?? p.width
  return (
    <span
      className={cx('qs-skeleton', `qs-skeleton--${variant}`, className)}
      style={{ width: w, height: height ?? (variant === 'circle' ? w : p.height), borderRadius: radius ?? p.radius }}
      aria-hidden
    />
  )
}

/** A paragraph placeholder: full lines with a shorter last line. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <span className={cx('qs-skeleton-text', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} width={i === lines - 1 && lines > 1 ? '62%' : '100%'} />
      ))}
    </span>
  )
}
