import type { ComponentProps } from 'react'
import { Link } from 'react-router'
import { buttonClass, type ButtonLookProps } from './Button'

type AnchorProps = Omit<ComponentProps<'a'>, 'href'>

export type LinkButtonProps = ButtonLookProps &
  AnchorProps &
  ({ to: string; href?: never } | { href: string; to?: never })

/** A link that looks like a Button. `to` = in-app route, `href` = plain anchor (downloads, external). */
export function LinkButton({ variant, size, block, leadingIcon, trailingIcon, className, children, to, href, ...rest }: LinkButtonProps) {
  const cls = buttonClass({ variant, size, block }, className)
  const content = (
    <>
      {leadingIcon}
      {children}
      {trailingIcon}
    </>
  )
  if (to !== undefined)
    return (
      <Link to={to} className={cls} {...rest}>
        {content}
      </Link>
    )
  return (
    <a href={href} className={cls} {...rest}>
      {content}
    </a>
  )
}
