import { cx } from './cx'

/** Shimmer placeholder (from MVP .page.loading). */
export function Skeleton({ width = '100%', height = 14, radius = 4, className }: { width?: number | string; height?: number | string; radius?: number; className?: string }) {
  return <span className={cx('qs-skeleton', className)} style={{ width, height, borderRadius: radius }} aria-hidden />
}
