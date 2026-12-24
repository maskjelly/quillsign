import type { ReactNode } from 'react'
import { cx } from './cx'

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cx('qs-kbd', className)}>{children}</kbd>
}
