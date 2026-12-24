import { useEffect } from 'react'
import { Outlet, ScrollRestoration, useLocation } from 'react-router'
import { applyTheme } from './theme'

/** Top of the route tree: theme per route + scroll restoration. No visual chrome. */
export function RootLayout() {
  const { pathname } = useLocation()
  useEffect(() => applyTheme(pathname), [pathname])
  return (
    <>
      <Outlet />
      <ScrollRestoration />
    </>
  )
}
